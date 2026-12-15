import { SelectorStrategy } from "@chat-copilot/dom-utils";

/**
 * Multi-strategy DOM selector configuration for Zalo Web (`https://chat.zalo.me/*`).
 *
 * NOTE FOR MAINTAINERS (VERIFY AGAINST LIVE BROWSER DOM):
 * Zalo Web updates React component IDs and class names periodically while keeping
 * its URL at `https://chat.zalo.me/` during SPA thread switches.
 *
 * Selectors requiring periodic live DOM verification:
 * - `activeThreadItem`: verify selected sidebar conversation item attribute (`aria-selected`, `.selected`, `data-id`).
 * - `threadHeaderTitle`: verify `#header .header-title` vs `[data-testid="conversation-title"]`.
 * - `messageListContainer`: verify `#messageViewContainer` scroll container in current Zalo Web build.
 * - `messageRow`: verify `.chat-item` / `[data-id^="msg-"]` and `.me` class on outgoing bubbles.
 * - `composer`: verify `#richInput` / `#input_line_0` `contenteditable="true"` editor structure.
 * - `sendButton`: verify `#send-btn` or localized `aria-label="Gửi"` / `title="Gửi"`.
 */
export interface ZaloSelectorConfig {
  activeHeaderThreadUid: readonly SelectorStrategy[];
  activeThreadItem: readonly SelectorStrategy[];
  threadHeaderTitle: readonly SelectorStrategy[];
  threadHeaderContainer: readonly SelectorStrategy[];
  messageListContainer: readonly SelectorStrategy[];
  messageRow: readonly SelectorStrategy[];
  messageText: readonly SelectorStrategy[];
  messageSenderName: readonly SelectorStrategy[];
  composer: readonly SelectorStrategy[];
  sendButton: readonly SelectorStrategy[];
}

export const ZALO_SELECTORS: ZaloSelectorConfig = {
  activeHeaderThreadUid: [
    {
      name: "zalo-header-avatar-uid",
      selector: "#ava_chat_box_view img[data-ava-uid], #header [data-ava-uid]",
      note: "Always mounted in #header even when ReactVirtualized sidebar is scrolled.",
    },
  ],
  activeThreadItem: [
    {
      name: "zalo-selected-msg-item",
      selector:
        '.msg-item:has(.conv-item.selected)[anim-data-id], [data-id][aria-selected="true"], [role="listitem"][aria-current="true"]',
      note: "Real Zalo Web stores thread ID in anim-data-id on .msg-item wrapping .conv-item.selected.",
    },
    {
      name: "selected-conv-class",
      selector: ".conv-item.selected[data-id], .conv-item.selected, .msg-item.selected[data-id]",
    },
  ],
  threadHeaderContainer: [
    {
      name: "header-id-or-conv-attr",
      selector: "#header[data-thread-id], [data-conversation-id], #header",
    },
  ],
  threadHeaderTitle: [
    {
      name: "zalo-header-title",
      selector: '#header .header-title, header [data-testid="conversation-title"]',
      note: "Verify header title selector on live chat.zalo.me.",
    },
    {
      name: "main-header-heading",
      selector: '[role="main"] header [role="heading"], main header h1, main header h2',
    },
    {
      name: "aria-thread-header",
      selector: '[aria-label*="Thông tin cuộc trò chuyện" i], #header .title, .chat-header .title',
    },
    {
      name: "header-text-fallback",
      selector: '#header span[dir="auto"], #header [title]',
    },
  ],
  messageListContainer: [
    {
      name: "zalo-message-view-container",
      selector: '#messageViewContainer, [data-testid="message-list"]',
      note: "Verify message scroll viewport ID on live chat.zalo.me.",
    },
    {
      name: "aria-message-log",
      selector:
        '[role="main"] [role="log"], main [role="log"], [aria-label*="Danh sách tin nhắn" i]',
    },
    {
      name: "chat-content-fallback",
      selector: "#chatView .chat-content, main",
    },
  ],
  messageRow: [
    {
      name: "zalo-chat-item",
      selector: '#messageViewScroll .chat-item, .chat-item, [data-id^="msg-"], [data-message-id]',
      filter: (el) => (el.textContent?.trim().length ?? 0) > 0 || Boolean(el.querySelector('[data-id*="Sticker"], img')),
      note: "Real Zalo Web renders messages as .chat-item inside #messageViewScroll.",
    },
    {
      name: "role-listitem-row",
      selector: '[role="listitem"], [role="row"]',
      filter: (el) => (el.textContent?.trim().length ?? 0) > 0,
    },
    {
      name: "class-message-fallback",
      selector: ".message-item, .chat-message",
    },
  ],
  messageText: [
    {
      name: "zalo-text-container",
      selector:
        '.text-message__container [data-component="text-container"] .text, .text-message__container .text, [data-testid="message-text"], .text-message__content, .card-text',
      note: "Real Zalo Web wraps text inside .text-message__container > ... > span.text.",
    },
    {
      name: "zalo-text-span",
      selector: "span.text, div.text",
    },
    {
      name: "dir-auto-fallback",
      selector: '[dir="auto"], p, span',
    },
  ],
  messageSenderName: [
    {
      name: "zalo-sender-name",
      selector:
        '.message-sender-name-content, [data-testid="sender-name"], .card-sender-name, .sender-name, .chat-item__sender',
      note: "Real Zalo Web uses .message-sender-name-content for group senders.",
    },
  ],
  composer: [
    {
      name: "zalo-rich-input",
      selector: "#richInput, #chat-input-content-id .rich-input, #input_line_0",
      note: "Real Zalo Web sets contenteditable='false' on #richInput until focused/clicked.",
    },
    {
      name: "aria-vietnamese-textbox",
      selector:
        '[contenteditable]:not([contenteditable="false"])[aria-label*="Nhập" i], [contenteditable]:not([contenteditable="false"])[data-placeholder*="Nhập" i], [contenteditable]:not([contenteditable="false"])[placeholder*="Nhập" i], [placeholder*="Nhập @" i]',
    },
    {
      name: "role-textbox-contenteditable",
      selector: '[role="textbox"][contenteditable]:not([contenteditable="false"])',
      filter: (el) => !el.closest('[role="search"], [class*="search" i]'),
    },
    {
      name: "chat-input-container-fallback",
      selector:
        '#chatInput [contenteditable]:not([contenteditable="false"]), #chat-input-container [contenteditable]:not([contenteditable="false"]), [class*="chat-input" i] [contenteditable]:not([contenteditable="false"]), [class*="rich-input" i] [contenteditable]:not([contenteditable="false"]), #chatView [contenteditable]:not([contenteditable="false"]), main [contenteditable]:not([contenteditable="false"]), footer [contenteditable]:not([contenteditable="false"])',
    },
    {
      name: "any-visible-editable-fallback",
      selector: '[contenteditable]:not([contenteditable="false"]), textarea',
      filter: (el) => {
        if (el.closest('[role="search"], [class*="search" i], #contact-search-input')) {
          return false;
        }
        const rect = el.getBoundingClientRect?.();
        // In live browsers (non-zero layout), ignore hidden 0x0 elements.
        if (rect && (rect.width === 0 || rect.height === 0)) {
          const isJsdomZeroLayout =
            el.ownerDocument.defaultView?.navigator.userAgent.includes("jsdom") ?? false;
          if (!isJsdomZeroLayout) {
            return false;
          }
        }
        return true;
      },
    },
  ],
  sendButton: [
    {
      name: "zalo-send-btn",
      selector:
        '[data-translate-title="STR_SEND"], [data-id="btn_Send"], [data-testid="send-button"], #send-btn, .send-msg-btn, [icon*="Send" i]',
      note: "Exact attributes prevent matching 'Gửi Sticker', 'Gửi hình ảnh', or 'Gửi nhanh biểu tượng cảm xúc'.",
    },
    {
      name: "aria-exact-title-gui",
      selector:
        '[role="button"][aria-label="Gửi" i], button[title="Gửi" i], div[title="Gửi" i], a[title="Gửi" i]',
    },
    {
      name: "send-fallback",
      selector: '[role="button"][aria-label="Send" i], button[title="Send" i], button[type="submit"]',
    },
  ],
};

export const ZALO_OUTGOING_CLASS_CUES = [
  "me",
  "card--me",
  "is-self",
  "outgoing",
] as const;

export const ZALO_SELF_SENDER_LABELS = ["bạn", "tôi", "me", "you"] as const;
