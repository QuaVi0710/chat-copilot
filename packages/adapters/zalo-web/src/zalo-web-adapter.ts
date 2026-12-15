import {
  ActiveThreadInfo,
  AdapterActionOptions,
  AdapterActionResult,
  MessageDirection,
  NormalizedMessage,
} from "@chat-copilot/core";
import {
  BaseDomChatAdapter,
  createDeterministicMessageId,
  DomChatAdapterDependencies,
  queryAllWithStrategy,
  queryFirstWithStrategy,
} from "@chat-copilot/dom-utils";
import {
  ZALO_OUTGOING_CLASS_CUES,
  ZALO_SELECTORS,
  ZALO_SELF_SENDER_LABELS,
  ZaloSelectorConfig,
} from "./selectors.js";

export interface ZaloWebAdapterOptions
  extends Omit<DomChatAdapterDependencies, "platformId"> {
  selectors?: ZaloSelectorConfig;
}

function slugifyTitle(title: string): string {
  const normalized = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "unknown-thread";
}

function hasOutgoingAlignmentStyle(element: Element): boolean {
  const alignAttr = element.getAttribute("data-align")?.toLowerCase();
  if (alignAttr === "right" || alignAttr === "end") {
    return true;
  }

  const inlineStyle = (element.getAttribute("style") ?? "").toLowerCase();
  if (
    inlineStyle.includes("flex-end") ||
    inlineStyle.includes("margin-left: auto") ||
    inlineStyle.includes("margin-left:auto")
  ) {
    return true;
  }

  const win = element.ownerDocument.defaultView;
  if (win && typeof win.getComputedStyle === "function") {
    try {
      const computed = win.getComputedStyle(element);
      if (
        computed.alignSelf === "flex-end" ||
        computed.justifyContent === "flex-end"
      ) {
        return true;
      }
    } catch {
      // Ignore computed style failures on detached elements
    }
  }

  return false;
}

/**
 * Chrome Extension DOM adapter for Zalo Web (`https://chat.zalo.me/*`).
 */
export class ZaloWebAdapter extends BaseDomChatAdapter {
  private readonly selectors: ZaloSelectorConfig;

  constructor(options: ZaloWebAdapterOptions = {}) {
    super({
      ...options,
      platformId: "zalo-web",
    });
    this.selectors = options.selectors ?? ZALO_SELECTORS;
  }

  protected extractActiveThread(): ActiveThreadInfo | null {
    const titleMatch = queryFirstWithStrategy(
      this.doc,
      this.selectors.threadHeaderTitle,
    );
    const threadTitle = titleMatch?.element.textContent?.trim() ?? "";

    const headerUidEl = queryFirstWithStrategy(
      this.doc,
      this.selectors.activeHeaderThreadUid,
    )?.element;
    const headerUid = headerUidEl?.getAttribute("data-ava-uid");

    const activeSidebar = queryFirstWithStrategy(
      this.doc,
      this.selectors.activeThreadItem,
    );
    const headerContainer = queryFirstWithStrategy(
      this.doc,
      this.selectors.threadHeaderContainer,
    );

    const activeEl = activeSidebar?.element;
    const animParent = activeEl?.closest?.("[anim-data-id]");
    const attrThreadId =
      headerUid ??
      activeEl?.getAttribute("anim-data-id") ??
      animParent?.getAttribute("anim-data-id") ??
      activeEl?.getAttribute("data-id") ??
      activeEl?.getAttribute("data-conv-id") ??
      headerContainer?.element.getAttribute("data-thread-id") ??
      headerContainer?.element.getAttribute("data-conversation-id");

    const threadId =
      attrThreadId?.trim() ||
      (threadTitle ? `zalo-${slugifyTitle(threadTitle)}` : "");

    if (!threadId) {
      return null;
    }

    const effectiveTitle = threadTitle || `Zalo ${threadId}`;
    const isGroup = this.detectIsGroup(headerContainer?.element ?? null);

    return {
      platform: this.platformId,
      threadId,
      threadTitle: effectiveTitle,
      isGroup,
      participants: effectiveTitle ? [effectiveTitle] : [],
    };
  }

  protected extractMessages(
    thread: ActiveThreadInfo,
    limit: number,
  ): NormalizedMessage[] {
    const containerMatch = queryFirstWithStrategy(
      this.doc,
      this.selectors.messageListContainer,
    );
    const searchRoot: ParentNode = containerMatch?.element ?? this.doc;
    const rowMatches = queryAllWithStrategy(searchRoot, this.selectors.messageRow);

    const parsed: NormalizedMessage[] = [];
    const baseTs = this.now();

    rowMatches.elements.forEach((rowEl, idx) => {
      const direction = this.classifyDirection(rowEl);
      const senderName = this.extractSenderName(rowEl, direction, thread.threadTitle);
      const text = this.extractRowMessageText(rowEl, senderName);
      const attachmentSummary = this.extractAttachmentSummary(rowEl, text);

      if (!text && !attachmentSummary) {
        return;
      }

      const explicitId =
        rowEl.getAttribute("data-id") ??
        rowEl.getAttribute("data-message-id") ??
        rowEl.getAttribute("id") ??
        rowEl.querySelector("[data-qid]")?.getAttribute("data-qid") ??
        rowEl.querySelector('[id^="bb_msg_id_"]')?.getAttribute("id") ??
        rowEl.querySelector('[id^="message-frame_"]')?.getAttribute("id");

      const id =
        explicitId?.trim() ||
        createDeterministicMessageId(
          this.platformId,
          thread.threadId,
          direction,
          senderName,
          text || attachmentSummary || "",
          idx,
        );

      const rawTs = rowEl.getAttribute("data-timestamp");
      const numericTs = rawTs ? Number(rawTs) : NaN;
      const timestamp = Number.isFinite(numericTs) && numericTs >= 0
        ? Math.trunc(numericTs)
        : baseTs + idx;

      const safe = this.parseSafeMessage({
        id,
        platform: this.platformId,
        threadId: thread.threadId,
        direction,
        senderName,
        text,
        timestamp,
        hasAttachments: Boolean(attachmentSummary),
        attachmentSummary,
      });

      if (safe) {
        parsed.push(safe);
      }
    });

    return parsed.slice(-limit);
  }

  override async insertDraft(
    text: string,
    options?: AdapterActionOptions,
  ): Promise<AdapterActionResult> {
    this.activateComposerForInput();
    return super.insertDraft(text, options);
  }

  override async sendMessage(
    text: string,
    options?: AdapterActionOptions,
  ): Promise<AdapterActionResult> {
    this.activateComposerForInput();
    return super.sendMessage(text, options);
  }

  private activateComposerForInput(): void {
    const composer = this.findComposerElement();
    if (!composer) return;
    // Zalo Web keeps #richInput at contenteditable="false" until clicked/focused.
    composer.click();
    composer.focus();
    if (composer.getAttribute("contenteditable") === "false") {
      composer.setAttribute("contenteditable", "true");
    }
  }

  protected findComposerElement(): HTMLElement | null {
    return (
      queryFirstWithStrategy<HTMLElement>(this.doc, this.selectors.composer)?.element ??
      null
    );
  }

  protected findSendButtonElement(): HTMLElement | null {
    return (
      queryFirstWithStrategy<HTMLElement>(this.doc, this.selectors.sendButton)
        ?.element ?? null
    );
  }

  private detectIsGroup(headerEl: Element | null): boolean {
    if (headerEl?.getAttribute("data-is-group") === "true") {
      return true;
    }
    if (this.doc.querySelector('[data-testid="group-member-count"], .group-member-count')) {
      return true;
    }
    return false;
  }

  private classifyDirection(rowEl: Element): MessageDirection {
    const dataDir = rowEl.getAttribute("data-direction")?.toLowerCase();
    if (dataDir === "outgoing" || dataDir === "incoming") {
      return dataDir;
    }

    if (
      rowEl.getAttribute("data-is-me") === "true" ||
      rowEl.getAttribute("data-own") === "true" ||
      rowEl.getAttribute("data-sender") === "self"
    ) {
      return "outgoing";
    }

    for (const cls of ZALO_OUTGOING_CLASS_CUES) {
      if (rowEl.classList.contains(cls)) {
        return "outgoing";
      }
    }

    if (rowEl.querySelector('.me, [data-id^="div_SentMsg_"]')) {
      return "outgoing";
    }

    const senderMatch = queryFirstWithStrategy(rowEl, this.selectors.messageSenderName);
    const senderLabel = senderMatch?.element.textContent?.trim().toLowerCase() ?? "";
    if (
      senderLabel &&
      ZALO_SELF_SENDER_LABELS.some((selfLabel) => senderLabel === selfLabel)
    ) {
      return "outgoing";
    }

    if (hasOutgoingAlignmentStyle(rowEl)) {
      return "outgoing";
    }

    return "incoming";
  }

  private extractSenderName(
    rowEl: Element,
    direction: MessageDirection,
    fallbackThreadTitle: string,
  ): string {
    if (direction === "outgoing") {
      return "Bạn";
    }

    const senderMatch = queryFirstWithStrategy(rowEl, this.selectors.messageSenderName);
    const senderLabel = senderMatch?.element.textContent?.trim();
    if (senderLabel) {
      return senderLabel;
    }

    return fallbackThreadTitle;
  }

  private extractRowMessageText(rowEl: Element, senderName: string): string {
    const textMatch = queryFirstWithStrategy(rowEl, this.selectors.messageText);
    const candidate = textMatch?.element.textContent?.trim() ?? "";
    if (candidate && candidate !== senderName) {
      return candidate;
    }

    const allMatches = queryAllWithStrategy(rowEl, this.selectors.messageText);
    return allMatches.elements
      .map((el) => el.textContent?.trim() ?? "")
      .filter((t) => t.length > 0 && t !== senderName)
      .join(" ")
      .trim();
  }

  private extractAttachmentSummary(rowEl: Element, text: string): string | undefined {
    if (text.length > 0) {
      return undefined;
    }
    const stickerOrImg = rowEl.querySelector("img[alt], .sticker-item, video, audio");
    if (!stickerOrImg) {
      return undefined;
    }
    const alt = stickerOrImg.getAttribute("alt")?.trim();
    if (alt) {
      return alt;
    }
    if (stickerOrImg.classList.contains("sticker-item")) {
      return "Sticker Zalo";
    }
    return "Hình ảnh / phương tiện";
  }
}
