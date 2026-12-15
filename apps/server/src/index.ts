export {
  assertLoopbackHost,
  createServerApp,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
} from "./app.js";
export type { CreateServerAppOptions, ServerAppContext } from "./app.js";

export { ContactsRepository } from "./db/contacts-repository.js";
export type {
  ContactUpdateInput,
  StoredContactRecord,
} from "./db/contacts-repository.js";

export { openDatabase, resolveDefaultDbPath, runInTransaction } from "./db/database.js";

export { LogsRepository } from "./db/logs-repository.js";
export type { CreateReplyLogInput, ReplyLogEntry } from "./db/logs-repository.js";

export { SettingsRepository, toMaskedProviderView } from "./db/settings-repository.js";
export type {
  MaskedProviderView,
  ProviderUpsertInput,
  StoredProviderRecord,
} from "./db/settings-repository.js";

export { BadRequestError, CopilotRuntime } from "./services/copilot-runtime.js";
export type {
  CopilotRuntimeOptions,
  ProvidersViewResponse,
  SuggestReplyResult,
} from "./services/copilot-runtime.js";

export { maskApiKey } from "./utils/secret-mask.js";
export type { MaskedSecretInfo } from "./utils/secret-mask.js";
