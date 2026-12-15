import {
  buildThreadKey,
  ContactProfile,
  ContactProfileSchema,
  PlatformId,
  ReplyDecision,
  ReplyDecisionSchema,
  ThreadSnapshot,
  ThreadSnapshotSchema,
} from "./models.js";

export type SafetyBlockedReason =
  | "thread_mismatch"
  | "mode_off"
  | "no_incoming_message"
  | "last_message_outgoing"
  | "user_typing"
  | "composer_not_empty"
  | "rate_limited";

export type SafetyAction = "block" | "pause" | "draft" | "auto";

export interface SafetyEvaluation {
  allowed: boolean;
  effectiveAction: SafetyAction;
  canAutoSend: boolean;
  blockedReason?: SafetyBlockedReason;
  reason: string;
  retryAfterMs?: number;
}

export interface DecisionExecutionResult {
  executeAction: "block" | "skip" | "draft" | "auto";
  reason: string;
}

export interface SafetyGuardConfig {
  /** Minimum delay between replies in the same thread (default 5000ms). */
  minCooldownMs?: number;
  /** Maximum replies allowed within windowMs per thread (default 6). */
  maxRepliesPerWindow?: number;
  /** Sliding rate-limit window per thread in milliseconds (default 60000ms). */
  windowMs?: number;
  /** Require explicit thread whitelist before allowing auto mode (default true). */
  requireWhitelistForAuto?: boolean;
  /** Initial set of whitelisted thread keys (`platform:threadId`). */
  autoWhitelist?: Iterable<string>;
  /** Pause auto triggers when composer has non-empty unsent text (default true). */
  respectNonEmptyComposer?: boolean;
  /** Minimum LLM confidence required to auto-send without falling back to draft (default 0.75). */
  minAutoConfidence?: number;
  now?: () => number;
}

export interface SafetyEvaluationInput {
  snapshot: ThreadSnapshot;
  profile: ContactProfile;
  triggerSource?: "auto_event" | "manual";
  now?: number;
}

/**
 * Enforces safe-by-default draft mode, self-reply blocking, off-mode blocking,
 * user-typing pause, per-thread rate limits, and auto-mode whitelist requirements.
 */
export class SafetyGuard {
  private readonly minCooldownMs: number;
  private readonly maxRepliesPerWindow: number;
  private readonly windowMs: number;
  private readonly requireWhitelistForAuto: boolean;
  private readonly respectNonEmptyComposer: boolean;
  private readonly minAutoConfidence: number;
  private readonly now: () => number;
  private readonly autoWhitelist: Set<string>;
  private readonly threadReplyTimestamps = new Map<string, number[]>();

  constructor(config: SafetyGuardConfig = {}) {
    this.minCooldownMs = config.minCooldownMs ?? 5_000;
    this.maxRepliesPerWindow = config.maxRepliesPerWindow ?? 6;
    this.windowMs = config.windowMs ?? 60_000;
    this.requireWhitelistForAuto = config.requireWhitelistForAuto ?? true;
    this.respectNonEmptyComposer = config.respectNonEmptyComposer ?? true;
    this.minAutoConfidence = config.minAutoConfidence ?? 0.75;
    this.now = config.now ?? (() => Date.now());
    this.autoWhitelist = new Set(config.autoWhitelist ?? []);
  }

  setAutoWhitelist(threadKeys: Iterable<string>): void {
    this.autoWhitelist.clear();
    for (const key of threadKeys) {
      this.autoWhitelist.add(key);
    }
  }

  addToAutoWhitelist(platform: PlatformId, threadId: string): void {
    this.autoWhitelist.add(buildThreadKey(platform, threadId));
  }

  removeFromAutoWhitelist(platform: PlatformId, threadId: string): boolean {
    return this.autoWhitelist.delete(buildThreadKey(platform, threadId));
  }

  isAutoWhitelisted(platform: PlatformId, threadId: string): boolean {
    return this.autoWhitelist.has(buildThreadKey(platform, threadId));
  }

  evaluate(input: SafetyEvaluationInput): SafetyEvaluation {
    const snapshot = ThreadSnapshotSchema.parse(input.snapshot);
    const profile = ContactProfileSchema.parse(input.profile);
    const triggerSource = input.triggerSource ?? "auto_event";
    const currentTime = input.now ?? this.now();

    if (snapshot.platform !== profile.platform || snapshot.threadId !== profile.threadId) {
      return {
        allowed: false,
        effectiveAction: "block",
        canAutoSend: false,
        blockedReason: "thread_mismatch",
        reason: "Snapshot thread does not match ContactProfile thread",
      };
    }

    if (profile.replyMode === "off") {
      return {
        allowed: false,
        effectiveAction: "block",
        canAutoSend: false,
        blockedReason: "mode_off",
        reason: "Reply mode is set to off for this thread",
      };
    }

    const latestMessage = snapshot.messages.at(-1);
    if (!latestMessage) {
      return {
        allowed: false,
        effectiveAction: "block",
        canAutoSend: false,
        blockedReason: "no_incoming_message",
        reason: "No messages present in thread snapshot",
      };
    }

    if (latestMessage.direction === "outgoing") {
      return {
        allowed: false,
        effectiveAction: "block",
        canAutoSend: false,
        blockedReason: "last_message_outgoing",
        reason: "Blocked self-reply because the latest message is outgoing",
      };
    }

    if (snapshot.isUserTyping) {
      return {
        allowed: false,
        effectiveAction: "pause",
        canAutoSend: false,
        blockedReason: "user_typing",
        reason: "Paused because the user is currently typing in the composer",
      };
    }

    if (
      triggerSource === "auto_event" &&
      this.respectNonEmptyComposer &&
      (snapshot.composerText?.trim().length ?? 0) > 0
    ) {
      return {
        allowed: false,
        effectiveAction: "pause",
        canAutoSend: false,
        blockedReason: "composer_not_empty",
        reason: "Paused auto trigger because the composer already contains unsent text",
      };
    }

    const rateLimitCheck = this.checkRateLimit(
      snapshot.platform,
      snapshot.threadId,
      currentTime,
    );
    if (!rateLimitCheck.allowed) {
      return {
        allowed: false,
        effectiveAction: "block",
        canAutoSend: false,
        blockedReason: "rate_limited",
        reason: rateLimitCheck.reason,
        retryAfterMs: rateLimitCheck.retryAfterMs,
      };
    }

    if (profile.replyMode === "draft") {
      return {
        allowed: true,
        effectiveAction: "draft",
        canAutoSend: false,
        reason: "Safe default draft mode enabled",
      };
    }

    // profile.replyMode === "auto"
    if (
      this.requireWhitelistForAuto &&
      !this.isAutoWhitelisted(snapshot.platform, snapshot.threadId)
    ) {
      return {
        allowed: true,
        effectiveAction: "draft",
        canAutoSend: false,
        reason: "Thread is not in auto-reply whitelist; downgraded safely to draft mode",
      };
    }

    return {
      allowed: true,
      effectiveAction: "auto",
      canAutoSend: true,
      reason: "Thread passed all safety checks and is whitelisted for auto mode",
    };
  }

  /**
   * Evaluates an LLM ReplyDecision against a prior SafetyEvaluation before executing
   * draft insertion or auto-send. Low-confidence auto replies degrade safely to draft.
   */
  evaluateDecisionForExecution(
    rawDecision: ReplyDecision,
    evaluation: SafetyEvaluation,
  ): DecisionExecutionResult {
    const decision = ReplyDecisionSchema.parse(rawDecision);

    if (!evaluation.allowed) {
      return {
        executeAction: "block",
        reason: evaluation.reason,
      };
    }

    if (!decision.shouldReply || decision.replyText.trim().length === 0) {
      return {
        executeAction: "skip",
        reason: "Model decided not to reply to this message",
      };
    }

    if (evaluation.effectiveAction === "auto" && evaluation.canAutoSend) {
      if (decision.confidence < this.minAutoConfidence) {
        return {
          executeAction: "draft",
          reason: `Confidence ${decision.confidence.toFixed(2)} below auto threshold ${this.minAutoConfidence.toFixed(2)}; downgraded to draft`,
        };
      }
      return {
        executeAction: "auto",
        reason: "Auto-send approved by safety guard and confidence threshold",
      };
    }

    return {
      executeAction: "draft",
      reason: "Draft mode active",
    };
  }

  /**
   * Records a generated/sent reply timestamp for per-thread rate limiting.
   */
  recordReply(platform: PlatformId, threadId: string, now?: number): void {
    const currentTime = now ?? this.now();
    const key = buildThreadKey(platform, threadId);
    const pruned = this.getPrunedTimestamps(key, currentTime);
    pruned.push(currentTime);
    this.threadReplyTimestamps.set(key, pruned);
  }

  resetThreadRateLimit(platform: PlatformId, threadId: string): void {
    this.threadReplyTimestamps.delete(buildThreadKey(platform, threadId));
  }

  private checkRateLimit(
    platform: PlatformId,
    threadId: string,
    currentTime: number,
  ): { allowed: true } | { allowed: false; reason: string; retryAfterMs: number } {
    const key = buildThreadKey(platform, threadId);
    const recent = this.getPrunedTimestamps(key, currentTime);
    this.threadReplyTimestamps.set(key, recent);

    const lastTimestamp = recent.at(-1);
    if (lastTimestamp !== undefined) {
      const elapsed = currentTime - lastTimestamp;
      if (elapsed < this.minCooldownMs) {
        return {
          allowed: false,
          reason: `Thread cooldown active (${this.minCooldownMs - elapsed}ms remaining)`,
          retryAfterMs: this.minCooldownMs - elapsed,
        };
      }
    }

    if (recent.length >= this.maxRepliesPerWindow) {
      const oldest = recent[0] ?? currentTime;
      const retryAfterMs = Math.max(1, oldest + this.windowMs - currentTime);
      return {
        allowed: false,
        reason: `Per-thread rate limit exceeded (${this.maxRepliesPerWindow} replies per ${this.windowMs}ms)`,
        retryAfterMs,
      };
    }

    return { allowed: true };
  }

  private getPrunedTimestamps(key: string, currentTime: number): number[] {
    const existing = this.threadReplyTimestamps.get(key);
    if (!existing) {
      return [];
    }
    const windowStart = currentTime - this.windowMs;
    return existing.filter((ts) => ts > windowStart);
  }
}
