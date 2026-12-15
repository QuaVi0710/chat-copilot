import {
  BuiltPrompt,
  createDefaultContactProfile,
  LLMGenerateRequest,
  LLMGenerateResponse,
  LLMModelInfo,
  LLMProvider,
} from "@chat-copilot/core";
import { describe, expect, it } from "vitest";
import { LLMProviderError, ModelRoutingError } from "../errors.js";
import { ModelRouter } from "../model-router.js";
import { AnthropicProvider } from "../providers/anthropic.js";
import { GeminiProvider } from "../providers/gemini.js";
import { OpenAICompatibleProvider } from "../providers/openai-compatible.js";

const SAMPLE_PROMPT: BuiltPrompt = {
  systemPrompt: "You are a helpful Vietnamese chat assistant.",
  userPrompt: "Reply politely.",
};

class StubProvider implements LLMProvider {
  readonly id: string;
  readonly displayName: string;
  readonly calls: LLMGenerateRequest[] = [];
  private readonly models: LLMModelInfo[];
  private readonly shouldFailList: boolean;

  constructor(
    id: string,
    models: string[],
    options: { shouldFailList?: boolean } = {},
  ) {
    this.id = id;
    this.displayName = id;
    this.models = models.map((m) => ({ id: m, name: m, providerId: id }));
    this.shouldFailList = options.shouldFailList ?? false;
  }

  async listModels(): Promise<LLMModelInfo[]> {
    if (this.shouldFailList) {
      throw new LLMProviderError(this.id, "Connection refused", { retryable: true });
    }
    return this.models;
  }

  async generateReply(request: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    this.calls.push(request);
    return {
      rawText: "{}",
      decision: {
        shouldReply: true,
        replyText: `Reply from ${this.id}:${request.model}`,
        confidence: 0.9,
        reason: "Stub response",
      },
    };
  }
}

describe("ModelRouter", () => {
  it("routes via global default, per-contact override, and explicit request override", async () => {
    const openai = new StubProvider("openai", ["gpt-4o-mini", "gpt-4o"]);
    const gemini = new StubProvider("gemini", ["gemini-2.5-flash", "gemini-2.5-pro"]);
    const ollama = new StubProvider("ollama", ["qwen2.5:14b"]);

    const router = new ModelRouter({
      globalSettings: {
        defaultProviderId: "openai",
        defaultModelId: "gpt-4o-mini",
        temperature: 0.3,
        maxTokens: 400,
      },
      providers: [
        { provider: openai, defaultModel: "gpt-4o-mini" },
        { provider: gemini, defaultModel: "gemini-2.5-flash" },
        { provider: ollama, defaultModel: "qwen2.5:14b" },
      ],
    });

    // 1. Global default
    const globalProfile = createDefaultContactProfile("zalo-web", "t-1");
    const globalResult = await router.generateReply({
      prompt: SAMPLE_PROMPT,
      contact: globalProfile,
    });
    expect(globalResult.providerId).toBe("openai");
    expect(globalResult.modelId).toBe("gpt-4o-mini");
    expect(globalResult.routeSource).toBe("global");

    // 2. Contact overrides model only -> keeps global provider
    const modelOnlyProfile = createDefaultContactProfile("zalo-web", "t-2", {
      preferredModel: "gpt-4o",
    });
    const modelOnlyResult = await router.generateReply({
      prompt: SAMPLE_PROMPT,
      contact: modelOnlyProfile,
    });
    expect(modelOnlyResult.providerId).toBe("openai");
    expect(modelOnlyResult.modelId).toBe("gpt-4o");
    expect(modelOnlyResult.routeSource).toBe("contact");

    // 3. Contact overrides provider only -> uses that provider's defaultModel
    const providerOnlyProfile = createDefaultContactProfile("zalo-web", "t-3", {
      preferredProvider: "gemini",
    });
    const providerOnlyResult = await router.generateReply({
      prompt: SAMPLE_PROMPT,
      contact: providerOnlyProfile,
    });
    expect(providerOnlyResult.providerId).toBe("gemini");
    expect(providerOnlyResult.modelId).toBe("gemini-2.5-flash");
    expect(providerOnlyResult.routeSource).toBe("contact");

    // 4. Contact sets both provider and model, overridden by explicit request override
    const bothProfile = createDefaultContactProfile("zalo-web", "t-4", {
      preferredProvider: "gemini",
      preferredModel: "gemini-2.5-pro",
    });
    const overrideResult = await router.generateReply({
      prompt: SAMPLE_PROMPT,
      contact: bothProfile,
      override: { providerId: "ollama", modelId: "qwen2.5:14b" },
    });
    expect(overrideResult.providerId).toBe("ollama");
    expect(overrideResult.modelId).toBe("qwen2.5:14b");
    expect(overrideResult.routeSource).toBe("override");
    expect(ollama.calls[0]?.temperature).toBe(0.3);
    expect(ollama.calls[0]?.maxTokens).toBe(400);
  });

  it("throws ModelRoutingError for missing or disabled providers and aggregates listAllModels safely", async () => {
    const openai = new StubProvider("openai", ["gpt-4o-mini"]);
    const offlineOllama = new StubProvider("ollama", ["llama3"], { shouldFailList: true });
    const disabledAnthropic = new StubProvider("anthropic", ["claude-sonnet-4-20250514"]);

    const router = new ModelRouter({
      globalSettings: {
        defaultProviderId: "openai",
        defaultModelId: "gpt-4o-mini",
        temperature: 0.4,
        maxTokens: 512,
      },
      providers: [
        { provider: openai },
        { provider: offlineOllama },
        { provider: disabledAnthropic, enabled: false },
      ],
    });

    expect(() =>
      router.resolveRoute(
        createDefaultContactProfile("messenger-web", "t1", {
          preferredProvider: "missing-provider",
        }),
      ),
    ).toThrow(ModelRoutingError);

    expect(() =>
      router.resolveRoute(
        createDefaultContactProfile("messenger-web", "t1", {
          preferredProvider: "anthropic",
          preferredModel: "claude-sonnet-4-20250514",
        }),
      ),
    ).toThrow(ModelRoutingError);

    const allModels = await router.listAllModels();
    expect(allModels).toHaveLength(2);
    expect(allModels[0]?.models.map((m) => m.id)).toEqual(["gpt-4o-mini"]);
    expect(allModels[1]?.models).toEqual([]);
    expect(allModels[1]?.error).toContain("Connection refused");
  });
});

describe("Provider HTTP adapters", () => {
  it("OpenAICompatibleProvider sends Bearer token, json_object format, and validates ReplyDecision", async () => {
    const capturedRequests: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      capturedRequests.push({ url, init: init ?? {} });

      if (url.endsWith("/models")) {
        return new Response(JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  shouldReply: true,
                  replyText: "Ok bạn ơi 7h nhé!",
                  confidence: 0.88,
                  reason: "Xác nhận giờ hẹn",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 35 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const provider = new OpenAICompatibleProvider({
      id: "openrouter",
      displayName: "OpenRouter",
      baseUrl: "https://openrouter.ai/api/v1/",
      apiKey: "sk-or-test-123",
      requireApiKey: true,
      headers: { "X-Title": "chat-copilot" },
      fetchFn: fakeFetch,
    });

    const models = await provider.listModels();
    expect(models.map((m) => m.id)).toEqual(["gpt-4o-mini"]);

    const reply = await provider.generateReply({
      model: "openai/gpt-4o-mini",
      prompt: SAMPLE_PROMPT,
      temperature: 0.2,
      maxTokens: 300,
    });

    expect(reply.decision.replyText).toBe("Ok bạn ơi 7h nhé!");
    expect(reply.usage).toEqual({ inputTokens: 120, outputTokens: 35 });

    const chatReq = capturedRequests[1]!;
    expect(chatReq.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const headers = chatReq.init.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer sk-or-test-123");
    expect(headers["X-Title"]).toBe("chat-copilot");
    const parsedBody = JSON.parse(String(chatReq.init.body)) as Record<string, unknown>;
    expect(parsedBody["response_format"]).toEqual({ type: "json_object" });
  });

  it("GeminiProvider uses x-goog-api-key header (never query string) and normalizes model IDs", async () => {
    const capturedRequests: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      capturedRequests.push({ url, init: init ?? {} });

      if (url.endsWith("/models")) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-2.5-flash",
                displayName: "Gemini 2.5 Flash",
                inputTokenLimit: 1000000,
                supportedGenerationMethods: ["generateContent"],
              },
              {
                name: "models/text-embedding-004",
                supportedGenerationMethods: ["embedContent"],
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      shouldReply: true,
                      replyText: "Dạ em nhận được rồi ạ",
                      confidence: 0.94,
                      reason: "Phản hồi xác nhận lịch sự",
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 25 },
        }),
        { status: 200 },
      );
    };

    const provider = new GeminiProvider({
      apiKey: "AIza-test-secret",
      fetchFn: fakeFetch,
    });

    const models = await provider.listModels();
    expect(models).toHaveLength(1);
    expect(models[0]?.id).toBe("gemini-2.5-flash");

    const reply = await provider.generateReply({
      model: "gemini-2.5-flash",
      prompt: SAMPLE_PROMPT,
    });
    expect(reply.decision.replyText).toBe("Dạ em nhận được rồi ạ");

    const generateReq = capturedRequests[1]!;
    expect(generateReq.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(generateReq.url).not.toContain("AIza-test-secret");
    const headers = generateReq.init.headers as Record<string, string>;
    expect(headers["x-goog-api-key"]).toBe("AIza-test-secret");
  });

  it("AnthropicProvider sends x-api-key + anthropic-version and handles HTTP rate-limit errors", async () => {
    let callCount = 0;
    const fakeFetch: typeof fetch = async (input, init) => {
      callCount++;
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers["x-api-key"]).toBe("sk-ant-test");
      expect(headers["anthropic-version"]).toBe("2023-06-01");

      if (callCount === 1) {
        expect(url).toBe("https://api.anthropic.com/v1/messages");
        return new Response(
          JSON.stringify({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  shouldReply: false,
                  replyText: "",
                  confidence: 0.91,
                  reason: "Người kia chỉ thả icon",
                }),
              },
            ],
            usage: { input_tokens: 80, output_tokens: 20 },
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({ error: { message: "Rate limited" } }), {
        status: 429,
      });
    };

    const provider = new AnthropicProvider({
      apiKey: "sk-ant-test",
      fetchFn: fakeFetch,
    });

    const okResp = await provider.generateReply({
      model: "claude-sonnet-4-20250514",
      prompt: SAMPLE_PROMPT,
    });
    expect(okResp.decision.shouldReply).toBe(false);
    expect(okResp.usage).toEqual({ inputTokens: 80, outputTokens: 20 });

    await expect(
      provider.generateReply({
        model: "claude-sonnet-4-20250514",
        prompt: SAMPLE_PROMPT,
      }),
    ).rejects.toMatchObject({
      name: "LLMProviderError",
      statusCode: 429,
      retryable: true,
    });
  });
});
