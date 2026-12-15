import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { MessengerWebAdapter } from "../messenger-web-adapter.js";

function createMessengerDom(url = "https://www.messenger.com/t/1000888999"): JSDOM {
  return new JSDOM(
    `<!DOCTYPE html>
    <html>
      <body>
        <div role="main">
          <header>
            <h1>Linh Nguyễn</h1>
          </header>
          <div role="grid" aria-label="Messages in conversation with Linh Nguyễn">
            <div role="row" data-message-id="m-1">
              <h5>Bạn đã gửi</h5>
              <div data-testid="message-text">Chiều mấy giờ tan làm thế?</div>
            </div>
            <div role="row" data-message-id="m-2">
              <h5>Linh Nguyễn</h5>
              <div data-testid="message-text">Tầm 6h mình mới xong nè</div>
            </div>
            <div role="row" style="align-self: flex-end">
              <div dir="auto">Ok bạn giữ sức nhé</div>
            </div>
          </div>
          <footer>
            <div role="textbox" contenteditable="true" aria-label="Tin nhắn" data-lexical-editor="true"></div>
            <div role="button" aria-label="Nhấn Enter để gửi">Send</div>
          </footer>
        </div>
      </body>
    </html>`,
    { url },
  );
}

describe("MessengerWebAdapter", () => {
  it("extracts active thread from URL (including E2EE) and reads incoming/outgoing messages", async () => {
    const dom = createMessengerDom("https://www.messenger.com/e2ee/t/99887766");
    const adapter = new MessengerWebAdapter({
      doc: dom.window.document,
      now: () => 1_760_000_000_000,
    });

    const thread = await adapter.getActiveThread();
    expect(thread).toMatchObject({
      platform: "messenger-web",
      threadId: "99887766",
      threadTitle: "Linh Nguyễn",
      isGroup: false,
    });

    const snapshot = await adapter.readRecentMessages(10);
    expect(snapshot?.messages).toHaveLength(3);
    expect(snapshot?.messages[0]).toMatchObject({
      id: "m-1",
      direction: "outgoing",
      senderName: "Bạn",
      text: "Chiều mấy giờ tan làm thế?",
    });
    expect(snapshot?.messages[1]).toMatchObject({
      id: "m-2",
      direction: "incoming",
      senderName: "Linh Nguyễn",
      text: "Tầm 6h mình mới xong nè",
    });
    expect(snapshot?.messages[2]).toMatchObject({
      direction: "outgoing",
      text: "Ok bạn giữ sức nhé",
    });

    adapter.dispose();
  });

  it("inserts draft into contenteditable Lexical composer with InputEvent without sending", async () => {
    const dom = createMessengerDom();
    const doc = dom.window.document;
    const composer = doc.querySelector('[role="textbox"]') as HTMLElement;
    const sendBtn = doc.querySelector('[role="button"]') as HTMLElement;

    const events: string[] = [];
    composer.addEventListener("beforeinput", () => events.push("beforeinput"));
    composer.addEventListener("input", () => events.push("input"));
    const sendClickSpy = vi.fn();
    sendBtn.addEventListener("click", sendClickSpy);

    const adapter = new MessengerWebAdapter({ doc });
    const res = await adapter.insertDraft("6h30 mình qua đón nha", {
      expectedThreadId: "1000888999",
    });

    expect(res.ok).toBe(true);
    expect(composer.textContent).toBe("6h30 mình qua đón nha");
    expect(events).toContain("beforeinput");
    expect(events).toContain("input");
    expect(sendClickSpy).not.toHaveBeenCalled();

    // Active thread mismatch guard blocks accidental insert
    const mismatch = await adapter.insertDraft("Test", {
      expectedThreadId: "other-thread",
    });
    expect(mismatch).toEqual({ ok: false, reason: "active_thread_mismatch" });

    // sendMessage populates composer and triggers send button
    const sendRes = await adapter.sendMessage("Chốt 6h30 nhé", {
      expectedThreadId: "1000888999",
    });
    expect(sendRes.ok).toBe(true);
    expect(composer.textContent).toBe("Chốt 6h30 nhé");
    expect(sendClickSpy).toHaveBeenCalledTimes(1);

    adapter.dispose();
  });

  it("emits newly appended DOM incoming messages via subscribeMessages and tracks typing", async () => {
    const dom = createMessengerDom();
    const doc = dom.window.document;
    const adapter = new MessengerWebAdapter({
      doc,
      scanIntervalMs: 10,
    });

    const received: string[] = [];
    const unsub = adapter.subscribeMessages((msg) => {
      received.push(`${msg.direction}:${msg.text}`);
    });

    const grid = doc.querySelector('[role="grid"]')!;
    const newRow = doc.createElement("div");
    newRow.setAttribute("role", "row");
    newRow.setAttribute("data-message-id", "m-new-1");
    newRow.innerHTML = `<h5>Linh Nguyễn</h5><div data-testid="message-text">Nhớ mang áo khoác nha</div>`;
    grid.appendChild(newRow);

    await adapter.scanNow();
    expect(received).toEqual(["incoming:Nhớ mang áo khoác nha"]);

    // User typing detection when composer focused and keydown fired
    const composer = doc.querySelector('[role="textbox"]') as HTMLElement;
    composer.focus();
    composer.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(await adapter.isUserTyping()).toBe(true);

    unsub();
    adapter.dispose();
  });

  it("ignores Facebook sidebar 'Đoạn chat' grid/heading and avoids clicking 'Gửi clip âm thanh' instead of Send", async () => {
    const dom = new JSDOM(
      `<!DOCTYPE html>
      <html>
        <body>
          <div role="main">
            <div role="navigation" aria-label="Đoạn chat">
              <h1>Đoạn chat</h1>
              <div role="grid" aria-label="Đoạn chat">
                <div role="row"><span>Tin rác cũ</span></div>
              </div>
            </div>
            <section>
              <header><h1>Em Chiến Bịp</h1></header>
              <div role="grid" aria-label="Tin nhắn trong cuộc trò chuyện với Em Chiến Bịp">
                <div role="row" data-message-id="m-chat-1">
                  <h5>Em Chiến Bịp</h5>
                  <div data-testid="message-text">Code: K5HSGUHD</div>
                </div>
              </div>
              <footer>
                <div role="button" aria-label="Gửi clip âm thanh">Mic</div>
                <div role="textbox" contenteditable="true" aria-label="Tin nhắn" data-lexical-editor="true"></div>
                <div role="button" aria-label="Gửi lượt thích">Like</div>
                <div role="button" aria-label="Nhấn Enter để gửi">Send</div>
              </footer>
            </section>
          </div>
        </body>
      </html>`,
      { url: "https://www.facebook.com/messages/t/112263751470859" },
    );

    const doc = dom.window.document;
    const micSpy = vi.fn();
    const likeSpy = vi.fn();
    const sendSpy = vi.fn();
    doc.querySelector('[aria-label="Gửi clip âm thanh"]')?.addEventListener("click", micSpy);
    doc.querySelector('[aria-label="Gửi lượt thích"]')?.addEventListener("click", likeSpy);
    doc.querySelector('[aria-label="Nhấn Enter để gửi"]')?.addEventListener("click", sendSpy);

    const adapter = new MessengerWebAdapter({ doc });
    const thread = await adapter.getActiveThread();
    expect(thread?.threadTitle).toBe("Em Chiến Bịp");

    const snapshot = await adapter.readRecentMessages(10);
    expect(snapshot?.messages).toHaveLength(1);
    expect(snapshot?.messages[0]?.text).toBe("Code: K5HSGUHD");

    const sendRes = await adapter.sendMessage("Lùa gà khét thế bạn ơi");
    expect(sendRes.ok).toBe(true);
    expect(micSpy).not.toHaveBeenCalled();
    expect(likeSpy).not.toHaveBeenCalled();
    expect(sendSpy).toHaveBeenCalledTimes(1);

    adapter.dispose();
  });
});
