import { describe, expect, it } from "vitest";
import {
  buildThreadKey,
  ContactProfile,
  createDefaultContactProfile,
  ThreadSnapshot,
} from "../models.js";
import { SafetyGuard } from "../safety-guard.js";

function makeSnapshot(overrides: Partial<ThreadSnapshot> = {}): ThreadSnapshot {
  return {
    platform: overrides.platform ?? "zalo-web",
    threadId: overrides.threadId ?? "thread-linh",
    threadTitle: overrides.threadTitle ?? "Linh",
    isGroup: overrides.isGroup ?? false,
    participants: overrides.participants ?? ["Linh", "Mình"],
    messages: overrides.messages ?? [
      {
        id: "m-1",
        platform: overrides.platform ?? "zalo-web",
        threadId: overrides.threadId ?? "thread-linh",
        direction: "incoming",
        senderName: "Linh",
        text: "Tối nay đi ăn không?",
        timestamp: 1_760_000_000_000,
      },
    ],
    conversationSummary: overrides.conversationSummary,
    isUserTyping: overrides.isUserTyping ?? false,
    composerText: overrides.composerText ?? "",
    capturedAt: overrides.capturedAt ?? 1_760_000_001_000,
  };
}

function makeProfile(overrides: Partial<ContactProfile> = {}): ContactProfile {
  return createDefaultContactProfile(
    overrides.platform ?? "zalo-web",
    overrides.threadId ?? "thread-linh",
    overrides,
  );
}

describe("SafetyGuard", () => {
  it("defaults ContactProfile to safe draft mode and never auto-sends in draft mode", () => {
    const guard = new SafetyGuard();
    const profile = makeProfile();
    expect(profile.replyMode).toBe("draft");

    const evaluation = guard.evaluate({
      snapshot: makeSnapshot(),
      profile,
      now: 100_000,
    });

    expect(evaluation.allowed).toBe(true);
    expect(evaluation.effectiveAction).toBe("draft");
    expect(evaluation.canAutoSend).toBe(false);
  });

  it("blocks when replyMode is off", () => {
    const guard = new SafetyGuard();
    const evaluation = guard.evaluate({
      snapshot: makeSnapshot(),
      profile: makeProfile({ replyMode: "off" }),
    });

    expect(evaluation.allowed).toBe(false);
    expect(evaluation.effectiveAction).toBe("block");
    expect(evaluation.blockedReason).toBe("mode_off");
  });

  it("blocks self-reply when the latest message is outgoing or thread is empty", () => {
    const guard = new SafetyGuard();

    const outgoingEval = guard.evaluate({
      snapshot: makeSnapshot({
        messages: [
          {
            id: "m-out",
            platform: "zalo-web",
            threadId: "thread-linh",
            direction: "outgoing",
            senderName: "Mình",
            text: "Ok lát nữa mình qua",
            timestamp: 1_760_000_000_000,
          },
        ],
      }),
      profile: makeProfile({ replyMode: "auto" }),
    });

    expect(outgoingEval.allowed).toBe(false);
    expect(outgoingEval.blockedReason).toBe("last_message_outgoing");

    const emptyEval = guard.evaluate({
      snapshot: makeSnapshot({ messages: [] }),
      profile: makeProfile(),
    });
    expect(emptyEval.allowed).toBe(false);
    expect(emptyEval.blockedReason).toBe("no_incoming_message");
  });

  it("pauses when the user is currently typing or has unsent composer text", () => {
    const guard = new SafetyGuard();

    const typingEval = guard.evaluate({
      snapshot: makeSnapshot({ isUserTyping: true }),
      profile: makeProfile({ replyMode: "auto" }),
    });
    expect(typingEval.allowed).toBe(false);
    expect(typingEval.effectiveAction).toBe("pause");
    expect(typingEval.blockedReason).toBe("user_typing");

    const composerEval = guard.evaluate({
      snapshot: makeSnapshot({ isUserTyping: false, composerText: "Đang định nhắn..." }),
      profile: makeProfile({ replyMode: "auto" }),
      triggerSource: "auto_event",
    });
    expect(composerEval.allowed).toBe(false);
    expect(composerEval.effectiveAction).toBe("pause");
    expect(composerEval.blockedReason).toBe("composer_not_empty");
  });

  it("blocks mismatched snapshot/profile threads", () => {
    const guard = new SafetyGuard();
    const evaluation = guard.evaluate({
      snapshot: makeSnapshot({ threadId: "thread-a" }),
      profile: makeProfile({ threadId: "thread-b" }),
    });

    expect(evaluation.allowed).toBe(false);
    expect(evaluation.blockedReason).toBe("thread_mismatch");
  });

  it("enforces per-thread cooldown and sliding window rate limit without blocking other threads", () => {
    const guard = new SafetyGuard({
      minCooldownMs: 5_000,
      maxRepliesPerWindow: 2,
      windowMs: 60_000,
    });
    const profileA = makeProfile({ threadId: "thread-a" });
    const snapshotA = makeSnapshot({ threadId: "thread-a" });
    const profileB = makeProfile({ threadId: "thread-b" });
    const snapshotB = makeSnapshot({ threadId: "thread-b" });

    // 1st reply at t=10_000
    expect(guard.evaluate({ snapshot: snapshotA, profile: profileA, now: 10_000 }).allowed).toBe(
      true,
    );
    guard.recordReply("zalo-web", "thread-a", 10_000);

    // Cooldown violation at t=12_000 (needs 5_000ms)
    const cooldownBlocked = guard.evaluate({
      snapshot: snapshotA,
      profile: profileA,
      now: 12_000,
    });
    expect(cooldownBlocked.allowed).toBe(false);
    expect(cooldownBlocked.blockedReason).toBe("rate_limited");
    expect(cooldownBlocked.retryAfterMs).toBe(3_000);

    // Thread B is completely unaffected
    expect(guard.evaluate({ snapshot: snapshotB, profile: profileB, now: 12_000 }).allowed).toBe(
      true,
    );

    // 2nd reply on Thread A at t=20_000 succeeds
    expect(guard.evaluate({ snapshot: snapshotA, profile: profileA, now: 20_000 }).allowed).toBe(
      true,
    );
    guard.recordReply("zalo-web", "thread-a", 20_000);

    // 3rd reply within 60s window at t=30_000 is blocked by maxRepliesPerWindow=2
    const windowBlocked = guard.evaluate({
      snapshot: snapshotA,
      profile: profileA,
      now: 30_000,
    });
    expect(windowBlocked.allowed).toBe(false);
    expect(windowBlocked.blockedReason).toBe("rate_limited");
    expect(windowBlocked.retryAfterMs).toBe(40_000); // 10_000 + 60_000 - 30_000

    // After first timestamp expires at t=70_001, Thread A recovers
    expect(guard.evaluate({ snapshot: snapshotA, profile: profileA, now: 70_001 }).allowed).toBe(
      true,
    );
  });

  it("downgrades auto mode to draft unless thread is explicitly whitelisted", () => {
    const guard = new SafetyGuard({
      requireWhitelistForAuto: true,
      minAutoConfidence: 0.8,
    });
    const profile = makeProfile({ replyMode: "auto" });
    const snapshot = makeSnapshot();

    // Not in whitelist -> downgraded safely to draft
    const nonWhitelisted = guard.evaluate({ snapshot, profile, now: 100_000 });
    expect(nonWhitelisted.allowed).toBe(true);
    expect(nonWhitelisted.effectiveAction).toBe("draft");
    expect(nonWhitelisted.canAutoSend).toBe(false);

    // Add to whitelist -> auto allowed
    guard.setAutoWhitelist([buildThreadKey("zalo-web", "thread-linh")]);
    const whitelisted = guard.evaluate({ snapshot, profile, now: 100_000 });
    expect(whitelisted.allowed).toBe(true);
    expect(whitelisted.effectiveAction).toBe("auto");
    expect(whitelisted.canAutoSend).toBe(true);

    // Low confidence decision downgrades to draft
    const lowConfidenceExec = guard.evaluateDecisionForExecution(
      {
        shouldReply: true,
        replyText: "Ừ tối đi nhé",
        confidence: 0.6,
        reason: "Chưa chắc chắn lịch trống",
      },
      whitelisted,
    );
    expect(lowConfidenceExec.executeAction).toBe("draft");

    // High confidence decision allows auto
    const highConfidenceExec = guard.evaluateDecisionForExecution(
      {
        shouldReply: true,
        replyText: "Ok bạn 6h30 mình qua đón nha",
        confidence: 0.92,
        reason: "Lời mời rõ ràng từ bạn thân",
      },
      whitelisted,
    );
    expect(highConfidenceExec.executeAction).toBe("auto");

    // shouldReply=false skips execution
    const skipExec = guard.evaluateDecisionForExecution(
      {
        shouldReply: false,
        replyText: "",
        confidence: 0.95,
        reason: "Không cần trả lời thêm",
      },
      whitelisted,
    );
    expect(skipExec.executeAction).toBe("skip");
  });
});
