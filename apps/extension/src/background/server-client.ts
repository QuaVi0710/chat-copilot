import { ThreadSnapshot } from "@chat-copilot/core";
import { z } from "zod";
import {
  ContactRecordResponse,
  ContactRecordResponseSchema,
  ContactUpdatePayload,
  DEFAULT_SERVER_URL,
  GenerateProfileResponse,
  GenerateProfileResponseSchema,
  HealthResponse,
  HealthResponseSchema,
  ModelOverrideInput,
  ProvidersResponse,
  ProvidersResponseSchema,
  SuggestReplyResponse,
  SuggestReplyResponseSchema,
  UpdateLLMSettingsPayload,
} from "../shared/messages.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function assertLoopbackServerUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid server protocol: ${parsed.protocol}`);
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Refusing non-loopback server URL "${rawUrl}". Extension bridge only connects to 127.0.0.1/localhost.`,
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

export class ServerBridgeError extends Error {
  readonly statusCode: number | undefined;

  constructor(message: string, statusCode?: number, cause?: unknown) {
    super(message, { cause });
    this.name = "ServerBridgeError";
    this.statusCode = statusCode;
  }
}

export class ServerBridgeClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(
    baseUrl = DEFAULT_SERVER_URL,
    fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {
    this.baseUrl = assertLoopbackServerUrl(baseUrl);
    this.fetchFn = fetchFn;
  }

  getHealth(): Promise<HealthResponse> {
    return this.requestJson("/health", { method: "GET" }, HealthResponseSchema);
  }

  getProviders(discoverModels = false): Promise<ProvidersResponse> {
    const query = discoverModels ? "?discoverModels=true" : "";
    return this.requestJson(
      `/api/providers${query}`,
      { method: "GET" },
      ProvidersResponseSchema,
    );
  }

  updateLLMSettings(payload: UpdateLLMSettingsPayload): Promise<ProvidersResponse> {
    return this.requestJson(
      "/api/settings/llm",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      ProvidersResponseSchema,
    );
  }

  getContact(platform: string, threadId: string): Promise<ContactRecordResponse> {
    return this.requestJson(
      `/api/contacts/${encodeURIComponent(platform)}/${encodeURIComponent(threadId)}`,
      { method: "GET" },
      ContactRecordResponseSchema,
    );
  }

  updateContact(
    platform: string,
    threadId: string,
    payload: ContactUpdatePayload,
  ): Promise<ContactRecordResponse> {
    return this.requestJson(
      `/api/contacts/${encodeURIComponent(platform)}/${encodeURIComponent(threadId)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      ContactRecordResponseSchema,
    );
  }

  generateContactProfile(params: {
    description: string;
    threadTitle?: string;
    override?: ModelOverrideInput;
  }): Promise<GenerateProfileResponse> {
    return this.requestJson(
      "/api/contacts/generate-profile",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      },
      GenerateProfileResponseSchema,
    );
  }

  suggestReply(params: {
    snapshot: ThreadSnapshot;
    triggerSource: "auto_event" | "manual";
    override?: ModelOverrideInput;
  }): Promise<SuggestReplyResponse> {
    return this.requestJson(
      "/api/replies/suggest",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      },
      SuggestReplyResponseSchema,
    );
  }

  private async requestJson<T>(
    path: string,
    init: RequestInit,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    let response: Response;
    try {
      const fetchCall = this.fetchFn;
      response = await fetchCall(`${this.baseUrl}${path}`, init);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new ServerBridgeError(
        `Không kết nối được tới server cục bộ (${this.baseUrl}): ${detail}`,
        undefined,
        error,
      );
    }

    const rawText = await response.text();
    let parsedJson: unknown;
    try {
      parsedJson = rawText ? JSON.parse(rawText) : {};
    } catch (error) {
      throw new ServerBridgeError(
        `Server trả về JSON không hợp lệ (HTTP ${response.status})`,
        response.status,
        error,
      );
    }

    if (!response.ok) {
      const errObj = parsedJson as { error?: string };
      throw new ServerBridgeError(
        errObj?.error ?? `Server error HTTP ${response.status}`,
        response.status,
      );
    }

    return schema.parse(parsedJson);
  }
}
