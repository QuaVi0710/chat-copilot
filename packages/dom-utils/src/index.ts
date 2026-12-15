export {
  queryAllWithStrategy,
  queryFirstWithStrategy,
} from "./selectors.js";
export type {
  SelectorListMatchResult,
  SelectorMatchResult,
  SelectorStrategy,
} from "./selectors.js";

export {
  insertTextIntoComposer,
  readComposerText,
  triggerComposerSend,
} from "./composer.js";
export type { ComposerInsertResult } from "./composer.js";

export {
  BaseDomChatAdapter,
  createDeterministicMessageId,
} from "./base-dom-adapter.js";
export type { DomChatAdapterDependencies } from "./base-dom-adapter.js";
