import { DatabaseSync } from "node:sqlite";
import {
  buildThreadKey,
  ContactProfile,
  ContactProfileSchema,
  createDefaultContactProfile,
  PlatformId,
  PlatformIdSchema,
  ReplyMode,
} from "@chat-copilot/core";
import { z } from "zod";

export interface StoredContactRecord {
  contact: ContactProfile;
  autoWhitelisted: boolean;
  conversationSummary?: string;
  exists: boolean;
}

export interface ContactUpdateInput {
  displayName?: string | null;
  selfPronoun?: string;
  peerPronoun?: string;
  relationship?: string;
  tone?: string;
  customNotes?: string;
  replyMode?: ReplyMode;
  autoWhitelisted?: boolean;
  preferredProvider?: string | null;
  preferredModel?: string | null;
  conversationSummary?: string | null;
}

const ContactRowSchema = z.object({
  platform: PlatformIdSchema,
  thread_id: z.string(),
  display_name: z.string().nullable(),
  self_pronoun: z.string(),
  peer_pronoun: z.string(),
  relationship: z.string(),
  tone: z.string(),
  custom_notes: z.string(),
  reply_mode: z.enum(["off", "draft", "auto"]),
  auto_whitelisted: z.number(),
  preferred_provider: z.string().nullable(),
  preferred_model: z.string().nullable(),
  conversation_summary: z.string().nullable(),
  updated_at: z.number(),
});

function mapRow(rawRow: unknown): StoredContactRecord {
  const row = ContactRowSchema.parse(rawRow);
  const contact = ContactProfileSchema.parse({
    platform: row.platform,
    threadId: row.thread_id,
    displayName: row.display_name ?? undefined,
    selfPronoun: row.self_pronoun,
    peerPronoun: row.peer_pronoun,
    relationship: row.relationship,
    tone: row.tone,
    customNotes: row.custom_notes,
    replyMode: row.reply_mode,
    preferredProvider: row.preferred_provider ?? undefined,
    preferredModel: row.preferred_model ?? undefined,
    updatedAt: row.updated_at,
  });

  return {
    contact,
    autoWhitelisted: row.auto_whitelisted === 1,
    conversationSummary: row.conversation_summary ?? undefined,
    exists: true,
  };
}

export class ContactsRepository {
  constructor(private readonly db: DatabaseSync) {}

  getContact(platform: PlatformId, threadId: string): StoredContactRecord {
    const validPlatform = PlatformIdSchema.parse(platform);
    const validThreadId = z.string().trim().min(1).parse(threadId);

    const raw = this.db
      .prepare("SELECT * FROM contact_profiles WHERE platform = ? AND thread_id = ?")
      .get(validPlatform, validThreadId);

    if (!raw) {
      return {
        contact: createDefaultContactProfile(validPlatform, validThreadId),
        autoWhitelisted: false,
        exists: false,
      };
    }

    return mapRow(raw);
  }

  upsertContact(
    platform: PlatformId,
    threadId: string,
    patch: ContactUpdateInput,
  ): StoredContactRecord {
    const validPlatform = PlatformIdSchema.parse(platform);
    const validThreadId = z.string().trim().min(1).parse(threadId);
    const current = this.getContact(validPlatform, validThreadId);
    const now = Date.now();

    const nextDisplayName =
      patch.displayName === undefined
        ? (current.contact.displayName ?? null)
        : patch.displayName;
    const nextPreferredProvider =
      patch.preferredProvider === undefined
        ? (current.contact.preferredProvider ?? null)
        : patch.preferredProvider;
    const nextPreferredModel =
      patch.preferredModel === undefined
        ? (current.contact.preferredModel ?? null)
        : patch.preferredModel;
    const nextConversationSummary =
      patch.conversationSummary === undefined
        ? (current.conversationSummary ?? null)
        : patch.conversationSummary;
    const nextAutoWhitelisted =
      patch.autoWhitelisted ?? current.autoWhitelisted;

    const merged = ContactProfileSchema.parse({
      platform: validPlatform,
      threadId: validThreadId,
      displayName: nextDisplayName ?? undefined,
      selfPronoun: patch.selfPronoun ?? current.contact.selfPronoun,
      peerPronoun: patch.peerPronoun ?? current.contact.peerPronoun,
      relationship: patch.relationship ?? current.contact.relationship,
      tone: patch.tone ?? current.contact.tone,
      customNotes: patch.customNotes ?? current.contact.customNotes,
      replyMode: patch.replyMode ?? current.contact.replyMode,
      preferredProvider: nextPreferredProvider ?? undefined,
      preferredModel: nextPreferredModel ?? undefined,
      updatedAt: now,
    });

    this.db
      .prepare(
        `INSERT INTO contact_profiles (
          platform, thread_id, display_name, self_pronoun, peer_pronoun,
          relationship, tone, custom_notes, reply_mode, auto_whitelisted,
          preferred_provider, preferred_model, conversation_summary, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(platform, thread_id) DO UPDATE SET
          display_name = excluded.display_name,
          self_pronoun = excluded.self_pronoun,
          peer_pronoun = excluded.peer_pronoun,
          relationship = excluded.relationship,
          tone = excluded.tone,
          custom_notes = excluded.custom_notes,
          reply_mode = excluded.reply_mode,
          auto_whitelisted = excluded.auto_whitelisted,
          preferred_provider = excluded.preferred_provider,
          preferred_model = excluded.preferred_model,
          conversation_summary = excluded.conversation_summary,
          updated_at = excluded.updated_at`,
      )
      .run(
        merged.platform,
        merged.threadId,
        merged.displayName ?? null,
        merged.selfPronoun,
        merged.peerPronoun,
        merged.relationship,
        merged.tone,
        merged.customNotes,
        merged.replyMode,
        nextAutoWhitelisted ? 1 : 0,
        merged.preferredProvider ?? null,
        merged.preferredModel ?? null,
        nextConversationSummary,
        now,
      );

    return this.getContact(validPlatform, validThreadId);
  }

  listAutoWhitelistedThreadKeys(): string[] {
    const rows = this.db
      .prepare(
        "SELECT platform, thread_id FROM contact_profiles WHERE auto_whitelisted = 1",
      )
      .all() as Array<{ platform: string; thread_id: string }>;

    return rows.map((row) => buildThreadKey(row.platform, row.thread_id));
  }
}
