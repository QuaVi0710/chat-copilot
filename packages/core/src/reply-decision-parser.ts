import { ReplyDecision, ReplyDecisionSchema } from "./models.js";

export class ReplyDecisionParseError extends Error {
  readonly rawText: string;

  constructor(message: string, rawText: string, cause?: unknown) {
    super(message, { cause });
    this.name = "ReplyDecisionParseError";
    this.rawText = rawText;
  }
}

function extractJsonCandidate(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new ReplyDecisionParseError("LLM returned an empty response", rawText);
  }

  const fenceMatch = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```\s*$/i.exec(trimmed);
  if (fenceMatch && fenceMatch[1] !== undefined) {
    return fenceMatch[1].trim();
  }

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return trimmed;
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return trimmed;
}

/**
 * Extracts and strictly validates an LLM JSON output against ReplyDecisionSchema.
 */
export function parseReplyDecision(rawText: string): ReplyDecision {
  const candidate = extractJsonCandidate(rawText);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(candidate);
  } catch (error) {
    throw new ReplyDecisionParseError(
      "Failed to parse LLM output as JSON",
      rawText,
      error,
    );
  }

  const validated = ReplyDecisionSchema.safeParse(parsedJson);
  if (!validated.success) {
    const details = validated.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new ReplyDecisionParseError(
      `LLM output failed ReplyDecision schema validation: ${details}`,
      rawText,
      validated.error,
    );
  }

  return validated.data;
}
