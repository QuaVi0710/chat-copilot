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

export interface MockThreadSeed {
  threadId: string;
  threadTitle: string;
  isGroup?: boolean;
  participants?: string[];
  conversationSummary?: string;
  messages?: Array<{
    id?: string;
    direction: MessageDirection;
    senderName: string;
    senderId?: string;
    text: string;
    timestamp?: number;
    attachmentSummary?: string;
  }>;
}

export interface MockChatAdapterOptions {
  platformId?: PlatformId;
  selfName?: string;
  initialActiveThreadId?: string | null;
  threads?: MockThreadSeed[];
  now?: () => number;
}

interface InternalThreadState {
  threadId: string;
  threadTitle: string;
  isGroup: boolean;
  participants: string[];
  conversationSummary?: string;
  messages: NormalizedMessage[];
  isUserTyping: boolean;
  composerText: string;
}

export function createDefaultVietnameseMockThreads(baseTime = 1_760_000_000_000): MockThreadSeed[] {
  return [
    {
      threadId: "mock-linh-nguyen",
      threadTitle: "Linh Nguyễn",
      isGroup: false,
      participants: ["Linh Nguyễn", "Mình"],
      conversationSummary:
        "Hai bạn đang bàn kế hoạch ăn tối cuối tuần quanh khu Cầu Giấy.",
      messages: [
        {
          id: "msg-linh-1",
          direction: "outgoing",
          senderName: "Mình",
          text: "Chiều nay mấy giờ bạn tan làm đó?",
          timestamp: baseTime - 300_000,
        },
        {
          id: "msg-linh-2",
          direction: "incoming",
          senderName: "Linh Nguyễn",
          text: "Tầm 6h mình mới xong nè",
          timestamp: baseTime - 120_000,
        },
        {
          id: "msg-linh-3",
          direction: "incoming",
          senderName: "Linh Nguyễn",
          text: "Tối nay ăn bún đậu hay lẩu nướng đây?",
          timestamp: baseTime - 115_000,
        },
        {
          id: "msg-linh-4",
          direction: "incoming",
          senderName: "Linh Nguyễn",
          text: "Quán cũ gần công viên vẫn mở tới 10h đó",
          timestamp: baseTime - 110_000,
        },
      ],
    },
    {
      threadId: "mock-anh-minh-pm",
      threadTitle: "Anh Minh (PM)",
      isGroup: false,
      participants: ["Anh Minh", "Em"],
      conversationSummary:
        "Đang phối hợp kiểm tra bản staging cho sprint phát hành thứ Sáu.",
      messages: [
        {
          id: "msg-minh-1",
          direction: "incoming",
          senderName: "Anh Minh",
          text: "Em ơi chiều nay check giúp anh PR sửa lỗi webhook nhé",
          timestamp: baseTime - 240_000,
        },
        {
          id: "msg-minh-2",
          direction: "outgoing",
          senderName: "Em",
          text: "Dạ vâng anh, em đang kéo nhánh về test ạ.",
          timestamp: baseTime - 180_000,
        },
        {
          id: "msg-minh-3",
          direction: "incoming",
          senderName: "Anh Minh",
          text: "Ok em, test xong báo anh để anh merge trước 5h nha.",
          timestamp: baseTime - 60_000,
        },
      ],
    },
    {
      threadId: "mock-team-backend",
      threadTitle: "Team Backend K18",
      isGroup: true,
      participants: ["Huy", "Trang", "Nam", "Mình"],
      messages: [
        {
          id: "msg-grp-1",
          direction: "incoming",
          senderName: "Huy",
          text: "Ai đang giữ port 5432 trên server dev vậy mọi người?",
          timestamp: baseTime - 90_000,
        },
        {
          id: "msg-grp-2",
          direction: "incoming",
          senderName: "Trang",
          text: "Hình như container postgres cũ chưa tắt đó",
          timestamp: baseTime - 70_000,
        },
      ],
    },
  ];
}

/**
 * In-memory Vietnamese chat simulator implementing ChatPlatformAdapter
 * for deterministic unit and integration testing without real accounts.
 */
export class MockChatAdapter implements ChatPlatformAdapter {
  readonly platformId: PlatformId;
  private readonly selfName: string;
  private readonly now: () => number;
  private readonly threads = new Map<string, InternalThreadState>();
  private readonly messageListeners = new Set<NewMessageCallback>();
  private readonly threadChangeListeners = new Set<ThreadChangeCallback>();
  private activeThreadId: string | null;
  private nextSequence = 1;

  constructor(options: MockChatAdapterOptions = {}) {
    this.platformId = options.platformId ?? "mock-chat";
    this.selfName = options.selfName ?? "Mình";
    this.now = options.now ?? (() => Date.now());

    const seeds = options.threads ?? createDefaultVietnameseMockThreads(this.now());
    for (const seed of seeds) {
      const normalizedMessages = (seed.messages ?? []).map((msg, index) =>
        NormalizedMessageSchema.parse({
          id: msg.id ?? `${seed.threadId}-seed-${index + 1}`,
          platform: this.platformId,
          threadId: seed.threadId,
          direction: msg.direction,
          senderName: msg.senderName,
          senderId: msg.senderId,
          text: msg.text,
          timestamp: msg.timestamp ?? this.now(),
          attachmentSummary: msg.attachmentSummary,
        }),
      );

      this.threads.set(seed.threadId, {
        threadId: seed.threadId,
        threadTitle: seed.threadTitle,
        isGroup: seed.isGroup ?? false,
        participants: [...(seed.participants ?? [seed.threadTitle, this.selfName])],
        conversationSummary: seed.conversationSummary,
        messages: normalizedMessages,
        isUserTyping: false,
        composerText: "",
      });
    }

    if (options.initialActiveThreadId !== undefined) {
      this.activeThreadId = options.initialActiveThreadId;
    } else {
      this.activeThreadId = seeds[0]?.threadId ?? null;
    }
  }

  async getActiveThread(): Promise<ActiveThreadInfo | null> {
    const thread = this.getActiveInternalThread();
    if (!thread) {
      return null;
    }
    return {
      platform: this.platformId,
      threadId: thread.threadId,
      threadTitle: thread.threadTitle,
      isGroup: thread.isGroup,
      participants: [...thread.participants],
    };
  }

  async readRecentMessages(limit = 20): Promise<ThreadSnapshot | null> {
    const thread = this.getActiveInternalThread();
    if (!thread) {
      return null;
    }
    return this.buildSnapshot(thread, limit);
  }

  async isUserTyping(): Promise<boolean> {
    return this.getActiveInternalThread()?.isUserTyping ?? false;
  }

  subscribeMessages(onMessage: NewMessageCallback): Unsubscribe {
    this.messageListeners.add(onMessage);
    return () => {
      this.messageListeners.delete(onMessage);
    };
  }

  subscribeThreadChange(onThreadChange: ThreadChangeCallback): Unsubscribe {
    this.threadChangeListeners.add(onThreadChange);
    return () => {
      this.threadChangeListeners.delete(onThreadChange);
    };
  }

  async insertDraft(
    text: string,
    options?: AdapterActionOptions,
  ): Promise<AdapterActionResult> {
    const thread = this.getActiveInternalThread();
    if (!thread) {
      return { ok: false, reason: "no_active_thread" };
    }
    if (options?.expectedThreadId && options.expectedThreadId !== thread.threadId) {
      return { ok: false, reason: "active_thread_mismatch" };
    }

    thread.composerText = text;
    return { ok: true };
  }

  async sendMessage(
    text: string,
    options?: AdapterActionOptions,
  ): Promise<AdapterActionResult> {
    const trimmed = text.trim();
    if (!trimmed) {
      return { ok: false, reason: "empty_message" };
    }

    const thread = this.getActiveInternalThread();
    if (!thread) {
      return { ok: false, reason: "no_active_thread" };
    }
    if (options?.expectedThreadId && options.expectedThreadId !== thread.threadId) {
      return { ok: false, reason: "active_thread_mismatch" };
    }

    const message = this.appendMessage(thread, {
      direction: "outgoing",
      senderName: this.selfName,
      text: trimmed,
    });

    thread.composerText = "";
    thread.isUserTyping = false;

    this.emitMessage(message, thread);
    return { ok: true };
  }

  dispose(): void {
    this.messageListeners.clear();
    this.threadChangeListeners.clear();
  }

  // --- Simulation Helpers for Tests ---

  switchThread(threadId: string | null): ActiveThreadInfo | null {
    if (threadId !== null && !this.threads.has(threadId)) {
      throw new Error(`Mock thread "${threadId}" does not exist`);
    }
    this.activeThreadId = threadId;
    const thread = this.getActiveInternalThread();
    const info: ActiveThreadInfo | null = thread
      ? {
          platform: this.platformId,
          threadId: thread.threadId,
          threadTitle: thread.threadTitle,
          isGroup: thread.isGroup,
          participants: [...thread.participants],
        }
      : null;

    for (const listener of this.threadChangeListeners) {
      listener(info);
    }
    return info;
  }

  simulateUserTyping(isTyping: boolean, composerText?: string, threadId?: string): void {
    const thread = this.resolveTargetThread(threadId);
    thread.isUserTyping = isTyping;
    if (composerText !== undefined) {
      thread.composerText = composerText;
    }
  }

  getComposerText(threadId?: string): string {
    return this.resolveTargetThread(threadId).composerText;
  }

  simulateIncomingMessage(
    text: string,
    options: {
      threadId?: string;
      senderName?: string;
      id?: string;
      timestamp?: number;
      attachmentSummary?: string;
    } = {},
  ): NormalizedMessage {
    const thread = this.resolveTargetThread(options.threadId);
    const message = this.appendMessage(thread, {
      id: options.id,
      direction: "incoming",
      senderName: options.senderName ?? thread.threadTitle,
      text,
      timestamp: options.timestamp,
      attachmentSummary: options.attachmentSummary,
    });

    this.emitMessage(message, thread);
    return message;
  }

  simulateIncomingBurst(
    texts: string[],
    options: {
      threadId?: string;
      senderName?: string;
      startTimestamp?: number;
      stepMs?: number;
    } = {},
  ): NormalizedMessage[] {
    const baseTs = options.startTimestamp ?? this.now();
    const stepMs = options.stepMs ?? 800;

    return texts.map((text, idx) =>
      this.simulateIncomingMessage(text, {
        threadId: options.threadId,
        senderName: options.senderName,
        timestamp: baseTs + idx * stepMs,
      }),
    );
  }

  private resolveTargetThread(threadId?: string): InternalThreadState {
    const targetId = threadId ?? this.activeThreadId;
    if (!targetId) {
      throw new Error("No active mock thread");
    }
    const thread = this.threads.get(targetId);
    if (!thread) {
      throw new Error(`Mock thread "${targetId}" does not exist`);
    }
    return thread;
  }

  private getActiveInternalThread(): InternalThreadState | null {
    if (!this.activeThreadId) {
      return null;
    }
    return this.threads.get(this.activeThreadId) ?? null;
  }

  private appendMessage(
    thread: InternalThreadState,
    input: {
      id?: string;
      direction: MessageDirection;
      senderName: string;
      text: string;
      timestamp?: number;
      attachmentSummary?: string;
    },
  ): NormalizedMessage {
    const id = input.id ?? `${thread.threadId}-sim-${this.nextSequence++}`;
    const message = NormalizedMessageSchema.parse({
      id,
      platform: this.platformId,
      threadId: thread.threadId,
      direction: input.direction,
      senderName: input.senderName,
      text: input.text,
      timestamp: input.timestamp ?? this.now(),
      attachmentSummary: input.attachmentSummary,
    });
    thread.messages.push(message);
    return message;
  }

  private buildSnapshot(thread: InternalThreadState, limit: number): ThreadSnapshot {
    const safeLimit = Math.max(0, limit);
    const messages = safeLimit === 0 ? [] : thread.messages.slice(-safeLimit);

    return {
      platform: this.platformId,
      threadId: thread.threadId,
      threadTitle: thread.threadTitle,
      isGroup: thread.isGroup,
      participants: [...thread.participants],
      messages: [...messages],
      conversationSummary: thread.conversationSummary,
      isUserTyping: thread.isUserTyping,
      composerText: thread.composerText,
      capturedAt: this.now(),
    };
  }

  private emitMessage(message: NormalizedMessage, thread: InternalThreadState): void {
    const snapshot = this.buildSnapshot(thread, 20);
    for (const listener of this.messageListeners) {
      listener(message, snapshot);
    }
  }
}
