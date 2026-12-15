import { z } from "zod";
import { LLMProviderError } from "../errors.js";

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

export function assertApiKeyPresent(
  providerId: string,
  apiKey: string | undefined,
  required: boolean,
): string | undefined {
  const trimmed = apiKey?.trim();
  if (required && (!trimmed || trimmed.length === 0)) {
    throw new LLMProviderError(providerId, `API key is required for provider "${providerId}"`);
  }
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export async function fetchJsonWithValidation<T>(params: {
  providerId: string;
  url: string;
  init: RequestInit;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  fetchFn?: typeof fetch;
}): Promise<T> {
  const fetchImpl = params.fetchFn ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(params.url, params.init);
  } catch (error) {
    throw new LLMProviderError(
      params.providerId,
      `Network error calling provider "${params.providerId}"`,
      { retryable: true, cause: error },
    );
  }

  const rawBody = await response.text();

  if (!response.ok) {
    const preview = rawBody.slice(0, 300).replace(/\s+/g, " ").trim();
    throw new LLMProviderError(
      params.providerId,
      `Provider "${params.providerId}" responded with HTTP ${response.status}${preview ? `: ${preview}` : ""}`,
      {
        statusCode: response.status,
        retryable: isRetryableHttpStatus(response.status),
      },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch (error) {
    throw new LLMProviderError(
      params.providerId,
      `Provider "${params.providerId}" returned invalid JSON response`,
      { statusCode: response.status, cause: error },
    );
  }

  const validated = params.schema.safeParse(parsed);
  if (!validated.success) {
    const details = validated.error.issues
      .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
      .join("; ");
    throw new LLMProviderError(
      params.providerId,
      `Provider "${params.providerId}" response shape mismatch: ${details}`,
      { statusCode: response.status, cause: validated.error },
    );
  }

  return validated.data;
}
