import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockChatAdapter } from "@chat-copilot/adapter-mock-chat";
import { ReplyDecision } from "@chat-copilot/core";
import { afterEach, describe, expect, it } from "vitest";
import { assertLoopbackHost, createServerApp } from "../app.js";
import { resolveDefaultDbPath } from "../db/database.js";

interface CapturedFetchCall {
  url: string;
  headers: Record<string, string>;
  body?: unknown;
}

function createStubFetch(
  responder: (call: CapturedFetchCall) => { status?: number; json: unknown },
): { fetchFn: typeof fetch; calls: CapturedFetchCall[] } {
  const calls: CapturedFetchCall[] = [];

  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;

    const call: CapturedFetchCall = { url, headers, body };
    calls.push(call);

    const res = responder(call);
    return new Response(JSON.stringify(res.json), {
      status: res.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  return { fetchFn, calls };
}

describe("apps/server REST API & SQLite integration", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const cleanup = cleanups.pop();
      if (cleanup) {
        await cleanup();
      }
    }
  });

  it("enforces loopback binding, serves /health, and never leaks plaintext API keys", async () => {
    expect(() => assertLoopbackHost("0.0.0.0")).toThrow();
    expect(() => assertLoopbackHost("192.168.1.10")).toThrow();
    expect(assertLoopbackHost("127.0.0.1")).toBe("127.0.0.1");

    const { fetchFn } = createStubFetch((call) => {
      if (call.url.endsWith("/models")) {
        return { json: { data: [{ id: "gpt-4o-mini" }, { id: "gpt-4o" }] } };
      }
      return { json: {} };
    });

    const { app } = createServerApp({ dbPath: ":memory:", fetchFn });
    cleanups.push(() => app.close());

    const healthRes = await app.inject({ method: "GET", url: "/health" });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json()).toMatchObject({
      ok: true,
      service: "chat-copilot-server",
      host: "127.0.0.1",
    });

    const openaiSecret = "sk-proj-supersecret-value-9876";
    const putRes = await app.inject({
      method: "PUT",
      url: "/api/settings/llm",
      payload: {
        globalSettings: {
          defaultProviderId: "openai",
          defaultModelId: "gpt-4o-mini",
          temperature: 0.35,
          maxTokens: 450,
        },
        providers: [
          {
            id: "openai",
            type: "openai-compatible",
            displayName: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            apiKey: openaiSecret,
            requireApiKey: true,
            defaultModel: "gpt-4o-mini",
          },
        ],
      },
    });

    expect(putRes.statusCode).toBe(200);
    expect(putRes.body).not.toContain(openaiSecret);

    const putBody = putRes.json() as {
      globalSettings: { defaultModelId: string };
      providers: Array<{ id: string; hasApiKey: boolean; apiKeyMasked?: string }>;
    };
    const openaiView = putBody.providers.find((p) => p.id === "openai");
    expect(openaiView?.hasApiKey).toBe(true);
    expect(openaiView?.apiKeyMasked).toBe("sk-p...9876");

    // Updating provider config without sending apiKey preserves existing secret
    const updateWithoutKeyRes = await app.inject({
      method: "PUT",
      url: "/api/settings/llm",
      payload: {
        providers: [
          {
            id: "openai",
            type: "openai-compatible",
            displayName: "OpenAI Custom",
            baseUrl: "https://api.openai.com/v1",
            defaultModel: "gpt-4o",
          },
        ],
      },
    });
    expect(updateWithoutKeyRes.statusCode).toBe(200);
    expect(updateWithoutKeyRes.body).not.toContain(openaiSecret);

    const getProvidersRes = await app.inject({
      method: "GET",
      url: "/api/providers?discoverModels=true",
    });
    expect(getProvidersRes.statusCode).toBe(200);
    expect(getProvidersRes.body).not.toContain(openaiSecret);
    const providersPayload = getProvidersRes.json() as {
      providers: Array<{ id: string; hasApiKey: boolean; apiKeyMasked?: string }>;
      discoveredModels?: Array<{ providerId: string; models: Array<{ id: string }> }>;
    };
    expect(providersPayload.providers.find((p) => p.id === "openai")?.hasApiKey).toBe(true);
    expect(
      providersPayload.discoveredModels
        ?.find((m) => m.providerId === "openai")
        ?.models.map((m) => m.id),
    ).toEqual(["gpt-4o-mini", "gpt-4o"]);

    // Reject unknown defaultProviderId cleanly with 400
    const badSettingsRes = await app.inject({
      method: "PUT",
      url: "/api/settings/llm",
      payload: {
        globalSettings: {
          defaultProviderId: "non-existent",
          defaultModelId: "x",
        },
      },
    });
    expect(badSettingsRes.statusCode).toBe(400);
  });

  it("integrates MockChatAdapter threads with contact profiles, model routing, safety guards, and reply logs", async () => {
    const { fetchFn, calls } = createStubFetch((call) => {
      if (call.url.includes("generativelanguage.googleapis.com")) {
        const decision: ReplyDecision = {
          shouldReply: true,
          replyText: "Dạ vâng anh, em test xong trước 4h30 rồi báo anh merge ạ.",
          confidence: 0.94,
          reason: "Xác nhận tiến độ với PM bằng cặp xưng hô em/anh",
        };
        return {
          json: {
            candidates: [{ content: { parts: [{ text: JSON.stringify(decision) }] } }],
            usageMetadata: { promptTokenCount: 140, candidatesTokenCount: 28 },
          },
        };
      }

      const decision: ReplyDecision = {
        shouldReply: true,
        replyText: "Ok bạn ơi, 6h30 mình qua quán bún đậu cũ nha!",
        confidence: 0.89,
        reason: "Trả lời rủ ăn tối với Linh bằng cặp xưng hô mình/bạn",
      };
      return {
        json: {
          choices: [{ message: { content: JSON.stringify(decision) } }],
          usage: { prompt_tokens: 110, completion_tokens: 24 },
        },
      };
    });

    const { app } = createServerApp({
      dbPath: ":memory:",
      fetchFn,
      safetyGuardConfig: {
        minCooldownMs: 0,
        maxRepliesPerWindow: 2,
        windowMs: 60_000,
        minAutoConfidence: 0.8,
      },
    });
    cleanups.push(() => app.close());

    // Configure OpenAI (global default) and Gemini (for Anh Minh thread)
    await app.inject({
      method: "PUT",
      url: "/api/settings/llm",
      payload: {
        globalSettings: {
          defaultProviderId: "openai",
          defaultModelId: "gpt-4o-mini",
          temperature: 0.4,
          maxTokens: 512,
        },
        providers: [
          {
            id: "openai",
            type: "openai-compatible",
            displayName: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-openai-mock-secret",
            requireApiKey: true,
          },
          {
            id: "gemini",
            type: "gemini",
            displayName: "Google Gemini",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "AIza-gemini-mock-secret",
            requireApiKey: true,
          },
        ],
      },
    });

    const mockAdapter = new MockChatAdapter();

    // 1. Thread Linh uses default contact profile (draft mode, mình/bạn, global OpenAI)
    const defaultContactRes = await app.inject({
      method: "GET",
      url: "/api/contacts/mock-chat/mock-linh-nguyen",
    });
    expect(defaultContactRes.statusCode).toBe(200);
    expect(defaultContactRes.json()).toMatchObject({
      exists: false,
      autoWhitelisted: false,
      contact: {
        selfPronoun: "mình",
        peerPronoun: "bạn",
        replyMode: "draft",
      },
    });

    const linhSnapshot = await mockAdapter.readRecentMessages(15);
    expect(linhSnapshot).not.toBeNull();

    const linhSuggestRes = await app.inject({
      method: "POST",
      url: "/api/replies/suggest",
      payload: { snapshot: linhSnapshot },
    });
    expect(linhSuggestRes.statusCode).toBe(200);
    expect(linhSuggestRes.json()).toMatchObject({
      decision: {
        shouldReply: true,
        replyText: "Ok bạn ơi, 6h30 mình qua quán bún đậu cũ nha!",
      },
      safety: {
        allowed: true,
        effectiveAction: "draft",
        canAutoSend: false,
      },
      execution: { executeAction: "draft" },
      route: {
        providerId: "openai",
        modelId: "gpt-4o-mini",
        routeSource: "global",
      },
    });

    // 2. Configure Anh Minh PM with em/anh, Gemini override, and auto mode WITHOUT whitelist first
    await app.inject({
      method: "PUT",
      url: "/api/contacts/mock-chat/mock-anh-minh-pm",
      payload: {
        displayName: "Anh Minh PM",
        selfPronoun: "em",
        peerPronoun: "anh",
        relationship: "sếp trực tiếp",
        tone: "lịch sự, ngắn gọn, có dạ/vâng",
        replyMode: "auto",
        autoWhitelisted: false,
        preferredProvider: "gemini",
        preferredModel: "gemini-2.5-flash",
      },
    });

    mockAdapter.switchThread("mock-anh-minh-pm");
    const minhSnapshot = await mockAdapter.readRecentMessages(15);
    expect(minhSnapshot).not.toBeNull();

    const minhNonWhitelistRes = await app.inject({
      method: "POST",
      url: "/api/replies/suggest",
      payload: { snapshot: minhSnapshot },
    });
    expect(minhNonWhitelistRes.statusCode).toBe(200);
    expect(minhNonWhitelistRes.json()).toMatchObject({
      safety: { effectiveAction: "draft", canAutoSend: false },
      execution: { executeAction: "draft" },
      route: {
        providerId: "gemini",
        modelId: "gemini-2.5-flash",
        routeSource: "contact",
      },
    });

    // Verify Gemini call received x-goog-api-key header and em/anh system prompt
    const geminiCall = calls.at(-1)!;
    expect(geminiCall.headers["x-goog-api-key"]).toBe("AIza-gemini-mock-secret");
    const geminiPayload = geminiCall.body as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    expect(geminiPayload.systemInstruction.parts[0]?.text).toContain('"em"');
    expect(geminiPayload.systemInstruction.parts[0]?.text).toContain('"anh"');
    expect(geminiPayload.contents[0]?.parts[0]?.text).toContain("PR sửa lỗi webhook");

    // 3. Add Anh Minh PM to whitelist -> auto mode approved
    await app.inject({
      method: "PUT",
      url: "/api/contacts/mock-chat/mock-anh-minh-pm",
      payload: { autoWhitelisted: true },
    });
    const minhAutoRes = await app.inject({
      method: "POST",
      url: "/api/replies/suggest",
      payload: { snapshot: minhSnapshot },
    });
    expect(minhAutoRes.statusCode).toBe(200);
    expect(minhAutoRes.json()).toMatchObject({
      safety: { effectiveAction: "auto", canAutoSend: true },
      execution: { executeAction: "auto" },
    });

    // 4. 3rd call on Anh Minh PM triggers rate limit without calling LLM
    const callCountBeforeBlock = calls.length;
    const minhRateLimitedRes = await app.inject({
      method: "POST",
      url: "/api/replies/suggest",
      payload: { snapshot: minhSnapshot },
    });
    expect(minhRateLimitedRes.statusCode).toBe(200);
    expect(minhRateLimitedRes.json()).toMatchObject({
      decision: { shouldReply: false },
      safety: { allowed: false, blockedReason: "rate_limited" },
      execution: { executeAction: "block" },
    });
    expect(calls).toHaveLength(callCountBeforeBlock);

    // 5. User typing pauses suggestion without calling LLM
    mockAdapter.switchThread("mock-linh-nguyen");
    mockAdapter.simulateUserTyping(true, "Đợi chút...");
    const typingSnapshot = await mockAdapter.readRecentMessages(15);
    const typingRes = await app.inject({
      method: "POST",
      url: "/api/replies/suggest",
      payload: { snapshot: typingSnapshot },
    });
    expect(typingRes.statusCode).toBe(200);
    expect(typingRes.json()).toMatchObject({
      decision: { shouldReply: false },
      safety: { allowed: false, effectiveAction: "pause", blockedReason: "user_typing" },
    });
    expect(calls).toHaveLength(callCountBeforeBlock);

    // 6. Verify logs stored in SQLite
    const logsRes = await app.inject({
      method: "GET",
      url: "/api/logs?platform=mock-chat&limit=10",
    });
    expect(logsRes.statusCode).toBe(200);
    const logsPayload = logsRes.json() as {
      logs: Array<{ threadId: string; executeAction: string }>;
    };
    expect(logsPayload.logs.length).toBeGreaterThanOrEqual(5);

    mockAdapter.dispose();
  });

  it("persists settings, contacts, and whitelist across server restarts using file-backed SQLite and maps upstream errors to 502", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "chat-copilot-db-"));
    cleanups.push(async () => {
      rmSync(tempDir, { recursive: true, force: true });
    });
    const dbPath = join(tempDir, "copilot.sqlite");

    // Instance 1: persist settings & contact
    const first = createServerApp({ dbPath });
    await first.app.inject({
      method: "PUT",
      url: "/api/settings/llm",
      payload: {
        globalSettings: {
          defaultProviderId: "openai",
          defaultModelId: "gpt-4o",
        },
        providers: [
          {
            id: "openai",
            type: "openai-compatible",
            displayName: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-persisted-key-4321",
          },
        ],
      },
    });
    await first.app.inject({
      method: "PUT",
      url: "/api/contacts/zalo-web/zalo-thread-99",
      payload: {
        selfPronoun: "anh",
        peerPronoun: "em",
        replyMode: "auto",
        autoWhitelisted: true,
        preferredModel: "gpt-4o-mini",
      },
    });
    await first.app.close();

    // Instance 2: reopen same SQLite file and simulate upstream 429 error
    const { fetchFn } = createStubFetch(() => ({
      status: 429,
      json: { error: { message: "Rate limit exceeded on upstream" } },
    }));
    const second = createServerApp({ dbPath, fetchFn });
    cleanups.push(() => second.app.close());

    const providersRes = await second.app.inject({
      method: "GET",
      url: "/api/providers",
    });
    expect(providersRes.statusCode).toBe(200);
    expect(providersRes.body).not.toContain("sk-persisted-key-4321");
    expect(providersRes.json()).toMatchObject({
      globalSettings: { defaultModelId: "gpt-4o" },
    });

    const contactRes = await second.app.inject({
      method: "GET",
      url: "/api/contacts/zalo-web/zalo-thread-99",
    });
    expect(contactRes.statusCode).toBe(200);
    expect(contactRes.json()).toMatchObject({
      exists: true,
      autoWhitelisted: true,
      contact: {
        selfPronoun: "anh",
        peerPronoun: "em",
        replyMode: "auto",
        preferredModel: "gpt-4o-mini",
      },
    });

    const suggestErrRes = await second.app.inject({
      method: "POST",
      url: "/api/replies/suggest",
      payload: {
        snapshot: {
          platform: "zalo-web",
          threadId: "zalo-thread-99",
          threadTitle: "Thảo",
          isGroup: false,
          participants: ["Thảo", "Anh"],
          messages: [
            {
              id: "z-1",
              platform: "zalo-web",
              threadId: "zalo-thread-99",
              direction: "incoming",
              senderName: "Thảo",
              text: "Anh ơi mai họp mấy giờ ạ?",
              timestamp: 1_760_000_000_000,
            },
          ],
          isUserTyping: false,
          capturedAt: 1_760_000_001_000,
        },
      },
    });

    expect(suggestErrRes.statusCode).toBe(502);
    expect(suggestErrRes.body).not.toContain("sk-persisted-key-4321");
    expect(suggestErrRes.json()).toMatchObject({
      code: "LLM_PROVIDER_ERROR",
      providerId: "openai",
      upstreamStatus: 429,
      retryable: true,
    });
  });

  it("resolves user AppData database path cleanly across platforms", () => {
    expect(
      resolveDefaultDbPath({ CHAT_COPILOT_DB_PATH: "D:\\custom\\db.sqlite" }, "win32", "C:\\Users\\A"),
    ).toBe("D:\\custom\\db.sqlite");

    expect(
      resolveDefaultDbPath({ LOCALAPPDATA: "C:\\Users\\A\\AppData\\Local" }, "win32", "C:\\Users\\A"),
    ).toBe(join("C:\\Users\\A\\AppData\\Local", "ChatCopilot", "chat-copilot.sqlite"));

    expect(
      resolveDefaultDbPath({}, "linux", "/home/alice"),
    ).toBe(join("/home/alice", ".local", "share", "chat-copilot", "chat-copilot.sqlite"));
  });

  it("generates a validated ContactProfile from natural-language description via POST /api/contacts/generate-profile", async () => {
    const { fetchFn } = createStubFetch(() => ({
      json: {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    shouldReply: true,
                    replyText: JSON.stringify({
                      selfPronoun: "anh",
                      peerPronoun: "bé",
                      relationship: "người yêu",
                      tone: "ấm áp, vui vẻ, ngắn gọn",
                      customNotes: "Nhắn tự nhiên 1-2 câu, tránh văn mẫu.",
                    }),
                    confidence: 0.95,
                    reason: "Tạo cấu hình theo mô tả người dùng",
                  }),
                },
              ],
            },
          },
        ],
      },
    }));

    const { app } = createServerApp({ dbPath: ":memory:", fetchFn });
    cleanups.push(() => app.close());

    await app.inject({
      method: "PUT",
      url: "/api/settings/llm",
      payload: {
        globalSettings: {
          defaultProviderId: "gemini",
          defaultModelId: "gemini-3.8-flash",
        },
        providers: [
          {
            id: "gemini",
            type: "gemini",
            displayName: "Google Gemini",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "AQ.test-key-1234",
            requireApiKey: true,
          },
        ],
      },
    });

    const genRes = await app.inject({
      method: "POST",
      url: "/api/contacts/generate-profile",
      payload: {
        description: "Người yêu mới quen, xưng anh gọi bé, nhắn ấm áp vui vẻ",
        threadTitle: "Linh",
      },
    });

    expect(genRes.statusCode).toBe(200);
    expect(genRes.json()).toMatchObject({
      profile: {
        selfPronoun: "anh",
        peerPronoun: "bé",
        relationship: "người yêu",
        tone: "ấm áp, vui vẻ, ngắn gọn",
      },
      route: {
        providerId: "gemini",
        modelId: "gemini-3.8-flash",
      },
    });
  });
});
