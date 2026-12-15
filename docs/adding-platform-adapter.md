# Hướng dẫn thêm nền tảng chat mới vào `chat-copilot`

Tài liệu này hướng dẫn cách mở rộng `chat-copilot` sang một nền tảng chat web mới (ví dụ **Telegram Web**, **WhatsApp Web**, **Discord Web**) mà **không cần sửa đổi** `packages/core`, `packages/llm-router` hay `apps/server`.

---

## 1. Tại sao không cần sửa lõi?

Theo kiến trúc Ports & Adapters (xem `.agent/rules/architecture.md`):

- `PlatformIdSchema` trong `packages/core/src/models.ts` chấp nhận mọi chuỗi `kebab-case` hợp lệ (`^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`), không khóa cứng enum.
- `apps/server` lưu `platform` dạng `TEXT` trong SQLite (`contact_profiles`, `reply_logs`), tự động hỗ trợ mọi `platformId` mới ngay ở lần chạy đầu tiên.
- `packages/dom-utils` cung cấp sẵn `BaseDomChatAdapter`, `queryFirstWithStrategy`, `queryAllWithStrategy`, `insertTextIntoComposer` (`InputEvent` tương thích React/Lexical/`contenteditable`) và `triggerComposerSend`.

Nhờ vậy, để hỗ trợ một nền tảng web mới (ví dụ `telegram-web`), bạn chỉ cần:
1. Tạo **1 package adapter** trong `packages/adapters/<platform-id>`.
2. Thêm **1 dòng đăng ký** trong `apps/extension/src/content/adapter-registry.ts` (kèm khai báo URL match trong manifest Chrome Extension).

---

## 2. Bước 1: Tạo package adapter mới (`packages/adapters/telegram-web`)

`pnpm-workspace.yaml` đã khai báo sẵn `"packages/adapters/*"`, nên mọi thư mục tạo dưới `packages/adapters/` đều tự động trở thành workspace package.

Cấu trúc thư mục chuẩn:

```text
packages/adapters/telegram-web/
├── package.json
├── tsconfig.json
└── src/
    ├── selectors.ts
    ├── telegram-web-adapter.ts
    ├── index.ts
    └── __tests__/
        └── telegram-web-adapter.test.ts
```

### 2.1. `packages/adapters/telegram-web/package.json`

Chỉ phụ thuộc vào `@chat-copilot/core` và `@chat-copilot/dom-utils` (tuyệt đối không import `llm-router` hay `apps/server`):

```json
{
  "name": "@chat-copilot/adapter-telegram-web",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": {
      "development": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "tsc -b",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@chat-copilot/core": "workspace:*",
    "@chat-copilot/dom-utils": "workspace:*"
  },
  "devDependencies": {
    "jsdom": "^25.0.1",
    "@types/jsdom": "^21.1.7",
    "vitest": "^3.2.4"
  }
}
```

### 2.2. `packages/adapters/telegram-web/tsconfig.json`

```json
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": {
    "composite": true,
    "rootDir": "src",
    "outDir": "dist"
  },
  "references": [
    { "path": "../../core" },
    { "path": "../../dom-utils" }
  ],
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts"]
}
```

### 2.3. `src/selectors.ts` — Tách riêng cấu hình selector với nhiều chiến lược fallback

Mọi selector DOM **bắt buộc** đặt ở file riêng, ưu tiên theo thứ tự ổn định: `data-*` / ARIA `role` / `aria-label` / `contenteditable` / cấu trúc vùng chứa, và ghi chú rõ các selector cần đối chiếu lại trên DOM thực tế:

```ts
import { SelectorStrategy } from "@chat-copilot/dom-utils";

/**
 * NOTE FOR MAINTAINERS (VERIFY AGAINST LIVE BROWSER DOM):
 * Kiểm tra lại trên https://web.telegram.org/k/ và /a/ vì Telegram Web có 2 client (K và A).
 */
export const TELEGRAM_SELECTORS = {
  threadHeaderTitle: [
    { name: "topbar-title", selector: ".chat-info .peer-title, .ChatInfo .fullName" },
    { name: "header-heading-fallback", selector: "header h1, header h2, [role='main'] h3" },
  ] satisfies readonly SelectorStrategy[],

  messageListContainer: [
    { name: "bubbles-container", selector: ".bubbles-inner, .messages-container" },
    { name: "role-log-fallback", selector: '[role="log"], main' },
  ] satisfies readonly SelectorStrategy[],

  messageRow: [
    { name: "data-mid-bubble", selector: "[data-mid], .Message[data-message-id]" },
    { name: "bubble-fallback", selector: ".bubble, .message-list-item" },
  ] satisfies readonly SelectorStrategy[],

  messageText: [
    { name: "translatable-message", selector: ".translatable-message, .text-content" },
    { name: "dir-auto-fallback", selector: '[dir="auto"]' },
  ] satisfies readonly SelectorStrategy[],

  composer: [
    {
      name: "input-message-contenteditable",
      selector: '.input-message-input[contenteditable="true"], #editable-message-text[contenteditable="true"]',
    },
    { name: "role-textbox-fallback", selector: '[role="textbox"][contenteditable="true"]' },
  ] satisfies readonly SelectorStrategy[],

  sendButton: [
    { name: "btn-send", selector: 'button.btn-send, button[aria-label*="Send" i], button[aria-label*="Gửi" i]' },
  ] satisfies readonly SelectorStrategy[],
} as const;
```

### 2.4. `src/telegram-web-adapter.ts` — Kế thừa `BaseDomChatAdapter`

`BaseDomChatAdapter` đã xử lý sẵn `MutationObserver`, phát hiện chuyển thread SPA, theo dõi `isUserTyping()`, chèn text kích hoạt `InputEvent` (không tự nhấn Enter), và guard `expectedThreadId`. Bạn chỉ cần cài đặt phần đặc thù của nền tảng:

```ts
import { ActiveThreadInfo, MessageDirection, NormalizedMessage } from "@chat-copilot/core";
import {
  BaseDomChatAdapter,
  createDeterministicMessageId,
  DomChatAdapterDependencies,
  queryAllWithStrategy,
  queryFirstWithStrategy,
} from "@chat-copilot/dom-utils";
import { TELEGRAM_SELECTORS } from "./selectors.js";

export class TelegramWebAdapter extends BaseDomChatAdapter {
  constructor(options: Omit<DomChatAdapterDependencies, "platformId"> = {}) {
    super({ ...options, platformId: "telegram-web" });
  }

  protected extractActiveThread(): ActiveThreadInfo | null {
    const titleEl = queryFirstWithStrategy(this.doc, TELEGRAM_SELECTORS.threadHeaderTitle)?.element;
    const threadTitle = titleEl?.textContent?.trim() ?? "";
    const hashId = this.doc.location?.hash.replace(/^#/, "").trim();
    const threadId = hashId || (threadTitle ? `tg-${threadTitle.toLowerCase().replace(/\s+/g, "-")}` : "");

    if (!threadId) return null;
    return {
      platform: this.platformId,
      threadId,
      threadTitle: threadTitle || threadId,
      isGroup: false,
      participants: threadTitle ? [threadTitle] : [],
    };
  }

  protected extractMessages(thread: ActiveThreadInfo, limit: number): NormalizedMessage[] {
    const container =
      queryFirstWithStrategy(this.doc, TELEGRAM_SELECTORS.messageListContainer)?.element ?? this.doc;
    const rows = queryAllWithStrategy(container, TELEGRAM_SELECTORS.messageRow).elements;

    const messages: NormalizedMessage[] = [];
    rows.forEach((rowEl, idx) => {
      const direction: MessageDirection =
        rowEl.classList.contains("is-out") || rowEl.classList.contains("own")
          ? "outgoing"
          : "incoming";
      const text =
        queryFirstWithStrategy(rowEl, TELEGRAM_SELECTORS.messageText)?.element.textContent?.trim() ?? "";
      if (!text) return;

      const id =
        rowEl.getAttribute("data-mid") ??
        rowEl.getAttribute("data-message-id") ??
        createDeterministicMessageId(this.platformId, thread.threadId, direction, thread.threadTitle, text, idx);

      const safe = this.parseSafeMessage({
        id,
        platform: this.platformId,
        threadId: thread.threadId,
        direction,
        senderName: direction === "outgoing" ? "Bạn" : thread.threadTitle,
        text,
        timestamp: this.now() + idx,
      });
      if (safe) messages.push(safe);
    });

    return messages.slice(-limit);
  }

  protected findComposerElement(): HTMLElement | null {
    return queryFirstWithStrategy<HTMLElement>(this.doc, TELEGRAM_SELECTORS.composer)?.element ?? null;
  }

  protected findSendButtonElement(): HTMLElement | null {
    return queryFirstWithStrategy<HTMLElement>(this.doc, TELEGRAM_SELECTORS.sendButton)?.element ?? null;
  }
}
```

### 2.5. `src/index.ts`

```ts
export { TelegramWebAdapter } from "./telegram-web-adapter.js";
export { TELEGRAM_SELECTORS } from "./selectors.js";
```

---

## 3. Bước 2: Thêm 1 dòng đăng ký trong Extension

1. Khai báo dependency trong `apps/extension/package.json` và chạy `pnpm install`:

   ```json
   "@chat-copilot/adapter-telegram-web": "workspace:*"
   ```

2. Thêm **1 dòng (1 entry)** vào `PLATFORM_ADAPTER_REGISTRY` trong `apps/extension/src/content/adapter-registry.ts`:

   ```ts
   import { TelegramWebAdapter } from "@chat-copilot/adapter-telegram-web";
   // ...
   export const PLATFORM_ADAPTER_REGISTRY: readonly PlatformAdapterRegistration[] = [
     {
       platformId: "messenger-web",
       matchesUrl: (url) =>
         url.hostname === "www.messenger.com" ||
         (url.hostname === "www.facebook.com" && url.pathname.startsWith("/messages")),
       createAdapter: () => new MessengerWebAdapter(),
     },
     {
       platformId: "zalo-web",
       matchesUrl: (url) => url.hostname === "chat.zalo.me",
       createAdapter: () => new ZaloWebAdapter(),
     },
     // 1 dòng đăng ký cho nền tảng mới:
     { platformId: "telegram-web", matchesUrl: (url) => url.hostname === "web.telegram.org", createAdapter: () => new TelegramWebAdapter() },
   ];
   ```

3. Bổ sung quyền host và URL match trong `apps/extension/public/manifest.json` để Chrome inject `content.js` vào domain mới:

   - `host_permissions`: thêm `"https://web.telegram.org/*"`
   - `content_scripts[0].matches`: thêm `"https://web.telegram.org/*"`

4. *(Tùy chọn cho dev path / project references)*: thêm `{ "path": "packages/adapters/telegram-web" }` vào root `tsconfig.json` (và alias trong `apps/extension/tsconfig.json`, `apps/extension/vite.content.config.ts`, `vitest.config.ts` nếu muốn resolve trực tiếp source `.ts` thay vì bản build `dist/`).

---

## 4. Bước 3: Viết test và kiểm tra trước khi hoàn tất

Mỗi adapter mới phải có test thật (ví dụ dùng `jsdom`, không dùng assertion giả) kiểm chứng đủ các hành vi của `ChatPlatformAdapter`:

1. `getActiveThread()` trích xuất đúng `platformId`, `threadId`, `threadTitle`.
2. `readRecentMessages(limit)` phân biệt chính xác `incoming` và `outgoing`, tôn trọng giới hạn `limit`.
3. `subscribeMessages()` phát sự kiện khi DOM có tin nhắn mới mà không lặp lại tin cũ.
4. `insertDraft(text, { expectedThreadId })` chèn đúng văn bản vào `contenteditable`/composer, kích hoạt `beforeinput` + `input` (`InputEvent`), **không** tự nhấn Enter hay bấm nút Gửi, và từ chối nếu sai `expectedThreadId`.
5. `sendMessage(text, { expectedThreadId })` gửi tin qua nút gửi hoặc fallback Enter.
6. `isUserTyping()` phát hiện đúng khi người dùng đang focus/gõ trong ô nhập.

Chạy kiểm tra toàn monorepo:

```powershell
pnpm build
pnpm typecheck
pnpm test
```

### Checklist tuân thủ nguyên tắc

- [ ] Không dùng headless browser, không đọc cookie, không gọi API nội bộ không chính thức của nền tảng chat.
- [ ] Không sửa `packages/core`, `packages/llm-router`, hoặc `apps/server`.
- [ ] Không chứa LLM API key hay gọi thẳng endpoint LLM từ adapter/extension.
- [ ] Toàn bộ selector đặt trong `src/selectors.ts` kèm fallback và ghi chú kiểm tra DOM thực tế.
- [ ] Tuân thủ chế độ mặc định `draft`; `insertDraft` không tự gửi tin nhắn.
