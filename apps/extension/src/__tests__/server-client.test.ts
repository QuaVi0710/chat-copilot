import { describe, expect, it } from "vitest";
import {
  assertLoopbackServerUrl,
  ServerBridgeClient,
  ServerBridgeError,
} from "../background/server-client.js";
import { resolveAdapterForUrl } from "../content/adapter-registry.js";

describe("ServerBridgeClient & adapter registry", () => {
  it("enforces loopback URLs strictly on 127.0.0.1 / localhost", () => {
    expect(assertLoopbackServerUrl("http://127.0.0.1:3847/")).toBe(
      "http://127.0.0.1:3847",
    );
    expect(assertLoopbackServerUrl("http://localhost:3847")).toBe(
      "http://localhost:3847",
    );
    expect(() => assertLoopbackServerUrl("https://evil.example.com")).toThrow();
    expect(() => assertLoopbackServerUrl("http://192.168.1.50:3847")).toThrow();
  });

  it("communicates with local server endpoints and validates responses with Zod", async () => {
    const requests: Array<{ url: string; method?: string }> = [];
    async function strictReceiverFetch(
      this: unknown,
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation");
      }
      const url = typeof input === "string" ? input : input.toString();
      requests.push({ url, method: init?.method });

      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "chat-copilot-server",
            host: "127.0.0.1",
            uptimeMs: 120,
            timestamp: 1_760_000_000_000,
          }),
          { status: 200 },
        );
      }

      if (url.endsWith("/api/providers")) {
        return new Response(
          JSON.stringify({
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
                requireApiKey: true,
                hasApiKey: true,
                apiKeyMasked: "sk-p...1234",
                supportsJsonMode: true,
                enabled: true,
                updatedAt: 1_760_000_000_000,
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    };

    const client = new ServerBridgeClient("http://127.0.0.1:3847", strictReceiverFetch);
    const health = await client.getHealth();
    expect(health.ok).toBe(true);

    const providers = await client.getProviders();
    expect(providers.providers[0]?.hasApiKey).toBe(true);

    await expect(client.getContact("zalo-web", "missing")).rejects.toBeInstanceOf(
      ServerBridgeError,
    );
    expect(requests.map((r) => r.url)).toEqual([
      "http://127.0.0.1:3847/health",
      "http://127.0.0.1:3847/api/providers",
      "http://127.0.0.1:3847/api/contacts/zalo-web/missing",
    ]);
  });

  it("resolves Messenger Web and Zalo Web adapters by URL cleanly", () => {
    const messenger = resolveAdapterForUrl("https://www.messenger.com/t/123");
    const fbMessages = resolveAdapterForUrl("https://www.facebook.com/messages/t/456");
    const zalo = resolveAdapterForUrl("https://chat.zalo.me/");
    const unsupported = resolveAdapterForUrl("https://www.facebook.com/groups/123");

    expect(messenger?.platformId).toBe("messenger-web");
    expect(fbMessages?.platformId).toBe("messenger-web");
    expect(zalo?.platformId).toBe("zalo-web");
    expect(unsupported).toBeNull();

    messenger?.dispose?.();
    fbMessages?.dispose?.();
    zalo?.dispose?.();
  });
});
