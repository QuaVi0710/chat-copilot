import {
  ActiveThreadInfo,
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
  MESSENGER_OUTGOING_TEXT_CUES,
  MESSENGER_SELECTORS,
  MessengerSelectorConfig,
} from "./selectors.js";

export interface MessengerWebAdapterOptions
  extends Omit<DomChatAdapterDependencies, "platformId"> {
  selectors?: MessengerSelectorConfig;
  getLocationPathname?: () => string;
}

const THREAD_PATH_PATTERN = /\/(?:messages\/)?(?:e2ee\/)?t\/([^/?#]+)/i;

function slugifyTitle(title: string): string {
  const normalized = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "unknown-thread";
}

function isOutgoingCueText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return MESSENGER_OUTGOING_TEXT_CUES.some((cue) => lower.startsWith(cue));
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
      // Ignore computed style errors on detached nodes
    }
  }

  return false;
}

/**
 * Chrome Extension DOM adapter for Facebook Messenger Web
 * (`messenger.com` and `facebook.com/messages`).
 */
export class MessengerWebAdapter extends BaseDomChatAdapter {
  private readonly selectors: MessengerSelectorConfig;
  private readonly getLocationPathname: () => string;

  constructor(options: MessengerWebAdapterOptions = {}) {
    super({
      ...options,
      platformId: "messenger-web",
    });
    this.selectors = options.selectors ?? MESSENGER_SELECTORS;
    this.getLocationPathname =
      options.getLocationPathname ?? (() => this.doc.location?.pathname ?? "");
  }

  protected extractActiveThread(): ActiveThreadInfo | null {
    const headerMatch = queryFirstWithStrategy(
      this.doc,
      this.selectors.threadHeaderTitle,
    );
    const threadTitle = headerMatch?.element.textContent?.trim() ?? "";

    const pathname = this.getLocationPathname();
    const pathMatch = THREAD_PATH_PATTERN.exec(pathname);
    let threadId = pathMatch?.[1]?.trim() ?? "";

    if (!threadId) {
      const linkFallback = queryFirstWithStrategy<HTMLAnchorElement>(
        this.doc,
        this.selectors.activeThreadLinkFallback,
      );
      const href = linkFallback?.element.getAttribute("href") ?? "";
      const hrefMatch = THREAD_PATH_PATTERN.exec(href);
      threadId = hrefMatch?.[1]?.trim() ?? "";
    }

    if (!threadId && threadTitle) {
      threadId = `title-${slugifyTitle(threadTitle)}`;
    }

    if (!threadId) {
      return null;
    }

    const effectiveTitle = threadTitle || `Messenger ${threadId}`;
    const isGroup = this.detectIsGroup(effectiveTitle);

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
        rowEl.getAttribute("data-message-id") ??
        rowEl.getAttribute("data-id") ??
        rowEl.getAttribute("id") ??
        rowEl.querySelector("[data-message-id]")?.getAttribute("data-message-id");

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

  private detectIsGroup(title: string): boolean {
    const main = this.doc.querySelector('[role="main"]');
    if (main?.getAttribute("data-is-group") === "true") {
      return true;
    }
    return title.includes(",") || /\(\d+\)$/.test(title);
  }

  private classifyDirection(rowEl: Element): MessageDirection {
    const dataDir = rowEl.getAttribute("data-direction")?.toLowerCase();
    if (dataDir === "outgoing" || dataDir === "incoming") {
      return dataDir;
    }
    if (rowEl.getAttribute("data-is-outgoing") === "true") {
      return "outgoing";
    }

    const testId = (rowEl.getAttribute("data-testid") ?? "").toLowerCase();
    if (testId.includes("outgoing")) {
      return "outgoing";
    }
    if (testId.includes("incoming")) {
      return "incoming";
    }

    const senderMatch = queryFirstWithStrategy(
      rowEl,
      this.selectors.messageSenderLabel,
    );
    const labelText = senderMatch?.element.textContent?.trim() ?? "";
    if (labelText && isOutgoingCueText(labelText)) {
      return "outgoing";
    }

    if (hasOutgoingAlignmentStyle(rowEl)) {
      return "outgoing";
    }
    const bubbleWithAlign = rowEl.querySelector('[data-align="right"], [style*="flex-end"]');
    if (bubbleWithAlign) {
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

    const senderMatch = queryFirstWithStrategy(
      rowEl,
      this.selectors.messageSenderLabel,
    );
    const rawLabel = senderMatch?.element.textContent?.trim() ?? "";
    if (rawLabel && !isOutgoingCueText(rawLabel)) {
      return rawLabel.replace(/\s+(sent|đã gửi)$/i, "").trim() || fallbackThreadTitle;
    }

    return fallbackThreadTitle;
  }

  private extractRowMessageText(rowEl: Element, senderName: string): string {
    const textMatch = queryFirstWithStrategy(rowEl, this.selectors.messageText);
    const candidate = textMatch?.element.textContent?.trim() ?? "";
    if (candidate && !isOutgoingCueText(candidate) && candidate !== senderName) {
      return candidate;
    }

    const allMatches = queryAllWithStrategy(rowEl, this.selectors.messageText);
    const parts = allMatches.elements
      .map((el) => el.textContent?.trim() ?? "")
      .filter((t) => t.length > 0 && !isOutgoingCueText(t) && t !== senderName);

    return parts.join(" ").trim();
  }

  private extractAttachmentSummary(rowEl: Element, text: string): string | undefined {
    if (text.length > 0) {
      return undefined;
    }
    const img = rowEl.querySelector("img[alt], video, audio");
    if (!img) {
      return undefined;
    }
    const alt = img.getAttribute("alt")?.trim();
    if (alt) {
      return alt;
    }
    return img.tagName.toLowerCase() === "video" ? "Video" : "Hình ảnh / phương tiện";
  }
}
