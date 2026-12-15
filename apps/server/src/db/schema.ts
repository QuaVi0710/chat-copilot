import { PROVIDER_PRESETS } from "@chat-copilot/llm-router";

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS llm_global_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_provider_id TEXT NOT NULL,
  default_model_id TEXT NOT NULL,
  temperature REAL NOT NULL DEFAULT 0.4,
  max_tokens INTEGER NOT NULL DEFAULT 512,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_providers (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('openai-compatible', 'gemini', 'anthropic')),
  display_name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  api_key TEXT,
  require_api_key INTEGER NOT NULL DEFAULT 1,
  default_model TEXT,
  headers_json TEXT,
  supports_json_mode INTEGER NOT NULL DEFAULT 1,
  fallback_models_json TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contact_profiles (
  platform TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  display_name TEXT,
  self_pronoun TEXT NOT NULL DEFAULT 'mình',
  peer_pronoun TEXT NOT NULL DEFAULT 'bạn',
  relationship TEXT NOT NULL DEFAULT 'người quen',
  tone TEXT NOT NULL DEFAULT 'tự nhiên, thân thiện, ngắn gọn',
  custom_notes TEXT NOT NULL DEFAULT '',
  reply_mode TEXT NOT NULL DEFAULT 'draft' CHECK (reply_mode IN ('off', 'draft', 'auto')),
  auto_whitelisted INTEGER NOT NULL DEFAULT 0,
  preferred_provider TEXT,
  preferred_model TEXT,
  conversation_summary TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (platform, thread_id)
);

CREATE TABLE IF NOT EXISTS reply_logs (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  thread_title TEXT NOT NULL,
  latest_message_id TEXT,
  latest_message_text TEXT,
  trigger_source TEXT NOT NULL,
  safety_allowed INTEGER NOT NULL,
  safety_action TEXT NOT NULL,
  safety_reason TEXT NOT NULL,
  execute_action TEXT NOT NULL,
  provider_id TEXT,
  model_id TEXT,
  route_source TEXT,
  should_reply INTEGER,
  reply_text TEXT,
  confidence REAL,
  decision_reason TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  latency_ms INTEGER,
  error_message TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reply_logs_thread_created
  ON reply_logs (platform, thread_id, created_at DESC);
`;

export interface ProviderPresetSeed {
  id: string;
  type: "openai-compatible" | "gemini" | "anthropic";
  displayName: string;
  baseUrl: string;
  requireApiKey: boolean;
  defaultModel: string;
  supportsJsonMode: boolean;
  fallbackModels: string[];
}

export const DEFAULT_PROVIDER_SEEDS: ProviderPresetSeed[] = [
  {
    ...PROVIDER_PRESETS.openai,
    defaultModel: "gpt-4o-mini",
    fallbackModels: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
  },
  {
    ...PROVIDER_PRESETS.openrouter,
    defaultModel: "openai/gpt-4o-mini",
    fallbackModels: [
      "openai/gpt-4o-mini",
      "google/gemini-2.5-flash",
      "anthropic/claude-3.5-sonnet",
    ],
  },
  {
    ...PROVIDER_PRESETS.groq,
    defaultModel: "llama-3.3-70b-versatile",
    fallbackModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  },
  {
    ...PROVIDER_PRESETS.ollama,
    defaultModel: "qwen2.5:7b",
    fallbackModels: ["qwen2.5:7b", "llama3.1:8b"],
  },
  {
    ...PROVIDER_PRESETS.lmstudio,
    defaultModel: "local-model",
    fallbackModels: ["local-model"],
  },
  {
    ...PROVIDER_PRESETS.gemini,
    defaultModel: "gemini-3.8-flash",
    fallbackModels: [
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
      "gemini-flash-latest",
    ],
  },
  {
    ...PROVIDER_PRESETS.anthropic,
    defaultModel: "claude-sonnet-4-20250514",
    fallbackModels: ["claude-sonnet-4-20250514", "claude-3-5-haiku-latest"],
  },
];
