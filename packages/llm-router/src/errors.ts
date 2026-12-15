export class LLMProviderError extends Error {
  readonly providerId: string;
  readonly statusCode: number | undefined;
  readonly retryable: boolean;

  constructor(
    providerId: string,
    message: string,
    options: { statusCode?: number; retryable?: boolean; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "LLMProviderError";
    this.providerId = providerId;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
  }
}

export class ModelRoutingError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "ModelRoutingError";
  }
}
