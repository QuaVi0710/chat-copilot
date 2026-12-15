import { SelectorStrategy } from "@chat-copilot/dom-utils";

function isInMessengerSidebar(el: Element): boolean {
  if (
    el.closest(
      '[role="navigation"], [aria-label="Đoạn chat" i], [aria-label="Chats" i], [aria-label*="Thread list" i], [aria-label*="Danh sách đoạn chat" i]',
    )
  ) {
    return true;
  }
  return false;
}

function isConversationMessageGrid(el: Element): boolean {
  if (isInMessengerSidebar(el)) {
    return false;
  }
  const aria = (el.getAttribute("aria-label") ?? "").toLowerCase();
  if (aria === "đoạn chat" || aria === "chats" || aria.includes("thread list")) {
    return false;
  }
  return true;
}

/**
 * Multi-strategy DOM selector configuration for Facebook Messenger Web
 * (`https://www.messenger.com/*` and `https://www.facebook.com/messages/*`).
 *
 * NOTE FOR MAINTAINERS (VERIFY AGAINST LIVE BROWSER DOM):
 * Facebook/Messenger obfuscates CSS class names frequently across deployments.
 * Keep selectors anchored on ARIA roles, localized aria-labels (EN + VI),
 * contenteditable/Lexical attributes, and container structure rather than
 * generated class hashes.
 */
export interface MessengerSelectorConfig {
  threadHeaderTitle: readonly SelectorStrategy[];
  activeThreadLinkFallback: readonly SelectorStrategy[];
  messageListContainer: readonly SelectorStrategy[];
  messageRow: readonly SelectorStrategy[];
  messageText: readonly SelectorStrategy[];
  messageSenderLabel: readonly SelectorStrategy[];
  composer: readonly SelectorStrategy[];
  sendButton: readonly SelectorStrategy[];
}

export const MESSENGER_SELECTORS: MessengerSelectorConfig = {
  threadHeaderTitle: [
    {
      name: "main-header-heading",
      selector: '[role="main"] header h1, [role="main"] header h2',
      filter: (el) => {
        if (isInMessengerSidebar(el)) return false;
        const t = el.textContent?.trim().toLowerCase() ?? "";
        return t.length > 0 && t !== "đoạn chat" && t !== "chats";
      },
      note: "Verify in live Messenger top conversation header.",
    },
    {
      name: "banner-link-heading",
      selector: '[role="main"] [role="banner"] a[role="link"] span[dir="auto"]',
      filter: (el) => !isInMessengerSidebar(el),
      note: "Used on Facebook /messages embedded layout.",
    },
    {
      name: "aria-conversation-heading",
      selector:
        '[aria-label*="Tin nhắn trong cuộc trò chuyện" i] h1, [aria-label*="Messages in conversation" i] h1, [aria-label*="Conversation" i] h1, [aria-label*="Cuộc trò chuyện" i] h1, [aria-label*="Thread" i] h2',
      filter: (el) => !isInMessengerSidebar(el),
      note: "Covers localized EN/VI accessible region labels.",
    },
    {
      name: "main-non-sidebar-heading",
      selector: '[role="main"] h1, [role="main"] h2, [role="main"] h3 span[dir="auto"]',
      filter: (el) => {
        if (isInMessengerSidebar(el)) return false;
        const t = el.textContent?.trim().toLowerCase() ?? "";
        return t.length > 0 && t !== "đoạn chat" && t !== "chats";
      },
    },
  ],
  activeThreadLinkFallback: [
    {
      name: "selected-thread-link",
      selector:
        '[role="navigation"] [role="row"][aria-selected="true"] a[href*="/t/"], [role="grid"] [aria-selected="true"] a[href*="/t/"], [aria-current="page"][href*="/t/"]',
      note: "Verify left thread list selected item attribute on live Messenger.",
    },
  ],
  messageListContainer: [
    {
      name: "aria-messages-grid",
      selector:
        '[role="main"] [role="grid"][aria-label*="Tin nhắn" i], [role="main"] [role="grid"][aria-label*="Messages" i]',
      filter: isConversationMessageGrid,
      note: "Verify exact aria-label on live Messenger message pane.",
    },
    {
      name: "main-role-log",
      selector: '[role="main"] [role="log"]',
      filter: isConversationMessageGrid,
    },
    {
      name: "main-role-grid",
      selector: '[role="main"] [role="grid"]',
      filter: isConversationMessageGrid,
    },
    {
      name: "main-region-fallback",
      selector: '[role="main"]',
    },
  ],
  messageRow: [
    {
      name: "testid-message-row",
      selector: '[role="row"][data-testid*="message" i], [data-testid="message-row"]',
      note: "Verify data-testid presence in current Messenger build.",
    },
    {
      name: "role-row",
      selector: '[role="row"]',
      filter: (el) => {
        if (isInMessengerSidebar(el)) return false;
        const text = el.textContent?.trim() ?? "";
        return text.length > 0;
      },
    },
    {
      name: "presentation-bubble-fallback",
      selector: '[data-scope="messages_table"] [role="presentation"]',
    },
  ],
  messageText: [
    {
      name: "testid-message-text",
      selector: '[data-testid="message-text"], [data-ad-preview="message"]',
      note: "Verify data-testid on message text bubble in live DOM.",
    },
    {
      name: "presentation-dir-auto",
      selector: '[role="presentation"] [dir="auto"], div[dir="auto"][class]',
    },
    {
      name: "dir-auto-fallback",
      selector: '[dir="auto"]',
    },
  ],
  messageSenderLabel: [
    {
      name: "sr-sender-heading",
      selector: "h4, h5, [data-testid='message-sender']",
      note: "Messenger renders hidden h4/h5 headings like 'You sent' / 'Bạn đã gửi' or peer name.",
    },
  ],
  composer: [
    {
      name: "role-textbox-localized",
      selector:
        '[role="main"] [role="textbox"][contenteditable="true"][aria-label*="Message" i], [role="main"] [role="textbox"][contenteditable="true"][aria-label*="Tin nhắn" i]',
      filter: (el) => !el.closest('[role="search"]'),
      note: "Primary Lexical editor selector; verify aria-label in EN/VI UI.",
    },
    {
      name: "lexical-editor",
      selector:
        '[role="main"] div[contenteditable="true"][data-lexical-editor="true"], div[contenteditable="true"][data-lexical-editor="true"]',
      filter: (el) => !el.closest('[role="search"]'),
      note: "Verify Lexical editor attribute on live Messenger.",
    },
    {
      name: "role-textbox-contenteditable",
      selector: '[role="main"] [role="textbox"][contenteditable="true"]',
      filter: (el) => !el.closest('[role="search"]'),
    },
    {
      name: "main-contenteditable-fallback",
      selector: 'footer [contenteditable="true"], [role="main"] [contenteditable="true"]',
      filter: (el) => !el.closest('[role="search"]'),
    },
  ],
  sendButton: [
    {
      name: "aria-press-enter-send",
      selector:
        '[role="main"] [role="button"][aria-label="Nhấn Enter để gửi" i], [role="main"] [role="button"][aria-label="Press enter to send" i], [role="main"] [role="button"][aria-label="Press Enter to send" i]',
      note: "Exact match prevents clicking 'Gửi clip âm thanh' or 'Gửi lượt thích'.",
    },
    {
      name: "aria-exact-send-button",
      selector:
        '[role="main"] [role="button"][aria-label="Gửi" i], [role="main"] [role="button"][aria-label="Send" i], [role="main"] button[aria-label="Gửi" i], [role="main"] button[aria-label="Send" i]',
    },
    {
      name: "submit-fallback",
      selector: '[role="main"] button[type="submit"]',
    },
  ],
};

export const MESSENGER_OUTGOING_TEXT_CUES = [
  "you sent",
  "bạn đã gửi",
  "you:",
  "bạn:",
] as const;

export const MESSENGER_GROUP_TITLE_SEPARATORS = [",", " và ", " and "] as const;
