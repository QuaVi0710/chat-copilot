export {
  buildThreadKey,
  ContactProfileSchema,
  createDefaultContactProfile,
  KNOWN_PLATFORM_IDS,
  MessageDirectionSchema,
  NormalizedMessageSchema,
  PlatformIdSchema,
  ReplyDecisionSchema,
  ReplyModeSchema,
  ThreadSnapshotSchema,
} from "./models.js";
export type {
  ContactProfile,
  KnownPlatformId,
  MessageDirection,
  NormalizedMessage,
  PlatformId,
  ReplyDecision,
  ReplyMode,
  ThreadSnapshot,
} from "./models.js";

export { ActiveThreadInfoSchema } from "./ports.js";
export type {
  ActiveThreadInfo,
  AdapterActionOptions,
  AdapterActionResult,
  BuiltPrompt,
  ChatPlatformAdapter,
  LLMGenerateRequest,
  LLMGenerateResponse,
  LLMModelInfo,
  LLMProvider,
  LLMUsage,
  NewMessageCallback,
  ThreadChangeCallback,
  Unsubscribe,
} from "./ports.js";

export { parseReplyDecision, ReplyDecisionParseError } from "./reply-decision-parser.js";

export { DEFAULT_DEBOUNCE_WINDOW_MS, MessageDebouncer } from "./message-debouncer.js";
export type {
  DebouncedMessageBatch,
  EnqueueResult,
  MessageDebouncerConfig,
} from "./message-debouncer.js";

export { PromptBuilder } from "./prompt-builder.js";
export type { PromptBuildInput, PromptBuilderConfig } from "./prompt-builder.js";

export { SafetyGuard } from "./safety-guard.js";
export type {
  DecisionExecutionResult,
  SafetyAction,
  SafetyBlockedReason,
  SafetyEvaluation,
  SafetyEvaluationInput,
  SafetyGuardConfig,
} from "./safety-guard.js";
