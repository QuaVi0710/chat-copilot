import {
  ActiveThreadInfo,
  AdapterActionResult,
  ChatPlatformAdapter,
  DEFAULT_DEBOUNCE_WINDOW_MS,
  MessageDebouncer,
  ReplyMode,
  Unsubscribe,
} from "@chat-copilot/core";
import {
  BridgeResult,
  ContactRecordResponse,
  ContentCommand,
  ContentState,
  ModelOverrideInput,
  RuntimeEvent,
  SuggestReplyResponse,
} from "../shared/messages.js";

export interface ContentBridgeTransport {
  getContact(platform: string, threadId: string): Promise<ContactRecordResponse>;
  suggestReply(params: {
    snapshot: NonNullable<ContentState["snapshot"]>;
    triggerSource: "auto_event" | "manual";
    override?: ModelOverrideInput;
  }): Promise<SuggestReplyResponse>;
  emitEvent?: (event: RuntimeEvent) => void;
}

export interface ContentCopilotControllerOptions {
  adapter: ChatPlatformAdapter;
  bridge: ContentBridgeTransport;
  debounceWindowMs?: number;
}

/**
 * Orchestrates live DOM observation, 5000ms incoming message debouncing,
 * safe-by-default draft mode, and explicit typing re-checks before auto-sending.
 */
export class ContentCopilotController {
  private readonly adapter: ChatPlatformAdapter;
  private readonly bridge: ContentBridgeTransport;
  private readonly debouncer: MessageDebouncer;
  private readonly unsubscribers: Unsubscribe[] = [];

  private activeThread: ActiveThreadInfo | null = null;
  private latestSuggestion: SuggestReplyResponse | null = null;
  private cachedReplyModeByThread = new Map<string, ReplyMode>();
  private started = false;

  constructor(options: ContentCopilotControllerOptions) {
    this.adapter = options.adapter;
    this.bridge = options.bridge;
    this.debouncer = new MessageDebouncer({
      windowMs: options.debounceWindowMs ?? DEFAULT_DEBOUNCE_WINDOW_MS,
      onFlush: async (batch) => {
        await this.handleDebouncedBatch(batch.threadId);
      },
    });
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    this.activeThread = await this.adapter.getActiveThread();

    const unsubMessages = this.adapter.subscribeMessages((message, _snapshot) => {
      void this.onMessageObserved(message);
    });
    this.unsubscribers.push(unsubMessages);

    if (this.adapter.subscribeThreadChange) {
      const unsubThread = this.adapter.subscribeThreadChange((thread) => {
        this.activeThread = thread;
        this.latestSuggestion = null;
        this.bridge.emitEvent?.({
          type: "COPILOT_THREAD_CHANGED",
          platformId: this.adapter.platformId,
          activeThread: thread,
        });
      });
      this.unsubscribers.push(unsubThread);
    }
  }

  dispose(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
    this.debouncer.dispose();
    this.adapter.dispose?.();
    this.started = false;
  }

  async handleCommand(command: ContentCommand): Promise<BridgeResult> {
    switch (command.type) {
      case "CONTENT_GET_STATE":
        return { ok: true, data: await this.getState() };

      case "CONTENT_TRIGGER_SUGGEST": {
        const suggestion = await this.requestSuggestion("manual", command.override);
        if (!suggestion) {
          return {
            ok: false,
            error: "Chưa nhận diện được cuộc trò chuyện đang mở hoặc chưa có tin nhắn.",
          };
        }
        return { ok: true, data: suggestion };
      }

      case "CONTENT_INSERT_DRAFT": {
        const res = await this.adapter.insertDraft(command.text, {
          expectedThreadId: command.expectedThreadId,
        });
        return this.toBridgeActionResult(res);
      }

      case "CONTENT_SEND_MESSAGE": {
        const res = await this.adapter.sendMessage(command.text, {
          expectedThreadId: command.expectedThreadId,
        });
        return this.toBridgeActionResult(res);
      }
    }
  }

  async getState(): Promise<ContentState> {
    const activeThread = await this.adapter.getActiveThread();
    this.activeThread = activeThread;
    const snapshot = await this.adapter.readRecentMessages(15);
    const isUserTyping = await this.adapter.isUserTyping();
    const pendingDebounceCount = activeThread
      ? this.debouncer.getPendingCount(this.adapter.platformId, activeThread.threadId)
      : 0;

    return {
      supported: true,
      platformId: this.adapter.platformId,
      activeThread,
      snapshot,
      isUserTyping,
      pendingDebounceCount,
      latestSuggestion: this.latestSuggestion,
    };
  }

  async requestSuggestion(
    triggerSource: "auto_event" | "manual",
    override?: ModelOverrideInput,
  ): Promise<SuggestReplyResponse | null> {
    const snapshot = await this.adapter.readRecentMessages(15);
    if (!snapshot || snapshot.messages.length === 0) {
      return null;
    }

    const suggestion = await this.bridge.suggestReply({
      snapshot,
      triggerSource,
      override,
    });

    this.latestSuggestion = suggestion;
    this.bridge.emitEvent?.({
      type: "COPILOT_SUGGESTION_EVENT",
      platformId: snapshot.platform,
      threadId: snapshot.threadId,
      suggestion,
    });

    if (
      triggerSource === "auto_event" &&
      suggestion.execution.executeAction === "auto" &&
      suggestion.decision.shouldReply &&
      suggestion.decision.replyText.trim().length > 0
    ) {
      // Final re-check immediately before auto-send so user typing cancels safely.
      const typingNow = await this.adapter.isUserTyping();
      if (!typingNow) {
        await this.adapter.sendMessage(suggestion.decision.replyText, {
          expectedThreadId: snapshot.threadId,
        });
      }
    }

    return suggestion;
  }

  private async onMessageObserved(
    message: Parameters<Parameters<ChatPlatformAdapter["subscribeMessages"]>[0]>[0],
  ): Promise<void> {
    if (message.direction === "outgoing") {
      this.debouncer.enqueue(message);
      return;
    }

    const cachedMode = this.cachedReplyModeByThread.get(message.threadId);
    if (cachedMode !== undefined && cachedMode !== "off") {
      this.debouncer.enqueue(message);
      // Refresh contact mode asynchronously for subsequent events.
      void this.resolveThreadMode(message.threadId);
      return;
    }

    const mode = await this.resolveThreadMode(message.threadId);
    if (mode !== "off") {
      this.debouncer.enqueue(message);
    }
  }

  private async handleDebouncedBatch(expectedThreadId: string): Promise<void> {
    const active = await this.adapter.getActiveThread();
    if (!active || active.threadId !== expectedThreadId) {
      return;
    }

    const isTyping = await this.adapter.isUserTyping();
    if (isTyping) {
      return;
    }

    await this.requestSuggestion("auto_event");
  }

  private async resolveThreadMode(threadId: string): Promise<ReplyMode> {
    try {
      const contact = await this.bridge.getContact(this.adapter.platformId, threadId);
      this.cachedReplyModeByThread.set(threadId, contact.contact.replyMode);
      return contact.contact.replyMode;
    } catch {
      return this.cachedReplyModeByThread.get(threadId) ?? "draft";
    }
  }

  private toBridgeActionResult(res: AdapterActionResult): BridgeResult<AdapterActionResult> {
    if (!res.ok) {
      return { ok: false, error: res.reason ?? "Thao tác thất bại", data: res };
    }
    return { ok: true, data: res };
  }
}
