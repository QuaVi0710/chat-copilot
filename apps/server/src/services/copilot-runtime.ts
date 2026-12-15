import { DatabaseSync } from "node:sqlite";
import {
  DecisionExecutionResult,
  LLMUsage,
  PromptBuilder,
  PromptBuilderConfig,
  ReplyDecision,
  SafetyEvaluation,
  SafetyGuard,
  SafetyGuardConfig,
  ThreadSnapshot,
} from "@chat-copilot/core";
import {
  GlobalLLMSettings,
  ModelOverride,
  ModelRouter,
  ModelRoutingError,
  ProviderModelsSnapshot,
  RouteSource,
} from "@chat-copilot/llm-router";
import { z } from "zod";
import {
  ContactsRepository,
  ContactUpdateInput,
  StoredContactRecord,
} from "../db/contacts-repository.js";
import { openDatabase, runInTransaction } from "../db/database.js";
import { LogsRepository, ReplyLogEntry } from "../db/logs-repository.js";
import {
  MaskedProviderView,
  SettingsRepository,
} from "../db/settings-repository.js";
import { UpdateLLMSettingsBodySchema } from "../schemas/http-schemas.js";

export class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadRequestError";
  }
}

export interface CopilotRuntimeOptions {
  dbPath: string;
  fetchFn?: typeof fetch;
  safetyGuardConfig?: Omit<SafetyGuardConfig, "autoWhitelist">;
  promptBuilderConfig?: PromptBuilderConfig;
}

export interface SuggestReplyResult {
  decision: ReplyDecision;
  safety: SafetyEvaluation;
  execution: DecisionExecutionResult;
  route?: {
    providerId: string;
    modelId: string;
    routeSource: RouteSource;
  };
  usage?: LLMUsage;
  latencyMs?: number;
  logId: string;
}

export interface ProvidersViewResponse {
  globalSettings: GlobalLLMSettings;
  providers: MaskedProviderView[];
  discoveredModels?: ProviderModelsSnapshot[];
}

export class CopilotRuntime {
  readonly db: DatabaseSync;
  readonly settingsRepo: SettingsRepository;
  readonly contactsRepo: ContactsRepository;
  readonly logsRepo: LogsRepository;
  readonly safetyGuard: SafetyGuard;
  readonly promptBuilder: PromptBuilder;
  readonly modelRouter: ModelRouter;
  private readonly fetchFn: typeof fetch | undefined;

  constructor(options: CopilotRuntimeOptions) {
    this.db = openDatabase(options.dbPath);
    this.settingsRepo = new SettingsRepository(this.db);
    this.contactsRepo = new ContactsRepository(this.db);
    this.logsRepo = new LogsRepository(this.db);
    this.fetchFn = options.fetchFn;

    this.safetyGuard = new SafetyGuard({
      ...options.safetyGuardConfig,
      autoWhitelist: this.contactsRepo.listAutoWhitelistedThreadKeys(),
    });
    this.promptBuilder = new PromptBuilder(options.promptBuilderConfig);

    this.modelRouter = new ModelRouter({
      globalSettings: this.settingsRepo.getGlobalSettings(),
    });
    this.syncRouterFromDatabase();
  }

  syncRouterFromDatabase(): void {
    const globalSettings = this.settingsRepo.getGlobalSettings();
    const providers = this.settingsRepo.listProviders();

    for (const existing of this.modelRouter.listProviders()) {
      this.modelRouter.unregisterProvider(existing.id);
    }

    this.modelRouter.updateGlobalSettings(globalSettings);
    for (const providerConfig of providers) {
      this.modelRouter.registerFromConfig(providerConfig, this.fetchFn);
    }
  }

  async getProvidersView(discoverModels = false): Promise<ProvidersViewResponse> {
    const globalSettings = this.settingsRepo.getGlobalSettings();
    const providers = this.settingsRepo.listMaskedProviders();

    if (!discoverModels) {
      return { globalSettings, providers };
    }

    const discoveredModels = await this.modelRouter.listAllModels();
    return { globalSettings, providers, discoveredModels };
  }

  updateLLMSettings(
    rawInput: z.infer<typeof UpdateLLMSettingsBodySchema>,
  ): ProvidersViewResponse {
    const input = UpdateLLMSettingsBodySchema.parse(rawInput);

    runInTransaction(this.db, () => {
      for (const providerInput of input.providers ?? []) {
        this.settingsRepo.upsertProvider(providerInput);
      }

      if (input.globalSettings) {
        const targetProvider = this.settingsRepo.getProviderById(
          input.globalSettings.defaultProviderId,
        );
        if (!targetProvider) {
          throw new BadRequestError(
            `Unknown defaultProviderId "${input.globalSettings.defaultProviderId}"`,
          );
        }
        if (!targetProvider.enabled) {
          throw new BadRequestError(
            `Default provider "${input.globalSettings.defaultProviderId}" is disabled`,
          );
        }
        this.settingsRepo.upsertGlobalSettings(input.globalSettings);
      }
    });

    this.syncRouterFromDatabase();
    return {
      globalSettings: this.settingsRepo.getGlobalSettings(),
      providers: this.settingsRepo.listMaskedProviders(),
    };
  }

  getContact(platform: string, threadId: string): StoredContactRecord {
    return this.contactsRepo.getContact(platform, threadId);
  }

  upsertContact(
    platform: string,
    threadId: string,
    patch: ContactUpdateInput,
  ): StoredContactRecord {
    if (patch.preferredProvider) {
      const targetProvider = this.settingsRepo.getProviderById(patch.preferredProvider);
      if (!targetProvider) {
        throw new BadRequestError(
          `Unknown preferredProvider "${patch.preferredProvider}"`,
        );
      }
    }

    const updated = this.contactsRepo.upsertContact(platform, threadId, patch);
    if (updated.autoWhitelisted) {
      this.safetyGuard.addToAutoWhitelist(platform, threadId);
    } else {
      this.safetyGuard.removeFromAutoWhitelist(platform, threadId);
    }
    return updated;
  }

  async suggestReply(params: {
    snapshot: ThreadSnapshot;
    triggerSource: "auto_event" | "manual";
    override?: ModelOverride;
  }): Promise<SuggestReplyResult> {
    const contactRecord = this.contactsRepo.getContact(
      params.snapshot.platform,
      params.snapshot.threadId,
    );

    if (contactRecord.autoWhitelisted) {
      this.safetyGuard.addToAutoWhitelist(
        params.snapshot.platform,
        params.snapshot.threadId,
      );
    } else {
      this.safetyGuard.removeFromAutoWhitelist(
        params.snapshot.platform,
        params.snapshot.threadId,
      );
    }

    const effectiveSnapshot: ThreadSnapshot = {
      ...params.snapshot,
      conversationSummary:
        params.snapshot.conversationSummary ?? contactRecord.conversationSummary,
    };

    const latestMessage = effectiveSnapshot.messages.at(-1);
    const safety = this.safetyGuard.evaluate({
      snapshot: effectiveSnapshot,
      profile: contactRecord.contact,
      triggerSource: params.triggerSource,
    });

    if (!safety.allowed) {
      const blockedDecision: ReplyDecision = {
        shouldReply: false,
        replyText: "",
        confidence: 1,
        reason: safety.reason,
      };
      const execution: DecisionExecutionResult = {
        executeAction: "block",
        reason: safety.reason,
      };

      const logId = this.logsRepo.insertReplyLog({
        platform: effectiveSnapshot.platform,
        threadId: effectiveSnapshot.threadId,
        threadTitle: effectiveSnapshot.threadTitle,
        latestMessageId: latestMessage?.id,
        latestMessageText: latestMessage?.text,
        triggerSource: params.triggerSource,
        safetyAllowed: false,
        safetyAction: safety.effectiveAction,
        safetyReason: safety.reason,
        executeAction: execution.executeAction,
        shouldReply: false,
        replyText: "",
        confidence: 1,
        decisionReason: safety.reason,
      });

      return {
        decision: blockedDecision,
        safety,
        execution,
        logId,
      };
    }

    const prompt = this.promptBuilder.build({
      snapshot: effectiveSnapshot,
      profile: contactRecord.contact,
    });

    try {
      const modelResult = await this.modelRouter.generateReply({
        prompt,
        contact: contactRecord.contact,
        override: params.override,
      });

      const execution = this.safetyGuard.evaluateDecisionForExecution(
        modelResult.decision,
        safety,
      );

      if (modelResult.decision.shouldReply) {
        this.safetyGuard.recordReply(
          effectiveSnapshot.platform,
          effectiveSnapshot.threadId,
        );
      }

      const logId = this.logsRepo.insertReplyLog({
        platform: effectiveSnapshot.platform,
        threadId: effectiveSnapshot.threadId,
        threadTitle: effectiveSnapshot.threadTitle,
        latestMessageId: latestMessage?.id,
        latestMessageText: latestMessage?.text,
        triggerSource: params.triggerSource,
        safetyAllowed: true,
        safetyAction: safety.effectiveAction,
        safetyReason: safety.reason,
        executeAction: execution.executeAction,
        providerId: modelResult.providerId,
        modelId: modelResult.modelId,
        routeSource: modelResult.routeSource,
        shouldReply: modelResult.decision.shouldReply,
        replyText: modelResult.decision.replyText,
        confidence: modelResult.decision.confidence,
        decisionReason: modelResult.decision.reason,
        inputTokens: modelResult.usage?.inputTokens,
        outputTokens: modelResult.usage?.outputTokens,
        latencyMs: modelResult.latencyMs,
      });

      return {
        decision: modelResult.decision,
        safety,
        execution,
        route: {
          providerId: modelResult.providerId,
          modelId: modelResult.modelId,
          routeSource: modelResult.routeSource,
        },
        usage: modelResult.usage,
        latencyMs: modelResult.latencyMs,
        logId,
      };
    } catch (error) {
      const errMessage = error instanceof Error ? error.message : String(error);
      let attemptedProviderId: string | undefined;
      let attemptedModelId: string | undefined;
      try {
        const route = this.modelRouter.resolveRoute(
          contactRecord.contact,
          params.override,
        );
        attemptedProviderId = route.providerId;
        attemptedModelId = route.modelId;
      } catch {
        // Routing itself failed
      }

      this.logsRepo.insertReplyLog({
        platform: effectiveSnapshot.platform,
        threadId: effectiveSnapshot.threadId,
        threadTitle: effectiveSnapshot.threadTitle,
        latestMessageId: latestMessage?.id,
        latestMessageText: latestMessage?.text,
        triggerSource: params.triggerSource,
        safetyAllowed: true,
        safetyAction: safety.effectiveAction,
        safetyReason: safety.reason,
        executeAction: "block",
        providerId: attemptedProviderId,
        modelId: attemptedModelId,
        errorMessage: errMessage,
      });

      if (error instanceof ModelRoutingError) {
        throw new BadRequestError(errMessage);
      }
      throw error;
    }
  }

  listLogs(filter: {
    platform?: string;
    threadId?: string;
    limit?: number;
  }): ReplyLogEntry[] {
    return this.logsRepo.listReplyLogs(filter);
  }

  close(): void {
    this.db.close();
  }
}
