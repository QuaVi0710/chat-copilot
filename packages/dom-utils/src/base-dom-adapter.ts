import {
  ActiveThreadInfo,
  AdapterActionOptions,
  AdapterActionResult,
  ChatPlatformAdapter,
  MessageDirection,
  NewMessageCallback,
  NormalizedMessage,
  NormalizedMessageSchema,
  PlatformId,
  ThreadChangeCallback,
  ThreadSnapshot,
  Unsubscribe,
} from "@chat-copilot/core";
import {
  insertTextIntoComposer,
  readComposerText,
  triggerComposerSend,
} from "./composer.js";

/**
 * Computes a deterministic 32-bit FNV-1a fingerprint when a DOM message node
 * lacks a stable platform message ID attribute.
 */
export function createDeterministicMessageId(
  platform: PlatformId,
  threadId: string,
  direction: MessageDirection,
  senderName: string,
  text: string,
  occurrenceIndex: number,
): string {
  const raw = `${platform}|${threadId}|${direction}|${senderName}|${occurrenceIndex}|${text}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${platform}-${(hash >>> 0).toString(16)}`;
}

export interface DomChatAdapterDependencies {
  platformId: PlatformId;
  doc?: Document;
  now?: () => number;
  typingIdleMs?: number;
  scanIntervalMs?: number;
}

/**
 * Shared DOM lifecycle base class for MutationObserver-based web chat adapters.
 * Subclasses provide platform-specific selectors, thread extraction, and message parsing.
 */
export abstract class BaseDomChatAdapter implements ChatPlatformAdapter {
  readonly platformId: PlatformId;
  private readonly explicitDoc: Document | undefined;
  protected readonly now: () => number;
  private readonly typingIdleMs: number;
  private readonly scanIntervalMs: number;

  private readonly messageListeners = new Set<NewMessageCallback>();
  private readonly threadListeners = new Set<ThreadChangeCallback>();
  private readonly seenMessageIdsByThread = new Map<string, Set<string>>();

  private mutationObserver: MutationObserver | null = null;
  private scanTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastKnownThreadKey: string | null = null;
  private lastTypingActivityAt = 0;
  private typingListenersAttached = false;

  private readonly handleTypingActivity = (): void => {
    const composer = this.findComposerElement();
    if (!composer) return;
    const active = this.doc.activeElement;
    if (active === composer || (active && composer.contains(active))) {
      this.lastTypingActivityAt = this.now();
    }
  };

  constructor(deps: DomChatAdapterDependencies) {
    this.platformId = deps.platformId;
    this.explicitDoc = deps.doc;
    this.now = deps.now ?? (() => Date.now());
    this.typingIdleMs = deps.typingIdleMs ?? 2500;
    this.scanIntervalMs = deps.scanIntervalMs ?? 200;
  }

  protected get doc(): Document {
    const resolved = this.explicitDoc ?? globalThis.document;
    if (!resolved) {
      throw new Error(`Document is unavailable for DOM adapter "${this.platformId}"`);
    }
    return resolved;
  }

  protected abstract extractActiveThread(): ActiveThreadInfo | null;
  protected abstract extractMessages(
    thread: ActiveThreadInfo,
    limit: number,
  ): NormalizedMessage[];
  protected abstract findComposerElement(): HTMLElement | null;
  protected abstract findSendButtonElement(): HTMLElement | null;
  protected getMutationWatchTarget(): Node {
    return this.doc.body ?? this.doc.documentElement;
  }

  async getActiveThread(): Promise<ActiveThreadInfo | null> {
    return this.extractActiveThread();
  }

  async readRecentMessages(limit = 20): Promise<ThreadSnapshot | null> {
    const thread = this.extractActiveThread();
    if (!thread) {
      return null;
    }

    const safeLimit = Math.max(0, limit);
    const messages = safeLimit === 0 ? [] : this.extractMessages(thread, safeLimit);
    const composer = this.findComposerElement();
    const composerText = readComposerText(composer);
    const isTyping = await this.isUserTyping();

    return {
      platform: this.platformId,
      threadId: thread.threadId,
      threadTitle: thread.threadTitle,
      isGroup: thread.isGroup,
      participants: thread.participants,
      messages,
      isUserTyping: isTyping,
      composerText,
      capturedAt: this.now(),
    };
  }

  async isUserTyping(): Promise<boolean> {
    return this.computeIsUserTyping();
  }

  private computeIsUserTyping(): boolean {
    const recentlyTyped = this.now() - this.lastTypingActivityAt < this.typingIdleMs;
    if (recentlyTyped) {
      return true;
    }

    const composer = this.findComposerElement();
    if (!composer) {
      return false;
    }

    const active = this.doc.activeElement;
    const composerFocused = Boolean(
      active && (active === composer || composer.contains(active)),
    );
    const hasUnsentText = readComposerText(composer).trim().length > 0;
    return composerFocused && hasUnsentText;
  }

  subscribeMessages(onMessage: NewMessageCallback): Unsubscribe {
    this.messageListeners.add(onMessage);
    this.ensureObserversRunning();
    this.seedCurrentThreadMessages();

    return () => {
      this.messageListeners.delete(onMessage);
      this.stopObserversIfUnused();
    };
  }

  subscribeThreadChange(onThreadChange: ThreadChangeCallback): Unsubscribe {
    this.threadListeners.add(onThreadChange);
    this.ensureObserversRunning();
    this.lastKnownThreadKey = this.extractActiveThread()?.threadId ?? null;

    return () => {
      this.threadListeners.delete(onThreadChange);
      this.stopObserversIfUnused();
    };
  }

  async insertDraft(
    text: string,
    options?: AdapterActionOptions,
  ): Promise<AdapterActionResult> {
    const active = this.extractActiveThread();
    if (!active) {
      return { ok: false, reason: "no_active_thread" };
    }
    if (options?.expectedThreadId && options.expectedThreadId !== active.threadId) {
      return { ok: false, reason: "active_thread_mismatch" };
    }

    const composer = this.findComposerElement();
    if (!composer) {
      return { ok: false, reason: "composer_not_found" };
    }

    return await insertTextIntoComposer(composer, text);
  }

  async sendMessage(
    text: string,
    options?: AdapterActionOptions,
  ): Promise<AdapterActionResult> {
    const trimmed = text.trim();
    if (!trimmed) {
      return { ok: false, reason: "empty_message" };
    }

    const active = this.extractActiveThread();
    if (!active) {
      return { ok: false, reason: "no_active_thread" };
    }
    if (options?.expectedThreadId && options.expectedThreadId !== active.threadId) {
      return { ok: false, reason: "active_thread_mismatch" };
    }

    const composer = this.findComposerElement();
    if (!composer) {
      return { ok: false, reason: "composer_not_found" };
    }

    const insertRes = await insertTextIntoComposer(composer, trimmed);
    if (!insertRes.ok) {
      return insertRes;
    }

    // Wait briefly for React/Lexical/Zalo UI to enable/mount the Send button after text input.
    await new Promise((resolve) => setTimeout(resolve, 80));

    const sendButton = this.findSendButtonElement();
    return triggerComposerSend(composer, sendButton);
  }

  /**
   * Manually triggers a DOM scan (useful in deterministic tests or after external navigation).
   */
  async scanNow(): Promise<void> {
    this.evaluateDomChanges();
  }

  dispose(): void {
    this.messageListeners.clear();
    this.threadListeners.clear();
    this.seenMessageIdsByThread.clear();
    this.teardownObservers();
  }

  protected parseSafeMessage(raw: NormalizedMessage): NormalizedMessage | null {
    const parsed = NormalizedMessageSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }

  private ensureObserversRunning(): void {
    this.attachTypingListeners();

    if (this.mutationObserver) {
      return;
    }

    const win = this.doc.defaultView;
    const ObserverCtor = win?.MutationObserver ?? globalThis.MutationObserver;
    if (ObserverCtor) {
      this.mutationObserver = new ObserverCtor(() => {
        this.scheduleScan();
      });
      this.mutationObserver.observe(this.getMutationWatchTarget(), {
        childList: true,
        subtree: true,
      });
    }

    // Fallback poll catches SPA pushState URL changes that don't mutate observed nodes immediately.
    this.pollTimer = setInterval(() => {
      this.checkThreadChange();
    }, 800);
  }

  private attachTypingListeners(): void {
    if (this.typingListenersAttached) {
      return;
    }
    this.doc.addEventListener("keydown", this.handleTypingActivity, true);
    this.doc.addEventListener("input", this.handleTypingActivity, true);
    this.typingListenersAttached = true;
  }

  private stopObserversIfUnused(): void {
    if (this.messageListeners.size === 0 && this.threadListeners.size === 0) {
      this.teardownObservers();
    }
  }

  private teardownObservers(): void {
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }
    if (this.scanTimer !== null) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.typingListenersAttached) {
      this.doc.removeEventListener("keydown", this.handleTypingActivity, true);
      this.doc.removeEventListener("input", this.handleTypingActivity, true);
      this.typingListenersAttached = false;
    }
  }

  private scheduleScan(): void {
    if (this.scanTimer !== null) {
      return;
    }
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null;
      this.evaluateDomChanges();
    }, this.scanIntervalMs);
  }

  private seedCurrentThreadMessages(): void {
    const thread = this.extractActiveThread();
    if (!thread) return;
    if (this.seenMessageIdsByThread.has(thread.threadId)) return;

    const initial = this.extractMessages(thread, 50);
    this.seenMessageIdsByThread.set(
      thread.threadId,
      new Set(initial.map((m) => m.id)),
    );
    this.lastKnownThreadKey = thread.threadId;
  }

  private checkThreadChange(): ActiveThreadInfo | null {
    const thread = this.extractActiveThread();
    const nextKey = thread?.threadId ?? null;

    if (nextKey !== this.lastKnownThreadKey) {
      this.lastKnownThreadKey = nextKey;
      if (thread && !this.seenMessageIdsByThread.has(thread.threadId)) {
        const initial = this.extractMessages(thread, 50);
        this.seenMessageIdsByThread.set(
          thread.threadId,
          new Set(initial.map((m) => m.id)),
        );
      }
      for (const listener of this.threadListeners) {
        listener(thread);
      }
    }

    return thread;
  }

  private evaluateDomChanges(): void {
    const thread = this.checkThreadChange();
    if (!thread || this.messageListeners.size === 0) {
      return;
    }

    const currentMessages = this.extractMessages(thread, 30);
    let seenIds = this.seenMessageIdsByThread.get(thread.threadId);
    if (!seenIds) {
      // First time observing this thread: seed existing history so we don't fire on old messages.
      seenIds = new Set(currentMessages.map((m) => m.id));
      this.seenMessageIdsByThread.set(thread.threadId, seenIds);
      return;
    }

    const newMessages: NormalizedMessage[] = [];
    for (const msg of currentMessages) {
      if (!seenIds.has(msg.id)) {
        seenIds.add(msg.id);
        newMessages.push(msg);
      }
    }

    if (newMessages.length === 0) {
      return;
    }

    const snapshot: ThreadSnapshot = {
      platform: this.platformId,
      threadId: thread.threadId,
      threadTitle: thread.threadTitle,
      isGroup: thread.isGroup,
      participants: thread.participants,
      messages: currentMessages,
      isUserTyping: this.computeIsUserTyping(),
      composerText: readComposerText(this.findComposerElement()),
      capturedAt: this.now(),
    };

    for (const msg of newMessages) {
      for (const listener of this.messageListeners) {
        listener(msg, snapshot);
      }
    }
  }
}
