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

export interface OpenAICompatibleProviderOptions {
  id?: string;
  displayName?: string;
  baseUrl: string;
  apiKey?: string;
  requireApiKey?: boolean;
  headers?: Record<string, string>;
  supportsJsonMode?: boolean;
  fallbackModels?: string[];
  fetchFn?: typeof fetch;
}

const OpenAIModelsResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
    }),
  ),
});

const ContentPartSchema = z.object({
  type: z.string().optional(),
  text: z.string().optional(),
});

const OpenAIChatCompletionResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.union([z.string(), z.array(ContentPartSchema), z.null()]),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative().optional(),
      completion_tokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

function extractMessageText(
  content: string | Array<{ type?: string; text?: string }> | null,
): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => part.text ?? "")
      .join("")
      .trim();
  }
  return "";
}

/**
 * Unified adapter for OpenAI, OpenRouter, Groq, Ollama, LM Studio, and other OpenAI-compatible APIs.
 */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string;
  readonly displayName: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly requireApiKey: boolean;
  private readonly headers: Record<string, string>;
  private readonly supportsJsonMode: boolean;
  private readonly fallbackModels: string[];
  private readonly fetchFn: typeof fetch | undefined;

  constructor(options: OpenAICompatibleProviderOptions) {
    this.id = options.id ?? "openai-compatible";
    this.displayName = options.displayName ?? "OpenAI-Compatible";
    this.baseUrl = trimTrailingSlash(options.baseUrl);
    this.apiKey = options.apiKey?.trim();
    this.requireApiKey = options.requireApiKey ?? false;
    this.headers = { ...(options.headers ?? {}) };
    this.supportsJsonMode = options.supportsJsonMode ?? true;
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
        schema: OpenAIModelsResponseSchema,
        fetchFn: this.fetchFn,
      });

      return payload.data.map((item) => ({
        id: item.id,
        name: item.id,
        providerId: this.id,
        supportsJsonMode: this.supportsJsonMode,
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
          supportsJsonMode: this.supportsJsonMode,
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
      messages: [
        { role: "system", content: request.prompt.systemPrompt },
        { role: "user", content: request.prompt.userPrompt },
      ],
    };

    if (request.temperature !== undefined) {
      body["temperature"] = request.temperature;
    }
    if (request.maxTokens !== undefined) {
      body["max_tokens"] = request.maxTokens;
    }
    if (this.supportsJsonMode) {
      body["response_format"] = { type: "json_object" };
    }

    const payload = await fetchJsonWithValidation({
      providerId: this.id,
      url: `${this.baseUrl}/chat/completions`,
      init: {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: request.signal,
      },
      schema: OpenAIChatCompletionResponseSchema,
      fetchFn: this.fetchFn,
    });

    const firstChoice = payload.choices[0];
    if (!firstChoice) {
      throw new LLMProviderError(
        this.id,
        `Provider "${this.id}" returned an empty choices array`,
      );
    }

    const rawText = extractMessageText(firstChoice.message.content);
    const decision = parseReplyDecision(rawText);

    return {
      rawText,
      decision,
      usage: payload.usage
        ? {
            inputTokens: payload.usage.prompt_tokens,
            outputTokens: payload.usage.completion_tokens,
          }
        : undefined,
      latencyMs: Math.max(0, Date.now() - startTime),
    };
  }

  private buildHeaders(includeContentType: boolean): Record<string, string> {
    const resolvedKey = assertApiKeyPresent(this.id, this.apiKey, this.requireApiKey);
    const headers: Record<string, string> = {
      ...this.headers,
    };
    if (includeContentType) {
      headers["Content-Type"] = "application/json";
    }
    if (resolvedKey) {
      headers["Authorization"] = `Bearer ${resolvedKey}`;
    }
    return headers;
  }
}
