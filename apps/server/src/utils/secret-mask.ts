export interface MaskedSecretInfo {
  hasApiKey: boolean;
  apiKeyMasked?: string;
}

/**
 * Masks an API key so plaintext secrets are never exposed in HTTP responses or logs.
 */
export function maskApiKey(apiKey: string | null | undefined): MaskedSecretInfo {
  const trimmed = apiKey?.trim();
  if (!trimmed) {
    return { hasApiKey: false };
  }

  if (trimmed.length <= 8) {
    return {
      hasApiKey: true,
      apiKeyMasked: "****",
    };
  }

  return {
    hasApiKey: true,
    apiKeyMasked: `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`,
  };
}
