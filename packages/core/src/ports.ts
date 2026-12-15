import { z } from "zod";
import {
  PlatformId,
  PlatformIdSchema,
  NormalizedMessage,
  ReplyDecision,
  ThreadSnapshot,
} from "./models.js";

export type Unsubscribe = () => void;

export const ActiveThreadInfoSchema = z.object({
  platform: PlatformIdSchema,
  threadId: z.string().trim().min(1),
  threadTitle: z.string().trim().min(1),
  isGroup: z.boolean().default(false),
  participants: z.array(z.string().trim().min(1)).default([]),
});

export type ActiveThreadInfo = z.infer<typeof ActiveThreadInfoSchema>;

export type NewMessageCallback = (
  message: NormalizedMessage,
  snapshot: ThreadSnapshot,
) => void;

export type ThreadChangeCallback = (thread: ActiveThreadInfo | null) => void;

export interface AdapterActionOptions {
  /** Guard against sending/inserting into a different thread if the user navigated away. */
  expectedThreadId?: string;
}

export interface AdapterActionResult {
  ok: boolean;
  reason?: string;
}

/**
 * Port implemented by every chat platform adapter (Messenger Web, Zalo Web, Mock Chat, Telegram, etc.).
 */
export interface ChatPlatformAdapter {
  readonly platformId: PlatformId;
  getActiveThread(): Promise<ActiveThreadInfo | null>;
  readRecentMessages(limit?: number): Promise<ThreadSnapshot | null>;
  isUserTyping(): Promise<boolean>;
  subscribeMessages(onMessage: NewMessageCallback): Unsubscribe;
  subscribeThreadChange?(onThreadChange: ThreadChangeCallback): Unsubscribe;
  insertDraft(text: string, options?: AdapterActionOptions): Promise<AdapterActionResult>;
  sendMessage(text: string, options?: AdapterActionOptions): Promise<AdapterActionResult>;
  dispose?(): void;
}

export interface LLMModelInfo {
  id: string;
  name: string;
  providerId: string;
  contextWindow?: number;
  supportsJsonMode?: boolean;
}

export interface BuiltPrompt {
  systemPrompt: string;
  userPrompt: string;
}

export interface LLMGenerateRequest {
  model: string;
  prompt: BuiltPrompt;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface LLMUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface LLMGenerateResponse {
  rawText: string;
  decision: ReplyDecision;
  usage?: LLMUsage;
  latencyMs?: number;
}

/**
 * Port implemented by every LLM provider adapter (OpenAI-compatible, Gemini, Anthropic).
 */
export interface LLMProvider {
  readonly id: string;
  readonly displayName: string;
  listModels(signal?: AbortSignal): Promise<LLMModelInfo[]>;
  generateReply(request: LLMGenerateRequest): Promise<LLMGenerateResponse>;
}
