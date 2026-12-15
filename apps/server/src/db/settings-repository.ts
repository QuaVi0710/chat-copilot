import { DatabaseSync } from "node:sqlite";
import {
  GlobalLLMSettings,
  GlobalLLMSettingsSchema,
  ProviderConfig,
  ProviderConfigSchema,
  ProviderType,
} from "@chat-copilot/llm-router";
import { z } from "zod";
import { maskApiKey } from "../utils/secret-mask.js";

export interface StoredProviderRecord extends ProviderConfig {
  updatedAt: number;
}

export interface MaskedProviderView {
  id: string;
  type: ProviderType;
  displayName: string;
  baseUrl: string;
  requireApiKey: boolean;
  hasApiKey: boolean;
  apiKeyMasked?: string;
  defaultModel?: string;
  headers?: Record<string, string>;
  supportsJsonMode: boolean;
  fallbackModels?: string[];
  enabled: boolean;
  updatedAt: number;
}

export interface ProviderUpsertInput {
  id: string;
  type: ProviderType;
  displayName: string;
  baseUrl: string;
  /** undefined = keep existing key; null or "" = clear stored key; string = set new key */
  apiKey?: string | null;
  requireApiKey?: boolean;
  defaultModel?: string | null;
  headers?: Record<string, string> | null;
  supportsJsonMode?: boolean;
  fallbackModels?: string[] | null;
  enabled?: boolean;
}

const ProviderRowSchema = z.object({
  id: z.string(),
  type: z.enum(["openai-compatible", "gemini", "anthropic"]),
  display_name: z.string(),
  base_url: z.string(),
  api_key: z.string().nullable(),
  require_api_key: z.number(),
  default_model: z.string().nullable(),
  headers_json: z.string().nullable(),
  supports_json_mode: z.number(),
  fallback_models_json: z.string().nullable(),
  enabled: z.number(),
  updated_at: z.number(),
});

const GlobalSettingsRowSchema = z.object({
  default_provider_id: z.string(),
  default_model_id: z.string(),
  temperature: z.number(),
  max_tokens: z.number(),
});

function parseJsonRecord(raw: string | null): Record<string, string> | undefined {
  if (!raw) return undefined;
  const parsed = JSON.parse(raw) as unknown;
  return z.record(z.string()).parse(parsed);
}

function parseJsonStringArray(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  const parsed = JSON.parse(raw) as unknown;
  return z.array(z.string()).parse(parsed);
}

function mapProviderRow(rawRow: unknown): StoredProviderRecord {
  const row = ProviderRowSchema.parse(rawRow);
  const config = ProviderConfigSchema.parse({
    id: row.id,
    type: row.type,
    displayName: row.display_name,
    baseUrl: row.base_url,
    apiKey: row.api_key ?? undefined,
    requireApiKey: row.require_api_key === 1,
    defaultModel: row.default_model ?? undefined,
    headers: parseJsonRecord(row.headers_json),
    supportsJsonMode: row.supports_json_mode === 1,
    fallbackModels: parseJsonStringArray(row.fallback_models_json),
    enabled: row.enabled === 1,
  });

  return {
    ...config,
    updatedAt: row.updated_at,
  };
}

export function toMaskedProviderView(record: StoredProviderRecord): MaskedProviderView {
  const secret = maskApiKey(record.apiKey);
  return {
    id: record.id,
    type: record.type,
    displayName: record.displayName,
    baseUrl: record.baseUrl,
    requireApiKey: record.requireApiKey ?? record.type !== "openai-compatible",
    hasApiKey: secret.hasApiKey,
    apiKeyMasked: secret.apiKeyMasked,
    defaultModel: record.defaultModel,
    headers: record.headers,
    supportsJsonMode: record.supportsJsonMode,
    fallbackModels: record.fallbackModels,
    enabled: record.enabled,
    updatedAt: record.updatedAt,
  };
}

export class SettingsRepository {
  constructor(private readonly db: DatabaseSync) {}

  getGlobalSettings(): GlobalLLMSettings {
    const raw = this.db
      .prepare(
        `SELECT default_provider_id, default_model_id, temperature, max_tokens
         FROM llm_global_settings WHERE id = 1`,
      )
      .get();

    const row = GlobalSettingsRowSchema.parse(raw);
    return GlobalLLMSettingsSchema.parse({
      defaultProviderId: row.default_provider_id,
      defaultModelId: row.default_model_id,
      temperature: row.temperature,
      maxTokens: row.max_tokens,
    });
  }

  upsertGlobalSettings(settings: GlobalLLMSettings): GlobalLLMSettings {
    const parsed = GlobalLLMSettingsSchema.parse(settings);
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO llm_global_settings (
          id, default_provider_id, default_model_id, temperature, max_tokens, updated_at
        ) VALUES (1, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          default_provider_id = excluded.default_provider_id,
          default_model_id = excluded.default_model_id,
          temperature = excluded.temperature,
          max_tokens = excluded.max_tokens,
          updated_at = excluded.updated_at`,
      )
      .run(
        parsed.defaultProviderId,
        parsed.defaultModelId,
        parsed.temperature,
        parsed.maxTokens,
        now,
      );

    return parsed;
  }

  listProviders(): StoredProviderRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM llm_providers ORDER BY id ASC")
      .all();
    return rows.map(mapProviderRow);
  }

  listMaskedProviders(): MaskedProviderView[] {
    return this.listProviders().map(toMaskedProviderView);
  }

  getProviderById(id: string): StoredProviderRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM llm_providers WHERE id = ?")
      .get(id);
    return row ? mapProviderRow(row) : undefined;
  }

  upsertProvider(input: ProviderUpsertInput): StoredProviderRecord {
    const existing = this.getProviderById(input.id);
    const now = Date.now();

    let nextApiKey: string | null;
    if (input.apiKey === undefined) {
      nextApiKey = existing?.apiKey ?? null;
    } else if (input.apiKey === null || input.apiKey.trim().length === 0) {
      nextApiKey = null;
    } else {
      nextApiKey = input.apiKey.trim();
    }

    const nextRequireApiKey =
      input.requireApiKey ??
      existing?.requireApiKey ??
      (input.type !== "openai-compatible");

    const nextDefaultModel =
      input.defaultModel === undefined
        ? (existing?.defaultModel ?? null)
        : input.defaultModel;

    const nextHeaders =
      input.headers === undefined ? (existing?.headers ?? null) : input.headers;

    const nextFallbackModels =
      input.fallbackModels === undefined
        ? (existing?.fallbackModels ?? null)
        : input.fallbackModels;

    const nextSupportsJsonMode =
      input.supportsJsonMode ?? existing?.supportsJsonMode ?? true;

    const nextEnabled = input.enabled ?? existing?.enabled ?? true;

    // Validate full shape via ProviderConfigSchema before persisting.
    ProviderConfigSchema.parse({
      id: input.id,
      type: input.type,
      displayName: input.displayName,
      baseUrl: input.baseUrl,
      apiKey: nextApiKey ?? undefined,
      requireApiKey: nextRequireApiKey,
      defaultModel: nextDefaultModel ?? undefined,
      headers: nextHeaders ?? undefined,
      supportsJsonMode: nextSupportsJsonMode,
      fallbackModels: nextFallbackModels ?? undefined,
      enabled: nextEnabled,
    });

    this.db
      .prepare(
        `INSERT INTO llm_providers (
          id, type, display_name, base_url, api_key, require_api_key,
          default_model, headers_json, supports_json_mode, fallback_models_json,
          enabled, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          type = excluded.type,
          display_name = excluded.display_name,
          base_url = excluded.base_url,
          api_key = excluded.api_key,
          require_api_key = excluded.require_api_key,
          default_model = excluded.default_model,
          headers_json = excluded.headers_json,
          supports_json_mode = excluded.supports_json_mode,
          fallback_models_json = excluded.fallback_models_json,
          enabled = excluded.enabled,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.type,
        input.displayName,
        input.baseUrl,
        nextApiKey,
        nextRequireApiKey ? 1 : 0,
        nextDefaultModel,
        nextHeaders ? JSON.stringify(nextHeaders) : null,
        nextSupportsJsonMode ? 1 : 0,
        nextFallbackModels ? JSON.stringify(nextFallbackModels) : null,
        nextEnabled ? 1 : 0,
        now,
      );

    return this.getProviderById(input.id)!;
  }
}
