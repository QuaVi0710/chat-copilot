export {
  GlobalLLMSettingsSchema,
  ModelOverrideSchema,
  PROVIDER_PRESETS,
  ProviderConfigSchema,
  ProviderTypeSchema,
} from "./config.js";
export type {
  GlobalLLMSettings,
  ModelOverride,
  ProviderConfig,
  ProviderType,
} from "./config.js";

export { LLMProviderError, ModelRoutingError } from "./errors.js";

export { OpenAICompatibleProvider } from "./providers/openai-compatible.js";
export type { OpenAICompatibleProviderOptions } from "./providers/openai-compatible.js";

export { GeminiProvider } from "./providers/gemini.js";
export type { GeminiProviderOptions } from "./providers/gemini.js";

export { AnthropicProvider } from "./providers/anthropic.js";
export type { AnthropicProviderOptions } from "./providers/anthropic.js";

export { createLLMProvider } from "./provider-factory.js";

export { ModelRouter } from "./model-router.js";
export type {
  ModelRouterConfig,
  ModelRouterGenerateInput,
  ModelRouterGenerateResult,
  ProviderModelsSnapshot,
  RegisteredProviderEntry,
  ResolvedModelRoute,
  RouteSource,
} from "./model-router.js";
