import { z } from "zod";

export const ProviderTypeSchema = z.enum([
  "openai-compatible",
  "gemini",
  "anthropic",
]);
export type ProviderType = z.infer<typeof ProviderTypeSchema>;

export const ProviderConfigSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, "Provider id must be kebab-case"),
  type: ProviderTypeSchema,
  displayName: z.string().trim().min(1),
  baseUrl: z.string().trim().url(),
  apiKey: z.string().trim().optional(),
  requireApiKey: z.boolean().optional(),
  defaultModel: z.string().trim().min(1).optional(),
  headers: z.record(z.string()).optional(),
  supportsJsonMode: z.boolean().default(true),
  fallbackModels: z.array(z.string().trim().min(1)).optional(),
  enabled: z.boolean().default(true),
});

export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

export const GlobalLLMSettingsSchema = z.object({
  defaultProviderId: z.string().trim().min(1),
  defaultModelId: z.string().trim().min(1),
  temperature: z.number().min(0).max(2).default(0.4),
  maxTokens: z.number().int().positive().max(16384).default(512),
});

export type GlobalLLMSettings = z.infer<typeof GlobalLLMSettingsSchema>;

export const ModelOverrideSchema = z.object({
  providerId: z.string().trim().min(1).optional(),
  modelId: z.string().trim().min(1).optional(),
});

export type ModelOverride = z.infer<typeof ModelOverrideSchema>;

export const PROVIDER_PRESETS = {
  openai: {
    id: "openai",
    type: "openai-compatible" as const,
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    requireApiKey: true,
    supportsJsonMode: true,
  },
  openrouter: {
    id: "openrouter",
    type: "openai-compatible" as const,
    displayName: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    requireApiKey: true,
    supportsJsonMode: true,
  },
  groq: {
    id: "groq",
    type: "openai-compatible" as const,
    displayName: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    requireApiKey: true,
    supportsJsonMode: true,
  },
  ollama: {
    id: "ollama",
    type: "openai-compatible" as const,
    displayName: "Ollama (Local)",
    baseUrl: "http://127.0.0.1:11434/v1",
    requireApiKey: false,
    supportsJsonMode: true,
  },
  lmstudio: {
    id: "lmstudio",
    type: "openai-compatible" as const,
    displayName: "LM Studio (Local)",
    baseUrl: "http://127.0.0.1:1234/v1",
    requireApiKey: false,
    supportsJsonMode: false,
  },
  gemini: {
    id: "gemini",
    type: "gemini" as const,
    displayName: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    requireApiKey: true,
    supportsJsonMode: true,
  },
  anthropic: {
    id: "anthropic",
    type: "anthropic" as const,
    displayName: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com/v1",
    requireApiKey: true,
    supportsJsonMode: false,
  },
} as const;
