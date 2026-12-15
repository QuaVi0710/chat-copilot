import { MockChatAdapter } from "@chat-copilot/adapter-mock-chat";
import { createDefaultContactProfile, ReplyMode } from "@chat-copilot/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContentBridgeTransport,
  ContentCopilotController,
} from "../content/content-controller.js";
import { RuntimeEvent, SuggestReplyResponse } from "../shared/messages.js";

describe("ContentCopilotController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces incoming bursts for 5000ms and defaults to safe draft mode without auto-sending", async () => {
    const adapter = new MockChatAdapter();
    const events: RuntimeEvent[] = [];
    const suggestCalls: string[] = [];

    const makeSuggestion = (action: "draft" | "auto"): SuggestReplyResponse => ({
      decision: {
        shouldReply: true,
        replyText: "6h30 mình qua đón nha!",
        confidence: 0.92,
        reason: "Trả lời lời rủ ăn tối",
      },
      safety: {
        allowed: true,
        effectiveAction: action,
        canAutoSend: action === "auto",
        reason: action === "auto" ? "Whitelisted" : "Draft mode",
      },
      execution: {
        executeAction: action,
        reason: action === "auto" ? "Approved" : "Draft mode",
      },
      logId: "log-1",
    });

    let currentMode: ReplyMode = "draft";
    const bridge: ContentBridgeTransport = {
      getContact: async (platform, threadId) => ({
        contact: createDefaultContactProfile(platform, threadId, {
          replyMode: currentMode,
        }),
        autoWhitelisted: currentMode === "auto",
        exists: true,
      }),
      suggestReply: async (params) => {
        suggestCalls.push(params.snapshot.threadId);
        return makeSuggestion(currentMode === "auto" ? "auto" : "draft");
      },
      emitEvent: (ev) => events.push(ev),
    };

    const controller = new ContentCopilotController({
      adapter,
      bridge,
      debounceWindowMs: 5000,
    });
    await controller.start();

    adapter.simulateIncomingBurst(["À quên", "Tới cổng gọi mình nha"]);

    // Not flushed before 5000ms
    await vi.advanceTimersByTimeAsync(4500);
    expect(suggestCalls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(500);
    expect(suggestCalls).toEqual(["mock-linh-nguyen"]);
    expect(events.some((e) => e.type === "COPILOT_SUGGESTION_EVENT")).toBe(true);

    // Safe default draft mode MUST NOT auto-send
    const messagesAfterDraft = (await adapter.readRecentMessages(20))?.messages ?? [];
    expect(messagesAfterDraft.at(-1)?.direction).toBe("incoming");

    // Manual insertDraft + sendMessage commands work cleanly
    const insertRes = await controller.handleCommand({
      type: "CONTENT_INSERT_DRAFT",
      text: "6h30 mình qua đón nha!",
      expectedThreadId: "mock-linh-nguyen",
    });
    expect(insertRes.ok).toBe(true);
    expect(adapter.getComposerText("mock-linh-nguyen")).toBe("6h30 mình qua đón nha!");

    // Auto mode cancels send if user starts typing before send executes
    currentMode = "auto";
    adapter.simulateIncomingMessage("Nhanh nhé!");
    adapter.simulateUserTyping(true, "Đang gõ...");
    await vi.advanceTimersByTimeAsync(5000);
    const messagesWhileTyping = (await adapter.readRecentMessages(20))?.messages ?? [];
    expect(messagesWhileTyping.at(-1)?.direction).toBe("incoming");

    // Auto mode sends only when not typing
    adapter.simulateUserTyping(false, "");
    adapter.simulateIncomingMessage("Alo?");
    await vi.advanceTimersByTimeAsync(5000);
    const messagesAfterAuto = (await adapter.readRecentMessages(20))?.messages ?? [];
    expect(messagesAfterAuto.at(-1)?.direction).toBe("outgoing");
    expect(messagesAfterAuto.at(-1)?.text).toBe("6h30 mình qua đón nha!");

    controller.dispose();
  });
});
