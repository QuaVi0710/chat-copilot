import { LLMProvider } from "@chat-copilot/core";
import { ProviderConfig, ProviderConfigSchema } from "./config.js";
import { AnthropicProvider } from "./providers/anthropic.js";
import { GeminiProvider } from "./providers/gemini.js";
import { OpenAICompatibleProvider } from "./providers/openai-compatible.js";

/**
 * Instantiates a concrete LLMProvider adapter from a validated ProviderConfig.
 */
export function createLLMProvider(
  rawConfig: ProviderConfig,
  fetchFn?: typeof fetch,
): LLMProvider {
  const config = ProviderConfigSchema.parse(rawConfig);

  switch (config.type) {
    case "openai-compatible":
      return new OpenAICompatibleProvider({
        id: config.id,
        displayName: config.displayName,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        requireApiKey: config.requireApiKey,
        headers: config.headers,
        supportsJsonMode: config.supportsJsonMode,
        fallbackModels: config.fallbackModels,
        fetchFn,
      });
    case "gemini":
      return new GeminiProvider({
        id: config.id,
        displayName: config.displayName,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        requireApiKey: config.requireApiKey,
        headers: config.headers,
        fetchFn,
      });
    case "anthropic":
      return new AnthropicProvider({
        id: config.id,
        displayName: config.displayName,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        requireApiKey: config.requireApiKey,
        headers: config.headers,
        fallbackModels: config.fallbackModels,
        fetchFn,
      });
  }
}
