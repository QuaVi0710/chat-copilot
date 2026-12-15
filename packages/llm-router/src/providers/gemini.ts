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

export interface GeminiProviderOptions {
  id?: string;
  displayName?: string;
  baseUrl?: string;
  apiKey?: string;
  requireApiKey?: boolean;
  headers?: Record<string, string>;
  fetchFn?: typeof fetch;
}

const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

const GeminiModelsResponseSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1),
        displayName: z.string().optional(),
        inputTokenLimit: z.number().int().positive().optional(),
        supportedGenerationMethods: z.array(z.string()).optional(),
      }),
    )
    .default([]),
});

const GeminiGenerateResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(
            z.object({
              text: z.string().optional(),
            }),
          ),
        }),
      }),
    )
    .min(1),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().int().nonnegative().optional(),
      candidatesTokenCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

function normalizeGeminiModelId(name: string): string {
  return name.startsWith("models/") ? name.slice("models/".length) : name;
}

/**
 * Native Google Gemini REST API adapter using x-goog-api-key header and JSON mime output.
 */
export class GeminiProvider implements LLMProvider {
  readonly id: string;
  readonly displayName: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly requireApiKey: boolean;
  private readonly headers: Record<string, string>;
  private readonly fetchFn: typeof fetch | undefined;

  constructor(options: GeminiProviderOptions) {
    this.id = options.id ?? "gemini";
    this.displayName = options.displayName ?? "Google Gemini";
    this.baseUrl = trimTrailingSlash(options.baseUrl ?? DEFAULT_GEMINI_BASE_URL);
    this.apiKey = options.apiKey?.trim();
    this.requireApiKey = options.requireApiKey ?? true;
    this.headers = { ...(options.headers ?? {}) };
    this.fetchFn = options.fetchFn;
  }

  async listModels(signal?: AbortSignal): Promise<LLMModelInfo[]> {
    const headers = this.buildHeaders(false);

    const payload = await fetchJsonWithValidation({
      providerId: this.id,
      url: `${this.baseUrl}/models`,
      init: {
        method: "GET",
        headers,
        signal,
      },
      schema: GeminiModelsResponseSchema,
      fetchFn: this.fetchFn,
    });

    return payload.models
      .filter(
        (m) =>
          !m.supportedGenerationMethods ||
          m.supportedGenerationMethods.includes("generateContent"),
      )
      .map((m) => {
        const cleanId = normalizeGeminiModelId(m.name);
        return {
          id: cleanId,
          name: m.displayName ?? cleanId,
          providerId: this.id,
          contextWindow: m.inputTokenLimit,
          supportsJsonMode: true,
        };
      });
  }

  async generateReply(request: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    const startTime = Date.now();
    const headers = this.buildHeaders(true);
    const cleanModel = normalizeGeminiModelId(request.model);

    const generationConfig: Record<string, unknown> = {
      responseMimeType: "application/json",
    };
    if (request.temperature !== undefined) {
      generationConfig["temperature"] = request.temperature;
    }
    if (request.maxTokens !== undefined) {
      generationConfig["maxOutputTokens"] = request.maxTokens;
    }

    const body = {
      systemInstruction: {
        parts: [{ text: request.prompt.systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: request.prompt.userPrompt }],
        },
      ],
      generationConfig,
    };

    const payload = await fetchJsonWithValidation({
      providerId: this.id,
      url: `${this.baseUrl}/models/${encodeURIComponent(cleanModel)}:generateContent`,
      init: {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: request.signal,
      },
      schema: GeminiGenerateResponseSchema,
      fetchFn: this.fetchFn,
    });

    const candidate = payload.candidates[0];
    if (!candidate) {
      throw new LLMProviderError(this.id, "Gemini returned no candidates");
    }

    const rawText = candidate.content.parts
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    const decision = parseReplyDecision(rawText);

    return {
      rawText,
      decision,
      usage: payload.usageMetadata
        ? {
            inputTokens: payload.usageMetadata.promptTokenCount,
            outputTokens: payload.usageMetadata.candidatesTokenCount,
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
      headers["x-goog-api-key"] = resolvedKey;
    }
    return headers;
  }
}
