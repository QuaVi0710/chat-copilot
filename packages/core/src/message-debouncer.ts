import {
  buildThreadKey,
  NormalizedMessage,
  NormalizedMessageSchema,
  PlatformId,
  ThreadSnapshot,
  ThreadSnapshotSchema,
} from "./models.js";

export const DEFAULT_DEBOUNCE_WINDOW_MS = 5000;

export interface DebouncedMessageBatch {
  platform: PlatformId;
  threadId: string;
  messages: NormalizedMessage[];
  latestMessage: NormalizedMessage;
  snapshot?: ThreadSnapshot;
  firstReceivedAt: number;
  lastReceivedAt: number;
}

export interface MessageDebouncerConfig {
  /** Delay after the last incoming message before flushing (default 5000ms). */
  windowMs?: number;
  /** Optional upper bound before forcing a flush during continuous incoming bursts. */
  maxWaitMs?: number;
  /** Cancel any pending incoming batch when an outgoing message is observed (default true). */
  cancelOnOutgoing?: boolean;
  onFlush: (batch: DebouncedMessageBatch) => void | Promise<void>;
  onError?: (error: unknown, batch: DebouncedMessageBatch) => void;
  now?: () => number;
}

export interface EnqueueResult {
  accepted: boolean;
  reason: "queued" | "duplicate_ignored" | "outgoing_ignored" | "outgoing_cancelled_pending";
  pendingCount: number;
}

interface PendingBatch {
  platform: PlatformId;
  threadId: string;
  messages: NormalizedMessage[];
  seenIds: Set<string>;
  snapshot?: ThreadSnapshot;
  firstReceivedAt: number;
  lastReceivedAt: number;
  debounceTimer: ReturnType<typeof setTimeout>;
  maxWaitTimer?: ReturnType<typeof setTimeout>;
}

/**
 * Coalesces consecutive incoming messages per thread within a sliding debounce window
 * so the LLM is invoked once after the peer finishes sending a burst of short messages.
 */
export class MessageDebouncer {
  private readonly windowMs: number;
  private readonly maxWaitMs: number | undefined;
  private readonly cancelOnOutgoing: boolean;
  private readonly onFlush: (batch: DebouncedMessageBatch) => void | Promise<void>;
  private readonly onError: ((error: unknown, batch: DebouncedMessageBatch) => void) | undefined;
  private readonly now: () => number;
  private readonly pending = new Map<string, PendingBatch>();

  constructor(config: MessageDebouncerConfig) {
    const windowMs = config.windowMs ?? DEFAULT_DEBOUNCE_WINDOW_MS;
    if (!Number.isFinite(windowMs) || windowMs < 0) {
      throw new RangeError(`windowMs must be a non-negative finite number, received ${windowMs}`);
    }
    if (
      config.maxWaitMs !== undefined &&
      (!Number.isFinite(config.maxWaitMs) || config.maxWaitMs <= 0)
    ) {
      throw new RangeError(`maxWaitMs must be a positive finite number, received ${config.maxWaitMs}`);
    }

    this.windowMs = windowMs;
    this.maxWaitMs = config.maxWaitMs;
    this.cancelOnOutgoing = config.cancelOnOutgoing ?? true;
    this.onFlush = config.onFlush;
    this.onError = config.onError;
    this.now = config.now ?? (() => Date.now());
  }

  enqueue(rawMessage: NormalizedMessage, rawSnapshot?: ThreadSnapshot): EnqueueResult {
    const message = NormalizedMessageSchema.parse(rawMessage);
    const snapshot = rawSnapshot !== undefined ? ThreadSnapshotSchema.parse(rawSnapshot) : undefined;
    const key = buildThreadKey(message.platform, message.threadId);

    if (message.direction === "outgoing") {
      if (this.cancelOnOutgoing && this.cancel(message.platform, message.threadId)) {
        return {
          accepted: false,
          reason: "outgoing_cancelled_pending",
          pendingCount: 0,
        };
      }
      return {
        accepted: false,
        reason: "outgoing_ignored",
        pendingCount: this.pending.get(key)?.messages.length ?? 0,
      };
    }

    const currentTime = this.now();
    const existing = this.pending.get(key);

    if (existing) {
      if (existing.seenIds.has(message.id)) {
        return {
          accepted: false,
          reason: "duplicate_ignored",
          pendingCount: existing.messages.length,
        };
      }

      clearTimeout(existing.debounceTimer);
      existing.messages.push(message);
      existing.seenIds.add(message.id);
      if (snapshot !== undefined) {
        existing.snapshot = snapshot;
      }
      existing.lastReceivedAt = currentTime;
      existing.debounceTimer = this.scheduleDebounceTimer(key);

      return {
        accepted: true,
        reason: "queued",
        pendingCount: existing.messages.length,
      };
    }

    const entry: PendingBatch = {
      platform: message.platform,
      threadId: message.threadId,
      messages: [message],
      seenIds: new Set([message.id]),
      snapshot,
      firstReceivedAt: currentTime,
      lastReceivedAt: currentTime,
      debounceTimer: this.scheduleDebounceTimer(key),
    };

    if (this.maxWaitMs !== undefined) {
      entry.maxWaitTimer = setTimeout(() => {
        void this.flushByKey(key);
      }, this.maxWaitMs);
    }

    this.pending.set(key, entry);

    return {
      accepted: true,
      reason: "queued",
      pendingCount: 1,
    };
  }

  cancel(platform: PlatformId, threadId: string): boolean {
    const key = buildThreadKey(platform, threadId);
    const entry = this.pending.get(key);
    if (!entry) {
      return false;
    }

    this.clearTimers(entry);
    this.pending.delete(key);
    return true;
  }

  async flushNow(platform: PlatformId, threadId: string): Promise<boolean> {
    const key = buildThreadKey(platform, threadId);
    return this.flushByKey(key);
  }

  getPendingCount(platform: PlatformId, threadId: string): number {
    const key = buildThreadKey(platform, threadId);
    return this.pending.get(key)?.messages.length ?? 0;
  }

  dispose(): void {
    for (const entry of this.pending.values()) {
      this.clearTimers(entry);
    }
    this.pending.clear();
  }

  private scheduleDebounceTimer(key: string): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      void this.flushByKey(key);
    }, this.windowMs);
  }

  private clearTimers(entry: PendingBatch): void {
    clearTimeout(entry.debounceTimer);
    if (entry.maxWaitTimer !== undefined) {
      clearTimeout(entry.maxWaitTimer);
    }
  }

  private async flushByKey(key: string): Promise<boolean> {
    const entry = this.pending.get(key);
    if (!entry) {
      return false;
    }

    this.clearTimers(entry);
    this.pending.delete(key);

    const latestMessage = entry.messages.at(-1);
    if (!latestMessage) {
      return false;
    }

    const batch: DebouncedMessageBatch = {
      platform: entry.platform,
      threadId: entry.threadId,
      messages: [...entry.messages],
      latestMessage,
      snapshot: entry.snapshot,
      firstReceivedAt: entry.firstReceivedAt,
      lastReceivedAt: entry.lastReceivedAt,
    };

    try {
      await this.onFlush(batch);
    } catch (error) {
      this.onError?.(error, batch);
    }

    return true;
  }
}
