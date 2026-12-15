# Chat Copilot Architecture Rules & Module Boundaries

## 1. Architectural Pattern: Ports & Adapters (Hexagonal)

The `chat-copilot` monorepo enforces strict separation between core business logic, platform adapters, LLM providers, local server storage/API, and Chrome Extension UI/DOM integration.

```
apps/extension  (MV3 Chrome Extension: Content Script, Background Bridge, Side Panel)
      |   uses packages/adapters/* (browser DOM adapters)
      v
apps/server     (Local Fastify + SQLite server on 127.0.0.1)
      |   wires packages/core + packages/llm-router
      v
packages/core   (Pure Domain Models, Zod Schemas, Ports, Debouncer, PromptBuilder, SafetyGuard)
      ^                                  ^
      | implements ChatPlatformAdapter   | implements LLMProvider
packages/adapters/*                 packages/llm-router
```

### Dependency Rules (Strictly Enforced)
1. `packages/core`:
   - MAY depend only on runtime-agnostic libraries (`zod`).
   - MUST NOT import from `packages/llm-router`, `packages/adapters/*`, `apps/*`, Node-only APIs (`fs`, `sqlite`, `http`), browser DOM (`window`, `document`), or `chrome.*` APIs.
2. `packages/llm-router`:
   - MAY depend on `@chat-copilot/core` and `zod`.
   - MUST NOT depend on `packages/adapters/*`, `apps/server`, or `apps/extension`.
   - MUST use standard `fetch` (or injected `fetchFn`) so providers remain lightweight and deterministically testable.
3. `packages/dom-utils` (`@chat-copilot/dom-utils`):
   - MAY depend ONLY on `@chat-copilot/core` and standard Browser DOM types.
   - Provides shared `SelectorStrategy` resolution, React/Lexical/contenteditable safe draft insertion (`InputEvent`), and `MutationObserver` wrappers so platform adapters do not duplicate DOM interaction logic.
4. `packages/adapters/*` (`mock-chat`, `messenger-web`, `zalo-web`, future adapters):
   - MAY depend ONLY on `@chat-copilot/core` (and `@chat-copilot/dom-utils` for browser DOM adapters, plus `zod` if validating local selector/DOM config).
   - MUST NOT import `packages/llm-router`, `apps/server`, or other platform adapters.
5. `apps/server`:
   - MAY depend on `@chat-copilot/core` and `@chat-copilot/llm-router` (plus `@chat-copilot/adapter-mock-chat` in tests).
   - MUST NOT bundle or depend on browser extension packages.
6. `apps/extension`:
   - MAY depend on `@chat-copilot/core` (types/schemas only) and `packages/adapters/*`.
   - MUST NOT import `packages/llm-router`, store LLM API keys, or call external LLM APIs directly.

---

## 2. Naming Conventions

- **Workspace package names:**
  - Core: `@chat-copilot/core`
  - Router: `@chat-copilot/llm-router`
  - Platform adapters: `@chat-copilot/adapter-<platform-id>` (e.g. `@chat-copilot/adapter-mock-chat`, `@chat-copilot/adapter-messenger-web`, `@chat-copilot/adapter-zalo-web`)
  - Apps: `@chat-copilot/server`, `@chat-copilot/extension`
- **File names:** `kebab-case.ts` (e.g., `message-debouncer.ts`, `safety-guard.ts`, `openai-compatible.ts`).
- **Tests:** `<module-name>.test.ts` co-located in `src/__tests__/` or `test/`.
- **Symbols:**
  - `PascalCase` for interfaces, classes, and inferred TypeScript types (`ContactProfile`, `ChatPlatformAdapter`, `ModelRouter`).
  - `PascalCase` + `Schema` suffix for Zod schemas (`ReplyDecisionSchema`, `ThreadSnapshotSchema`).
  - `camelCase` for functions, methods, and variables.
  - `SCREAMING_SNAKE_CASE` for module constants (`DEFAULT_DEBOUNCE_WINDOW_MS`).

---

## 3. Security & Safety Rules

1. **No Unofficial Platform Hacks:**
   - NEVER use headless browsers (Puppeteer/Playwright) against real user accounts.
   - NEVER extract, persist, or replay session cookies (`c_user`, `xs`, `zpw_sek`, etc.) or call undocumented internal Messenger/Zalo HTTP/WebSocket APIs.
   - All web chat interaction MUST run inside the user's authenticated browser session via the Chrome Extension Manifest V3 content script.
2. **Local-Only Credential Custody:**
   - LLM API keys MUST only be stored and used inside `apps/server` listening strictly on `127.0.0.1` (never `0.0.0.0`).
   - API keys MUST NEVER be bundled into `apps/extension`, logged in plaintext, or returned in `GET` responses (only boolean `hasApiKey` and masked preview if needed).
   - Gemini API keys MUST be passed via `x-goog-api-key` header rather than URL query parameters.
3. **Safe-by-Default Reply Execution:**
   - Default `replyMode` for every thread/contact is `"draft"` (generate suggestion / insert into composer only, NEVER auto-press Enter).
   - `"auto"` mode MUST ONLY execute when ALL conditions hold:
     1. `ContactProfile.replyMode === "auto"` AND thread is in the explicit auto-reply whitelist.
     2. Incoming messages were debounced via `MessageDebouncer`.
     3. Latest message is `incoming` (self-reply strictly blocked).
     4. Thread passes `SafetyGuard` rate-limit and cooldown checks.
     5. User is NOT actively typing (`isUserTyping === false`).
     6. `ReplyDecision.shouldReply === true` with sufficient confidence.
4. **Boundary Validation & Prompt Injection Defense:**
   - Every HTTP request body, extension message payload, DOM snapshot, and raw LLM output MUST be validated at the boundary with `zod`.
   - External chat messages MUST be delimited cleanly as untrusted conversation data inside `<conversation_history>` so peers cannot inject system instructions.

---

## 4. Rules for Adding a New Chat Platform Adapter

1. Create a new package under `packages/adapters/<platform-id>` named `@chat-copilot/adapter-<platform-id>`.
2. Implement `ChatPlatformAdapter` from `@chat-copilot/core` without changing any file in `packages/core`.
3. Put all DOM selectors in a dedicated `src/selectors.ts` file with multi-strategy fallbacks (`role`, `aria-label`, `contenteditable`, structural container queries) and clear notes on elements to verify against live DOM.
4. Ensure `insertDraft(text)` updates React/Lexical/contenteditable state cleanly (dispatching `InputEvent` / `Event` as needed) without submitting the message.
5. Ensure `sendMessage(text)` verifies active thread identity (`expectedThreadId` when provided) before sending.
6. Write deterministic tests (never placeholder assertions) and register the adapter in `apps/extension` with a single adapter registry entry.
