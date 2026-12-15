import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";

export interface CreateReplyLogInput {
  platform: string;
  threadId: string;
  threadTitle: string;
  latestMessageId?: string;
  latestMessageText?: string;
  triggerSource: "auto_event" | "manual";
  safetyAllowed: boolean;
  safetyAction: "block" | "pause" | "draft" | "auto";
  safetyReason: string;
  executeAction: "block" | "skip" | "draft" | "auto";
  providerId?: string;
  modelId?: string;
  routeSource?: string;
  shouldReply?: boolean;
  replyText?: string;
  confidence?: number;
  decisionReason?: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  errorMessage?: string;
}

export interface ReplyLogEntry {
  id: string;
  platform: string;
  threadId: string;
  threadTitle: string;
  latestMessageId?: string;
  latestMessageText?: string;
  triggerSource: string;
  safetyAllowed: boolean;
  safetyAction: string;
  safetyReason: string;
  executeAction: string;
  providerId?: string;
  modelId?: string;
  routeSource?: string;
  shouldReply?: boolean;
  replyText?: string;
  confidence?: number;
  decisionReason?: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  errorMessage?: string;
  createdAt: number;
}

const ReplyLogRowSchema = z.object({
  id: z.string(),
  platform: z.string(),
  thread_id: z.string(),
  thread_title: z.string(),
  latest_message_id: z.string().nullable(),
  latest_message_text: z.string().nullable(),
  trigger_source: z.string(),
  safety_allowed: z.number(),
  safety_action: z.string(),
  safety_reason: z.string(),
  execute_action: z.string(),
  provider_id: z.string().nullable(),
  model_id: z.string().nullable(),
  route_source: z.string().nullable(),
  should_reply: z.number().nullable(),
  reply_text: z.string().nullable(),
  confidence: z.number().nullable(),
  decision_reason: z.string().nullable(),
  input_tokens: z.number().nullable(),
  output_tokens: z.number().nullable(),
  latency_ms: z.number().nullable(),
  error_message: z.string().nullable(),
  created_at: z.number(),
});

function mapLogRow(raw: unknown): ReplyLogEntry {
  const row = ReplyLogRowSchema.parse(raw);
  return {
    id: row.id,
    platform: row.platform,
    threadId: row.thread_id,
    threadTitle: row.thread_title,
    latestMessageId: row.latest_message_id ?? undefined,
    latestMessageText: row.latest_message_text ?? undefined,
    triggerSource: row.trigger_source,
    safetyAllowed: row.safety_allowed === 1,
    safetyAction: row.safety_action,
    safetyReason: row.safety_reason,
    executeAction: row.execute_action,
    providerId: row.provider_id ?? undefined,
    modelId: row.model_id ?? undefined,
    routeSource: row.route_source ?? undefined,
    shouldReply: row.should_reply === null ? undefined : row.should_reply === 1,
    replyText: row.reply_text ?? undefined,
    confidence: row.confidence ?? undefined,
    decisionReason: row.decision_reason ?? undefined,
    inputTokens: row.input_tokens ?? undefined,
    outputTokens: row.output_tokens ?? undefined,
    latencyMs: row.latency_ms ?? undefined,
    errorMessage: row.error_message ?? undefined,
    createdAt: row.created_at,
  };
}

export class LogsRepository {
  constructor(private readonly db: DatabaseSync) {}

  insertReplyLog(input: CreateReplyLogInput): string {
    const id = randomUUID();
    const createdAt = Date.now();

    this.db
      .prepare(
        `INSERT INTO reply_logs (
          id, platform, thread_id, thread_title, latest_message_id, latest_message_text,
          trigger_source, safety_allowed, safety_action, safety_reason, execute_action,
          provider_id, model_id, route_source, should_reply, reply_text, confidence,
          decision_reason, input_tokens, output_tokens, latency_ms, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.platform,
        input.threadId,
        input.threadTitle,
        input.latestMessageId ?? null,
        input.latestMessageText ?? null,
        input.triggerSource,
        input.safetyAllowed ? 1 : 0,
        input.safetyAction,
        input.safetyReason,
        input.executeAction,
        input.providerId ?? null,
        input.modelId ?? null,
        input.routeSource ?? null,
        input.shouldReply === undefined ? null : input.shouldReply ? 1 : 0,
        input.replyText ?? null,
        input.confidence ?? null,
        input.decisionReason ?? null,
        input.inputTokens ?? null,
        input.outputTokens ?? null,
        input.latencyMs ?? null,
        input.errorMessage ?? null,
        createdAt,
      );

    return id;
  }

  listReplyLogs(filter: {
    platform?: string;
    threadId?: string;
    limit?: number;
  } = {}): ReplyLogEntry[] {
    const limit = Math.min(Math.max(1, filter.limit ?? 20), 200);

    if (filter.platform && filter.threadId) {
      const rows = this.db
        .prepare(
          `SELECT * FROM reply_logs
           WHERE platform = ? AND thread_id = ?
           ORDER BY created_at DESC LIMIT ?`,
        )
        .all(filter.platform, filter.threadId, limit);
      return rows.map(mapLogRow);
    }

    if (filter.platform) {
      const rows = this.db
        .prepare(
          `SELECT * FROM reply_logs
           WHERE platform = ?
           ORDER BY created_at DESC LIMIT ?`,
        )
        .all(filter.platform, limit);
      return rows.map(mapLogRow);
    }

    const rows = this.db
      .prepare("SELECT * FROM reply_logs ORDER BY created_at DESC LIMIT ?")
      .all(limit);
    return rows.map(mapLogRow);
  }
}
