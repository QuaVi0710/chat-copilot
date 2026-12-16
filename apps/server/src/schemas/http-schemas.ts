import { PlatformIdSchema, ReplyModeSchema, ThreadSnapshotSchema } from "@chat-copilot/core";
import {
  GlobalLLMSettingsSchema,
  ModelOverrideSchema,
  ProviderTypeSchema,
} from "@chat-copilot/llm-router";
import { z } from "zod";

export const ProviderUpsertSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, "Provider id must be kebab-case"),
  type: ProviderTypeSchema,
  displayName: z.string().trim().min(1),
  baseUrl: z.string().trim().url(),
  apiKey: z.string().nullable().optional(),
  requireApiKey: z.boolean().optional(),
  defaultModel: z.string().trim().min(1).nullable().optional(),
  headers: z.record(z.string()).nullable().optional(),
  supportsJsonMode: z.boolean().optional(),
  fallbackModels: z.array(z.string().trim().min(1)).nullable().optional(),
  enabled: z.boolean().optional(),
});

export const UpdateLLMSettingsBodySchema = z
  .object({
    globalSettings: GlobalLLMSettingsSchema.optional(),
    providers: z.array(ProviderUpsertSchema).min(1).optional(),
  })
  .refine((val) => val.globalSettings !== undefined || val.providers !== undefined, {
    message: "Either globalSettings or providers must be provided",
  });

export const ContactRouteParamsSchema = z.object({
  platform: PlatformIdSchema,
  threadId: z.string().trim().min(1),
});

export const UpdateContactBodySchema = z.object({
  displayName: z.string().trim().min(1).nullable().optional(),
  selfPronoun: z.string().trim().min(1).max(32).optional(),
  peerPronoun: z.string().trim().min(1).max(32).optional(),
  relationship: z.string().trim().min(1).max(120).optional(),
  tone: z.string().trim().min(1).max(120).optional(),
  customNotes: z.string().max(2000).optional(),
  replyMode: ReplyModeSchema.optional(),
  autoWhitelisted: z.boolean().optional(),
  preferredProvider: z.string().trim().min(1).max(64).nullable().optional(),
  preferredModel: z.string().trim().min(1).max(128).nullable().optional(),
  conversationSummary: z.string().max(4000).nullable().optional(),
});

export const SuggestReplyBodySchema = z.object({
  snapshot: ThreadSnapshotSchema,
  triggerSource: z.enum(["auto_event", "manual"]).default("auto_event"),
  override: ModelOverrideSchema.optional(),
});

export const ListProvidersQuerySchema = z.object({
  discoverModels: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export const GenerateProfileBodySchema = z.object({
  description: z.string().trim().min(3, "Vui lòng mô tả ít nhất 3 ký tự").max(1000),
  threadTitle: z.string().trim().max(120).optional(),
  override: ModelOverrideSchema.optional(),
});

export const GeneratedProfileResultSchema = z.object({
  selfPronoun: z.string().trim().min(1).max(32),
  peerPronoun: z.string().trim().min(1).max(32),
  relationship: z.string().trim().min(1).max(120),
  tone: z.string().trim().min(1).max(120),
  customNotes: z.string().max(2000).default(""),
});

export const ListLogsQuerySchema = z.object({
  platform: PlatformIdSchema.optional(),
  threadId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
