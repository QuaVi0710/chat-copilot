import {
  LLMGenerateRequest,
  LLMGenerateResponse,
  LLMModelInfo,
  LLMProvider,
  parseReplyDecision,
} from "@chat-copilot/core";
import { z } from "zod";
import { LLMProviderError } from "../errors.js";
import {
  assertApiKeyPresent,
  fetchJsonWithValidation,
  trimTrailingSlash,
} from "./http-utils.js";

export interface AnthropicProviderOptions {
  id?: string;
  displayName?: string;
  baseUrl?: string;
  apiKey?: string;
  requireApiKey?: boolean;
  anthropicVersion?: string;
  headers?: Record<string, string>;
  fallbackModels?: string[];
  fetchFn?: typeof fetch;
}

const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";
const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_ANTHROPIC_MAX_TOKENS = 512;

const AnthropicModelsResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      display_name: z.string().optional(),
    }),
  ),
});

const AnthropicMessageResponseSchema = z.object({
  content: z.array(
    z.object({
      type: z.string(),
      text: z.string().optional(),
    }),
  ),
  usage: z
    .object({
      input_tokens: z.number().int().nonnegative().optional(),
      output_tokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

/**
 * Native Anthropic Messages API adapter.
 */
export class AnthropicProvider implements LLMProvider {
  readonly id: string;
  readonly displayName: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly requireApiKey: boolean;
  private readonly anthropicVersion: string;
  private readonly headers: Record<string, string>;
  private readonly fallbackModels: string[];
  private readonly fetchFn: typeof fetch | undefined;

  constructor(options: AnthropicProviderOptions) {
    this.id = options.id ?? "anthropic";
    this.displayName = options.displayName ?? "Anthropic Claude";
    this.baseUrl = trimTrailingSlash(options.baseUrl ?? DEFAULT_ANTHROPIC_BASE_URL);
    this.apiKey = options.apiKey?.trim();
    this.requireApiKey = options.requireApiKey ?? true;
    this.anthropicVersion = options.anthropicVersion ?? DEFAULT_ANTHROPIC_VERSION;
    this.headers = { ...(options.headers ?? {}) };
    this.fallbackModels = options.fallbackModels ?? [];
    this.fetchFn = options.fetchFn;
  }

  async listModels(signal?: AbortSignal): Promise<LLMModelInfo[]> {
    const headers = this.buildHeaders(false);

    try {
      const payload = await fetchJsonWithValidation({
        providerId: this.id,
        url: `${this.baseUrl}/models`,
        init: {
          method: "GET",
          headers,
          signal,
        },
        schema: AnthropicModelsResponseSchema,
        fetchFn: this.fetchFn,
      });

      return payload.data.map((m) => ({
        id: m.id,
        name: m.display_name ?? m.id,
        providerId: this.id,
        supportsJsonMode: false,
      }));
    } catch (error) {
      if (
        error instanceof LLMProviderError &&
        error.statusCode === 404 &&
        this.fallbackModels.length > 0
      ) {
        return this.fallbackModels.map((modelId) => ({
          id: modelId,
          name: modelId,
          providerId: this.id,
          supportsJsonMode: false,
        }));
      }
      throw error;
    }
  }

  async generateReply(request: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    const startTime = Date.now();
    const headers = this.buildHeaders(true);

    const body: Record<string, unknown> = {
      model: request.model,
      system: request.prompt.systemPrompt,
      messages: [
        {
          role: "user",
          content: request.prompt.userPrompt,
        },
      ],
      max_tokens: request.maxTokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS,
    };

    if (request.temperature !== undefined) {
      body["temperature"] = request.temperature;
    }

    const payload = await fetchJsonWithValidation({
      providerId: this.id,
      url: `${this.baseUrl}/messages`,
      init: {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: request.signal,
      },
      schema: AnthropicMessageResponseSchema,
      fetchFn: this.fetchFn,
    });

    const rawText = payload.content
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("")
      .trim();

    const decision = parseReplyDecision(rawText);

    return {
      rawText,
      decision,
      usage: payload.usage
        ? {
            inputTokens: payload.usage.input_tokens,
            outputTokens: payload.usage.output_tokens,
          }
        : undefined,
      latencyMs: Math.max(0, Date.now() - startTime),
    };
  }

  private buildHeaders(includeContentType: boolean): Record<string, string> {
    const resolvedKey = assertApiKeyPresent(this.id, this.apiKey, this.requireApiKey);
    const headers: Record<string, string> = {
      "anthropic-version": this.anthropicVersion,
      ...this.headers,
    };
    if (includeContentType) {
      headers["Content-Type"] = "application/json";
    }
    if (resolvedKey) {
      headers["x-api-key"] = resolvedKey;
    }
    return headers;
  }
}
