import { z } from "zod";

export const KNOWN_PLATFORM_IDS = [
  "messenger-web",
  "zalo-web",
  "mock-chat",
  "telegram-web",
  "whatsapp-web",
  "discord-web",
] as const;

export type KnownPlatformId = (typeof KNOWN_PLATFORM_IDS)[number];

/**
 * Kebab-case identifier for any chat platform adapter.
 * Open string pattern allows adding new platform adapters without editing core.
 */
export const PlatformIdSchema = z
  .string()
  .trim()
  .min(1, "platformId is required")
  .max(64, "platformId must be at most 64 characters")
  .regex(
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
    "platformId must be lowercase kebab-case (e.g. 'messenger-web', 'zalo-web')",
  );

export type PlatformId = KnownPlatformId | (string & {});

export const MessageDirectionSchema = z.enum(["incoming", "outgoing"]);
export type MessageDirection = z.infer<typeof MessageDirectionSchema>;

export const NormalizedMessageSchema = z
  .object({
    id: z.string().trim().min(1, "Message id is required"),
    platform: PlatformIdSchema,
    threadId: z.string().trim().min(1, "threadId is required"),
    direction: MessageDirectionSchema,
    senderName: z.string().trim().min(1, "senderName is required"),
    senderId: z.string().trim().min(1).optional(),
    text: z.string(),
    timestamp: z.number().int().nonnegative(),
    replyToMessageId: z.string().trim().min(1).optional(),
    hasAttachments: z.boolean().optional(),
    attachmentSummary: z.string().trim().min(1).optional(),
  })
  .superRefine((msg, ctx) => {
    if (msg.text.trim().length === 0 && !msg.attachmentSummary) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "NormalizedMessage must have non-empty text or attachmentSummary",
        path: ["text"],
      });
    }
  });

export type NormalizedMessage = z.infer<typeof NormalizedMessageSchema>;

export const ThreadSnapshotSchema = z.object({
  platform: PlatformIdSchema,
  threadId: z.string().trim().min(1, "threadId is required"),
  threadTitle: z.string().trim().min(1, "threadTitle is required"),
  isGroup: z.boolean().default(false),
  participants: z.array(z.string().trim().min(1)).default([]),
  messages: z.array(NormalizedMessageSchema),
  conversationSummary: z.string().optional(),
  isUserTyping: z.boolean().default(false),
  composerText: z.string().optional(),
  capturedAt: z.number().int().nonnegative(),
});

export type ThreadSnapshot = z.infer<typeof ThreadSnapshotSchema>;

export const ReplyModeSchema = z.enum(["off", "draft", "auto"]);
export type ReplyMode = z.infer<typeof ReplyModeSchema>;

export const ContactProfileSchema = z.object({
  platform: PlatformIdSchema,
  threadId: z.string().trim().min(1, "threadId is required"),
  displayName: z.string().trim().min(1).optional(),
  selfPronoun: z.string().trim().min(1).max(32).default("mình"),
  peerPronoun: z.string().trim().min(1).max(32).default("bạn"),
  relationship: z.string().trim().min(1).max(120).default("người quen"),
  tone: z.string().trim().min(1).max(120).default("tự nhiên, thân thiện, ngắn gọn"),
  customNotes: z.string().max(2000).default(""),
  replyMode: ReplyModeSchema.default("draft"),
  preferredProvider: z.string().trim().min(1).max(64).optional(),
  preferredModel: z.string().trim().min(1).max(128).optional(),
  updatedAt: z.number().int().nonnegative().optional(),
});

export type ContactProfile = z.infer<typeof ContactProfileSchema>;

export const ReplyDecisionSchema = z
  .object({
    shouldReply: z.boolean(),
    replyText: z.string(),
    alternatives: z.array(z.string().trim().min(1)).max(3).optional(),
    confidence: z.number().min(0).max(1),
    reason: z.string().trim().min(1, "reason is required"),
  })
  .superRefine((decision, ctx) => {
    if (decision.shouldReply && decision.replyText.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "replyText must be non-empty when shouldReply is true",
        path: ["replyText"],
      });
    }
  });

export type ReplyDecision = z.infer<typeof ReplyDecisionSchema>;

/**
 * Creates a safe-by-default ContactProfile (replyMode defaults to "draft").
 */
export function createDefaultContactProfile(
  platform: PlatformId,
  threadId: string,
  overrides: Partial<Omit<ContactProfile, "platform" | "threadId">> = {},
): ContactProfile {
  return ContactProfileSchema.parse({
    platform,
    threadId,
    selfPronoun: "mình",
    peerPronoun: "bạn",
    relationship: "người quen",
    tone: "tự nhiên, thân thiện, ngắn gọn",
    customNotes: "",
    replyMode: "draft",
    ...overrides,
  });
}

/**
 * Returns the canonical composite thread identifier used by debouncers, rate limiters, and whitelists.
 */
export function buildThreadKey(platform: PlatformId, threadId: string): string {
  return `${platform}:${threadId}`;
}
