import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { insertTextIntoComposer } from "../composer.js";

describe("insertTextIntoComposer", () => {
  it("inserts text exactly once without duplicating when execCommand handles beforeinput+input like Lexical", async () => {
    const dom = new JSDOM(
      `<div role="textbox" contenteditable="true" data-lexical-editor="true"></div>`,
    );
    const doc = dom.window.document;
    const composer = doc.querySelector('[role="textbox"]') as HTMLElement;

    let beforeInputCount = 0;
    let inputCount = 0;

    (doc as Document & { execCommand: (cmd: string, showUI?: boolean, value?: string) => boolean }).execCommand = (
      cmd,
      _showUI,
      value = "",
    ) => {
      if (cmd !== "insertText") return false;
      if (cmd === "insertText") {
        composer.dispatchEvent(
          new dom.window.InputEvent("beforeinput", {
            bubbles: true,
            cancelable: true,
            inputType: "insertText",
            data: value,
          }),
        );
        composer.textContent = value;
        composer.dispatchEvent(
          new dom.window.InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: value,
          }),
        );
      }
      return true;
    };

    composer.addEventListener("beforeinput", () => {
      beforeInputCount++;
    });
    composer.addEventListener("input", () => {
      inputCount++;
    });

    const result = await insertTextIntoComposer(composer, "Alo tối nay rảnh không");
    expect(result.ok).toBe(true);
    expect(composer.textContent).toBe("Alo tối nay rảnh không");
    expect(beforeInputCount).toBe(1);
    expect(inputCount).toBe(1);
  });

  it("waits for async Lexical microtask reconciliation and does not duplicate when execCommand returns false", async () => {
    const dom = new JSDOM(
      `<div role="textbox" contenteditable="true" data-lexical-editor="true"></div>`,
    );
    const doc = dom.window.document;
    const composer = doc.querySelector('[role="textbox"]') as HTMLElement;

    let beforeInputCount = 0;
    let inputCount = 0;

    composer.addEventListener("beforeinput", (ev) => {
      beforeInputCount++;
      const inputEv = ev as InputEvent;
      ev.preventDefault();
      // Simulate Lexical committing DOM update asynchronously via microtask
      queueMicrotask(() => {
        composer.textContent = `${composer.textContent ?? ""}${inputEv.data ?? ""}`;
      });
    });
    composer.addEventListener("input", () => {
      inputCount++;
    });

    (doc as Document & { execCommand: (cmd: string, showUI?: boolean, value?: string) => boolean }).execCommand = (
      cmd,
      _showUI,
      value = "",
    ) => {
      if (cmd === "selectAll") return true;
      if (cmd !== "insertText") return false;
      composer.dispatchEvent(
        new dom.window.InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: value,
        }),
      );
      return false;
    };

    const result = await insertTextIntoComposer(composer, "Virus gì đâu bạn ơi");
    expect(result.ok).toBe(true);
    expect(composer.textContent).toBe("Virus gì đâu bạn ơi");
    expect(beforeInputCount).toBe(1);
    expect(inputCount).toBe(0);
  });
});
