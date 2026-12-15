import {
  BuiltPrompt,
  ContactProfile,
  ContactProfileSchema,
  LLMGenerateResponse,
  LLMModelInfo,
  LLMProvider,
} from "@chat-copilot/core";
import {
  GlobalLLMSettings,
  GlobalLLMSettingsSchema,
  ModelOverride,
  ModelOverrideSchema,
  ProviderConfig,
} from "./config.js";
import { ModelRoutingError } from "./errors.js";
import { createLLMProvider } from "./provider-factory.js";

export type RouteSource = "override" | "contact" | "global";

export interface RegisteredProviderEntry {
  provider: LLMProvider;
  defaultModel?: string;
  enabled: boolean;
}

export interface ResolvedModelRoute {
  provider: LLMProvider;
  providerId: string;
  modelId: string;
  source: RouteSource;
}

export interface ProviderModelsSnapshot {
  providerId: string;
  displayName: string;
  models: LLMModelInfo[];
  error?: string;
}

export interface ModelRouterGenerateInput {
  prompt: BuiltPrompt;
  contact?: ContactProfile;
  override?: ModelOverride;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface ModelRouterGenerateResult extends LLMGenerateResponse {
  providerId: string;
  modelId: string;
  routeSource: RouteSource;
}

export interface ModelRouterConfig {
  globalSettings: GlobalLLMSettings;
  providers?: Array<{
    provider: LLMProvider;
    defaultModel?: string;
    enabled?: boolean;
  }>;
}

/**
 * Routes reply generation to the effective LLMProvider & modelId using
 * global defaults, per-contact overrides, or explicit request overrides.
 */
export class ModelRouter {
  private globalSettings: GlobalLLMSettings;
  private readonly providers = new Map<string, RegisteredProviderEntry>();

  constructor(config: ModelRouterConfig) {
    this.globalSettings = GlobalLLMSettingsSchema.parse(config.globalSettings);
    for (const item of config.providers ?? []) {
      this.registerProvider(item.provider, {
        defaultModel: item.defaultModel,
        enabled: item.enabled,
      });
    }
  }

  registerProvider(
    provider: LLMProvider,
    options: { defaultModel?: string; enabled?: boolean } = {},
  ): void {
    this.providers.set(provider.id, {
      provider,
      defaultModel: options.defaultModel,
      enabled: options.enabled ?? true,
    });
  }

  registerFromConfig(config: ProviderConfig, fetchFn?: typeof fetch): LLMProvider {
    const provider = createLLMProvider(config, fetchFn);
    this.registerProvider(provider, {
      defaultModel: config.defaultModel,
      enabled: config.enabled,
    });
    return provider;
  }

  unregisterProvider(providerId: string): boolean {
    return this.providers.delete(providerId);
  }

  getProvider(providerId: string): LLMProvider | undefined {
    return this.providers.get(providerId)?.provider;
  }

  listProviders(): Array<{ id: string; displayName: string; enabled: boolean; defaultModel?: string }> {
    return Array.from(this.providers.values()).map((entry) => ({
      id: entry.provider.id,
      displayName: entry.provider.displayName,
      enabled: entry.enabled,
      defaultModel: entry.defaultModel,
    }));
  }

  updateGlobalSettings(settings: GlobalLLMSettings): void {
    this.globalSettings = GlobalLLMSettingsSchema.parse(settings);
  }

  getGlobalSettings(): GlobalLLMSettings {
    return { ...this.globalSettings };
  }

  resolveRoute(
    rawContact?: ContactProfile,
    rawOverride?: ModelOverride,
  ): ResolvedModelRoute {
    const contact =
      rawContact !== undefined ? ContactProfileSchema.parse(rawContact) : undefined;
    const override =
      rawOverride !== undefined ? ModelOverrideSchema.parse(rawOverride) : undefined;

    const providerId =
      override?.providerId ??
      contact?.preferredProvider ??
      this.globalSettings.defaultProviderId;

    const entry = this.providers.get(providerId);
    if (!entry) {
      throw new ModelRoutingError(`LLM provider "${providerId}" is not registered`);
    }
    if (!entry.enabled) {
      throw new ModelRoutingError(`LLM provider "${providerId}" is disabled`);
    }

    let modelId: string | undefined;
    if (override?.modelId) {
      modelId = override.modelId;
    } else if (contact?.preferredModel) {
      modelId = contact.preferredModel;
    } else if (providerId === this.globalSettings.defaultProviderId) {
      modelId = this.globalSettings.defaultModelId;
    } else {
      modelId = entry.defaultModel;
    }

    if (!modelId || modelId.trim().length === 0) {
      throw new ModelRoutingError(
        `No modelId resolved for provider "${providerId}". Set preferredModel or provider defaultModel.`,
      );
    }

    const source: RouteSource =
      override?.providerId || override?.modelId
        ? "override"
        : contact?.preferredProvider || contact?.preferredModel
          ? "contact"
          : "global";

    return {
      provider: entry.provider,
      providerId,
      modelId,
      source,
    };
  }

  async listAllModels(signal?: AbortSignal): Promise<ProviderModelsSnapshot[]> {
    const enabledEntries = Array.from(this.providers.values()).filter((e) => e.enabled);
    const settled = await Promise.allSettled(
      enabledEntries.map(async (entry) => ({
        entry,
        models: await entry.provider.listModels(signal),
      })),
    );

    return settled.map((result, index) => {
      const entry = enabledEntries[index]!;
      if (result.status === "fulfilled") {
        return {
          providerId: entry.provider.id,
          displayName: entry.provider.displayName,
          models: result.value.models,
        };
      }
      const message =
        result.reason instanceof Error ? result.reason.message : String(result.reason);
      return {
        providerId: entry.provider.id,
        displayName: entry.provider.displayName,
        models: [],
        error: message,
      };
    });
  }

  async generateReply(input: ModelRouterGenerateInput): Promise<ModelRouterGenerateResult> {
    const route = this.resolveRoute(input.contact, input.override);
    const response = await route.provider.generateReply({
      model: route.modelId,
      prompt: input.prompt,
      temperature: input.temperature ?? this.globalSettings.temperature,
      maxTokens: input.maxTokens ?? this.globalSettings.maxTokens,
      signal: input.signal,
    });

    return {
      ...response,
      providerId: route.providerId,
      modelId: route.modelId,
      routeSource: route.source,
    };
  }
}
