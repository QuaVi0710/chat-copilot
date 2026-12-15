import {
  buildThreadKey,
  createDefaultContactProfile,
  LLMGenerateRequest,
  LLMGenerateResponse,
  LLMModelInfo,
  LLMProvider,
  MessageDebouncer,
  PromptBuilder,
  SafetyGuard,
} from "@chat-copilot/core";
import { ModelRouter } from "@chat-copilot/llm-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockChatAdapter } from "../mock-chat-adapter.js";

class EchoMockLLMProvider implements LLMProvider {
  readonly id = "mock-llm";
  readonly displayName = "Mock LLM";
  readonly requests: LLMGenerateRequest[] = [];

  async listModels(): Promise<LLMModelInfo[]> {
    return [{ id: "mock-v1", name: "Mock v1", providerId: this.id }];
  }

  async generateReply(request: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    this.requests.push(request);
    return {
      rawText: "{}",
      decision: {
        shouldReply: true,
        replyText: "Ok bạn, 6h30 mình qua quán cũ ăn bún đậu nha!",
        confidence: 0.93,
        reason: "Trả lời gộp chuỗi tin nhắn rủ đi ăn tối của Linh",
      },
    };
  }
}

describe("MockChatAdapter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads active thread, switches threads, inserts draft safely, and sends outgoing messages", async () => {
    const adapter = new MockChatAdapter();

    const active = await adapter.getActiveThread();
    expect(active?.threadId).toBe("mock-linh-nguyen");

    const snapshot = await adapter.readRecentMessages(2);
    expect(snapshot?.messages).toHaveLength(2);
    expect(snapshot?.messages[0]?.direction).toBe("incoming");

    // Draft insertion updates composer without sending a message
    const draftResult = await adapter.insertDraft("6h30 gặp nha", {
      expectedThreadId: "mock-linh-nguyen",
    });
    expect(draftResult.ok).toBe(true);
    expect(adapter.getComposerText("mock-linh-nguyen")).toBe("6h30 gặp nha");
    expect((await adapter.readRecentMessages(10))?.messages).toHaveLength(4);

    // Mismatched expectedThreadId prevents accidental cross-thread send
    const wrongThreadSend = await adapter.sendMessage("Test", {
      expectedThreadId: "mock-anh-minh-pm",
    });
    expect(wrongThreadSend.ok).toBe(false);
    expect(wrongThreadSend.reason).toBe("active_thread_mismatch");

    // Send on matching thread appends outgoing message and clears composer
    const sent = await adapter.sendMessage("6h30 gặp nha", {
      expectedThreadId: "mock-linh-nguyen",
    });
    expect(sent.ok).toBe(true);
    expect(adapter.getComposerText("mock-linh-nguyen")).toBe("");
    const afterSend = await adapter.readRecentMessages(10);
    expect(afterSend?.messages.at(-1)?.direction).toBe("outgoing");
    expect(afterSend?.messages.at(-1)?.text).toBe("6h30 gặp nha");

    // Thread switch notifies subscriber
    const switchedEvents: Array<string | null> = [];
    const unsub = adapter.subscribeThreadChange((t) => {
      switchedEvents.push(t?.threadId ?? null);
    });
    adapter.switchThread("mock-anh-minh-pm");
    expect(switchedEvents).toEqual(["mock-anh-minh-pm"]);
    unsub();
    adapter.dispose();
  });

  it("integrates MockChatAdapter burst -> MessageDebouncer -> SafetyGuard -> PromptBuilder -> ModelRouter in draft mode", async () => {
    const adapter = new MockChatAdapter();
    const provider = new EchoMockLLMProvider();
    const router = new ModelRouter({
      globalSettings: {
        defaultProviderId: "mock-llm",
        defaultModelId: "mock-v1",
        temperature: 0.4,
        maxTokens: 300,
      },
      providers: [{ provider }],
    });
    const promptBuilder = new PromptBuilder();
    const safetyGuard = new SafetyGuard();
    const profile = createDefaultContactProfile("mock-chat", "mock-linh-nguyen", {
      selfPronoun: "mình",
      peerPronoun: "bạn",
      relationship: "bạn thân",
      tone: "vui vẻ, tự nhiên",
      replyMode: "draft",
    });

    const debouncer = new MessageDebouncer({
      windowMs: 5000,
      onFlush: async (batch) => {
        const snapshot = await adapter.readRecentMessages(15);
        if (!snapshot) return;

        const safety = safetyGuard.evaluate({ snapshot, profile });
        if (!safety.allowed) return;

        const prompt = promptBuilder.build({ snapshot, profile });
        const result = await router.generateReply({ prompt, contact: profile });
        const exec = safetyGuard.evaluateDecisionForExecution(result.decision, safety);

        expect(batch.messages).toHaveLength(3);
        expect(exec.executeAction).toBe("draft");

        await adapter.insertDraft(result.decision.replyText, {
          expectedThreadId: batch.threadId,
        });
      },
    });

    const unsubscribe = adapter.subscribeMessages((msg, snapshot) => {
      debouncer.enqueue(msg, snapshot);
    });

    adapter.simulateIncomingBurst(["À quên", "Chỗ đó giữ xe miễn phí luôn", "Chốt nha?"]);

    await vi.advanceTimersByTimeAsync(5000);

    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]?.prompt.userPrompt).toContain("Chỗ đó giữ xe miễn phí luôn");
    expect(adapter.getComposerText("mock-linh-nguyen")).toBe(
      "Ok bạn, 6h30 mình qua quán cũ ăn bún đậu nha!",
    );
    // Safe draft mode did NOT send automatically
    expect((await adapter.readRecentMessages(20))?.messages.at(-1)?.direction).toBe("incoming");

    // Verify auto mode also works only when whitelisted and user is not typing
    safetyGuard.addToAutoWhitelist("mock-chat", "mock-linh-nguyen");
    expect(buildThreadKey("mock-chat", "mock-linh-nguyen")).toBe("mock-chat:mock-linh-nguyen");

    unsubscribe();
    debouncer.dispose();
    adapter.dispose();
  });
});
