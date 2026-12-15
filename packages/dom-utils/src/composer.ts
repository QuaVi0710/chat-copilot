export interface ComposerInsertResult {
  ok: boolean;
  reason?: string;
}

function isTextControl(
  element: Element,
): element is HTMLTextAreaElement | HTMLInputElement {
  return element.tagName === "TEXTAREA" || element.tagName === "INPUT";
}

function isEditableElement(element: Element): boolean {
  if (isTextControl(element)) {
    return true;
  }
  const attr = element.getAttribute("contenteditable");
  return (
    attr === "" ||
    attr === "true" ||
    attr === "plaintext-only" ||
    (element as HTMLElement).isContentEditable
  );
}

function normalizeComposerText(raw: string): string {
  return raw.replace(/\u200B/g, "").replace(/\u00A0/g, " ").trim();
}

export function readComposerText(element: Element | null): string {
  if (!element) {
    return "";
  }
  if (isTextControl(element)) {
    return element.value;
  }
  const htmlEl = element as HTMLElement;
  return normalizeComposerText(htmlEl.innerText ?? htmlEl.textContent ?? "");
}

function setNativeControlValue(
  control: HTMLTextAreaElement | HTMLInputElement,
  text: string,
): void {
  const proto =
    control.tagName === "TEXTAREA"
      ? control.ownerDocument.defaultView?.HTMLTextAreaElement.prototype
      : control.ownerDocument.defaultView?.HTMLInputElement.prototype;
  const descriptor = proto
    ? Object.getOwnPropertyDescriptor(proto, "value")
    : undefined;
  if (descriptor?.set) {
    descriptor.set.call(control, text);
  } else {
    control.value = text;
  }
}

function dispatchInputEvents(
  target: HTMLElement,
  text: string,
  inputType: string,
): void {
  const win = target.ownerDocument.defaultView;
  const InputEventCtor = win?.InputEvent ?? globalThis.InputEvent;
  const EventCtor = win?.Event ?? globalThis.Event;

  if (InputEventCtor) {
    target.dispatchEvent(
      new InputEventCtor("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType,
        data: text,
      }),
    );
    target.dispatchEvent(
      new InputEventCtor("input", {
        bubbles: true,
        cancelable: false,
        inputType,
        data: text,
      }),
    );
  } else if (EventCtor) {
    target.dispatchEvent(new EventCtor("input", { bubbles: true }));
  }

  if (EventCtor) {
    target.dispatchEvent(new EventCtor("change", { bubbles: true }));
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function selectAllComposerContents(composer: HTMLElement): void {
  const doc = composer.ownerDocument;
  const win = doc.defaultView;

  if (typeof doc.execCommand === "function") {
    try {
      doc.execCommand("selectAll", false);
    } catch {
      // Ignore and use Range fallback
    }
  }

  const selection = win?.getSelection();
  if (selection) {
    const range = doc.createRange();
    range.selectNodeContents(composer);
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

/**
 * Inserts draft text into either a React-controlled textarea/input or a
 * Lexical/rich contenteditable composer without pressing Enter or submitting.
 * Waits briefly after execCommand so asynchronous React/Lexical editors commit
 * before checking whether a DOM fallback is needed.
 */
export async function insertTextIntoComposer(
  composer: HTMLElement,
  text: string,
): Promise<ComposerInsertResult> {
  if (!isEditableElement(composer)) {
    return { ok: false, reason: "target_not_editable" };
  }

  const doc = composer.ownerDocument;
  const win = doc.defaultView;
  const targetNormalized = text.trim();
  composer.focus();

  if (isTextControl(composer)) {
    setNativeControlValue(composer, text);
    dispatchInputEvents(composer, text, "insertReplacementText");
    return { ok: true };
  }

  if (normalizeComposerText(composer.textContent ?? "") === targetNormalized) {
    return { ok: true };
  }

  selectAllComposerContents(composer);

  const hadExecCommand = typeof doc.execCommand === "function";
  if (hadExecCommand) {
    try {
      doc.execCommand("insertText", false, text);
    } catch {
      // Fall through to async DOM check below
    }

    // Allow React 18 / Meta Lexical / Zalo editor microtask/render flush before inspecting DOM.
    for (let attempt = 0; attempt < 6; attempt++) {
      await waitMs(20);
      const normalizedAfterExec = normalizeComposerText(composer.textContent ?? "");
      if (normalizedAfterExec.includes(targetNormalized)) {
        return { ok: true };
      }
    }
  }

  // Fallback for environments without working execCommand (e.g. JSDOM or plain contenteditable).
  const InputEventCtor = win?.InputEvent ?? globalThis.InputEvent;
  const EventCtor = win?.Event ?? globalThis.Event;

  if (!hadExecCommand && InputEventCtor) {
    composer.dispatchEvent(
      new InputEventCtor("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertReplacementText",
        data: text,
      }),
    );
  }

  if (normalizeComposerText(composer.textContent ?? "") !== targetNormalized) {
    composer.textContent = text;
  }

  const selection = win?.getSelection();
  if (selection) {
    const range = doc.createRange();
    range.selectNodeContents(composer);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  if (InputEventCtor) {
    composer.dispatchEvent(
      new InputEventCtor("input", {
        bubbles: true,
        cancelable: false,
        inputType: "insertText",
        data: text,
      }),
    );
  } else if (EventCtor) {
    composer.dispatchEvent(new EventCtor("input", { bubbles: true }));
  }
  if (EventCtor) {
    composer.dispatchEvent(new EventCtor("change", { bubbles: true }));
  }

  return { ok: true };
}

/**
 * Triggers message submission via an active send button or Enter key press fallback.
 */
export function triggerComposerSend(
  composer: HTMLElement,
  sendButton: HTMLElement | null,
): ComposerInsertResult {
  if (sendButton) {
    const isDisabled =
      sendButton.hasAttribute("disabled") ||
      sendButton.getAttribute("aria-disabled") === "true";
    if (!isDisabled) {
      sendButton.click();
      return { ok: true };
    }
  }

  const win = composer.ownerDocument.defaultView;
  const KeyboardEventCtor = win?.KeyboardEvent ?? globalThis.KeyboardEvent;
  if (!KeyboardEventCtor) {
    return { ok: false, reason: "keyboard_event_unavailable" };
  }

  composer.focus();
  const enterInit: KeyboardEventInit = {
    key: "Enter",
    code: "Enter",
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
  };
  composer.dispatchEvent(new KeyboardEventCtor("keydown", enterInit));
  composer.dispatchEvent(new KeyboardEventCtor("keypress", enterInit));
  composer.dispatchEvent(new KeyboardEventCtor("keyup", enterInit));
  return { ok: true };
}
