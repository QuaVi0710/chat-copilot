import {
  ActiveThreadInfoSchema,
  ContactProfileSchema,
  PlatformIdSchema,
  ReplyDecisionSchema,
  ReplyModeSchema,
  ThreadSnapshotSchema,
} from "@chat-copilot/core";
import { z } from "zod";

export const DEFAULT_SERVER_URL = "http://127.0.0.1:3847";

export const GlobalLLMSettingsViewSchema = z.object({
  defaultProviderId: z.string().min(1),
  defaultModelId: z.string().min(1),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().positive(),
});
export type GlobalLLMSettingsView = z.infer<typeof GlobalLLMSettingsViewSchema>;

export const MaskedProviderSchema = z.object({
  id: z.string().min(1),
  type: z.enum(["openai-compatible", "gemini", "anthropic"]),
  displayName: z.string().min(1),
  baseUrl: z.string().url(),
  requireApiKey: z.boolean(),
  hasApiKey: z.boolean(),
  apiKeyMasked: z.string().optional(),
  defaultModel: z.string().optional(),
  supportsJsonMode: z.boolean(),
  fallbackModels: z.array(z.string()).optional(),
  enabled: z.boolean(),
  updatedAt: z.number(),
});
export type MaskedProvider = z.infer<typeof MaskedProviderSchema>;

export const DiscoveredProviderModelsSchema = z.object({
  providerId: z.string(),
  displayName: z.string(),
  models: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      providerId: z.string(),
    }),
  ),
  error: z.string().optional(),
});
export type DiscoveredProviderModels = z.infer<typeof DiscoveredProviderModelsSchema>;

export const ProvidersResponseSchema = z.object({
  globalSettings: GlobalLLMSettingsViewSchema,
  providers: z.array(MaskedProviderSchema),
  discoveredModels: z.array(DiscoveredProviderModelsSchema).optional(),
});
export type ProvidersResponse = z.infer<typeof ProvidersResponseSchema>;

export const ContactRecordResponseSchema = z.object({
  contact: ContactProfileSchema,
  autoWhitelisted: z.boolean(),
  conversationSummary: z.string().optional(),
  exists: z.boolean(),
});
export type ContactRecordResponse = z.infer<typeof ContactRecordResponseSchema>;

export const SuggestReplyResponseSchema = z.object({
  decision: ReplyDecisionSchema,
  safety: z.object({
    allowed: z.boolean(),
    effectiveAction: z.enum(["block", "pause", "draft", "auto"]),
    canAutoSend: z.boolean(),
    blockedReason: z.string().optional(),
    reason: z.string(),
    retryAfterMs: z.number().optional(),
  }),
  execution: z.object({
    executeAction: z.enum(["block", "skip", "draft", "auto"]),
    reason: z.string(),
  }),
  route: z
    .object({
      providerId: z.string(),
      modelId: z.string(),
      routeSource: z.enum(["override", "contact", "global"]),
    })
    .optional(),
  usage: z
    .object({
      inputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
    })
    .optional(),
  latencyMs: z.number().optional(),
  logId: z.string(),
});
export type SuggestReplyResponse = z.infer<typeof SuggestReplyResponseSchema>;

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  service: z.string(),
  host: z.string(),
  uptimeMs: z.number(),
  timestamp: z.number(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ModelOverrideInputSchema = z.object({
  providerId: z.string().trim().min(1).optional(),
  modelId: z.string().trim().min(1).optional(),
});
export type ModelOverrideInput = z.infer<typeof ModelOverrideInputSchema>;

export const ContactUpdatePayloadSchema = z.object({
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
export type ContactUpdatePayload = z.infer<typeof ContactUpdatePayloadSchema>;

export const UpdateLLMSettingsPayloadSchema = z.object({
  globalSettings: z
    .object({
      defaultProviderId: z.string().trim().min(1),
      defaultModelId: z.string().trim().min(1),
      temperature: z.number().min(0).max(2).optional(),
      maxTokens: z.number().int().positive().max(16384).optional(),
    })
    .optional(),
  providers: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        type: z.enum(["openai-compatible", "gemini", "anthropic"]),
        displayName: z.string().trim().min(1),
        baseUrl: z.string().trim().url(),
        apiKey: z.string().nullable().optional(),
        requireApiKey: z.boolean().optional(),
        defaultModel: z.string().trim().min(1).nullable().optional(),
        supportsJsonMode: z.boolean().optional(),
        enabled: z.boolean().optional(),
      }),
    )
    .optional(),
});
export type UpdateLLMSettingsPayload = z.infer<typeof UpdateLLMSettingsPayloadSchema>;

export const ContentStateSchema = z.object({
  supported: z.boolean(),
  platformId: PlatformIdSchema.nullable(),
  activeThread: ActiveThreadInfoSchema.nullable(),
  snapshot: ThreadSnapshotSchema.nullable(),
  isUserTyping: z.boolean(),
  pendingDebounceCount: z.number().int().nonnegative(),
  latestSuggestion: SuggestReplyResponseSchema.nullable(),
});
export type ContentState = z.infer<typeof ContentStateSchema>;

export const GenerateProfileResponseSchema = z.object({
  profile: z.object({
    selfPronoun: z.string(),
    peerPronoun: z.string(),
    relationship: z.string(),
    tone: z.string(),
    customNotes: z.string(),
  }),
  route: z.object({
    providerId: z.string(),
    modelId: z.string(),
    routeSource: z.enum(["override", "contact", "global"]),
  }),
});
export type GenerateProfileResponse = z.infer<typeof GenerateProfileResponseSchema>;

export const BridgeRequestSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("COPILOT_GET_HEALTH") }),
  z.object({
    type: z.literal("COPILOT_GET_PROVIDERS"),
    discoverModels: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("COPILOT_UPDATE_LLM_SETTINGS"),
    payload: UpdateLLMSettingsPayloadSchema,
  }),
  z.object({
    type: z.literal("COPILOT_GET_CONTACT"),
    platform: PlatformIdSchema,
    threadId: z.string().trim().min(1),
  }),
  z.object({
    type: z.literal("COPILOT_UPDATE_CONTACT"),
    platform: PlatformIdSchema,
    threadId: z.string().trim().min(1),
    payload: ContactUpdatePayloadSchema,
  }),
  z.object({
    type: z.literal("COPILOT_GENERATE_PROFILE"),
    description: z.string().trim().min(3).max(1000),
    threadTitle: z.string().optional(),
    override: ModelOverrideInputSchema.optional(),
  }),
  z.object({
    type: z.literal("COPILOT_SUGGEST_REPLY"),
    snapshot: ThreadSnapshotSchema,
    triggerSource: z.enum(["auto_event", "manual"]).default("auto_event"),
    override: ModelOverrideInputSchema.optional(),
  }),
  z.object({ type: z.literal("COPILOT_GET_ACTIVE_TAB_STATE") }),
  z.object({
    type: z.literal("COPILOT_TRIGGER_ACTIVE_TAB_SUGGEST"),
    override: ModelOverrideInputSchema.optional(),
  }),
  z.object({
    type: z.literal("COPILOT_INSERT_DRAFT"),
    text: z.string(),
    expectedThreadId: z.string().optional(),
  }),
  z.object({
    type: z.literal("COPILOT_SEND_MESSAGE"),
    text: z.string(),
    expectedThreadId: z.string().optional(),
  }),
]);
export type BridgeRequest = z.infer<typeof BridgeRequestSchema>;

export const ContentCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("CONTENT_GET_STATE") }),
  z.object({
    type: z.literal("CONTENT_TRIGGER_SUGGEST"),
    override: ModelOverrideInputSchema.optional(),
  }),
  z.object({
    type: z.literal("CONTENT_INSERT_DRAFT"),
    text: z.string(),
    expectedThreadId: z.string().optional(),
  }),
  z.object({
    type: z.literal("CONTENT_SEND_MESSAGE"),
    text: z.string(),
    expectedThreadId: z.string().optional(),
  }),
]);
export type ContentCommand = z.infer<typeof ContentCommandSchema>;

export const RuntimeEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("COPILOT_THREAD_CHANGED"),
    platformId: PlatformIdSchema,
    activeThread: ActiveThreadInfoSchema.nullable(),
  }),
  z.object({
    type: z.literal("COPILOT_SUGGESTION_EVENT"),
    platformId: PlatformIdSchema,
    threadId: z.string(),
    suggestion: SuggestReplyResponseSchema,
  }),
]);
export type RuntimeEvent = z.infer<typeof RuntimeEventSchema>;

export interface BridgeResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}
