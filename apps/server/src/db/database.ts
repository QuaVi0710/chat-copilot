import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_PROVIDER_SEEDS, SCHEMA_SQL } from "./schema.js";

export function resolveDefaultDbPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const override = env["CHAT_COPILOT_DB_PATH"]?.trim();
  if (override) {
    return override;
  }

  if (platform === "win32") {
    const localAppData = env["LOCALAPPDATA"]?.trim() || join(home, "AppData", "Local");
    return join(localAppData, "ChatCopilot", "chat-copilot.sqlite");
  }

  const xdgData = env["XDG_DATA_HOME"]?.trim() || join(home, ".local", "share");
  return join(xdgData, "chat-copilot", "chat-copilot.sqlite");
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA_SQL);

  seedDefaultsIfEmpty(db);
  return db;
}

function seedDefaultsIfEmpty(db: DatabaseSync): void {
  const now = Date.now();

  const existingSettings = db
    .prepare("SELECT id FROM llm_global_settings WHERE id = 1")
    .get();

  if (!existingSettings) {
    db.prepare(
      `INSERT INTO llm_global_settings (
        id, default_provider_id, default_model_id, temperature, max_tokens, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?)`,
    ).run("gemini", "gemini-3.8-flash", 0.4, 1024, now);
  }

  const providerCountRow = db
    .prepare("SELECT COUNT(*) AS count FROM llm_providers")
    .get() as { count: number } | undefined;

  if ((providerCountRow?.count ?? 0) === 0) {
    const insertProvider = db.prepare(
      `INSERT INTO llm_providers (
        id, type, display_name, base_url, api_key, require_api_key,
        default_model, headers_json, supports_json_mode, fallback_models_json,
        enabled, updated_at
      ) VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, 1, ?)`,
    );

    for (const seed of DEFAULT_PROVIDER_SEEDS) {
      insertProvider.run(
        seed.id,
        seed.type,
        seed.displayName,
        seed.baseUrl,
        seed.requireApiKey ? 1 : 0,
        seed.defaultModel,
        seed.supportsJsonMode ? 1 : 0,
        JSON.stringify(seed.fallbackModels),
        now,
      );
    }
  }
}

export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
