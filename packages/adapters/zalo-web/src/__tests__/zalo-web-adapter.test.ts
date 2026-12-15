import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { ZaloWebAdapter } from "../zalo-web-adapter.js";

function createZaloDom(withSidebarId = true): JSDOM {
  return new JSDOM(
    `<!DOCTYPE html>
    <html>
      <body>
        <aside>
          <div class="conv-item selected" ${withSidebarId ? 'data-id="zalo-conv-42" aria-selected="true"' : ""}>
            <span>Anh Minh PM</span>
          </div>
        </aside>
        <main role="main">
          <header id="header">
            <div class="header-title">Anh Minh PM</div>
          </header>
          <div id="messageViewContainer">
            <div class="chat-item" data-id="msg-z1">
              <div class="text-message__content">Em check giúp anh file deploy nhé</div>
            </div>
            <div class="chat-item me" data-id="msg-z2">
              <div class="text-message__content">Dạ vâng anh, em đang kiểm tra ạ.</div>
            </div>
            <div class="chat-item" data-id="msg-z3">
              <div class="text-message__content">Xong nhắn anh trước 5h nha</div>
            </div>
          </div>
          <footer id="chat-input-container">
            <div id="richInput" contenteditable="true" aria-label="Nhập @, tin nhắn tới Anh Minh PM"></div>
            <button id="send-btn" title="Gửi">Gửi</button>
          </footer>
        </main>
      </body>
    </html>`,
    { url: "https://chat.zalo.me/" },
  );
}

describe("ZaloWebAdapter", () => {
  it("resolves active thread from selected conversation item and falls back to title slug", async () => {
    const domWithId = createZaloDom(true);
    const adapterWithId = new ZaloWebAdapter({ doc: domWithId.window.document });
    expect(await adapterWithId.getActiveThread()).toMatchObject({
      platform: "zalo-web",
      threadId: "zalo-conv-42",
      threadTitle: "Anh Minh PM",
      isGroup: false,
    });
    adapterWithId.dispose();

    const domFallback = createZaloDom(false);
    const adapterFallback = new ZaloWebAdapter({ doc: domFallback.window.document });
    expect(await adapterFallback.getActiveThread()).toMatchObject({
      platform: "zalo-web",
      threadId: "zalo-anh-minh-pm",
      threadTitle: "Anh Minh PM",
    });
    adapterFallback.dispose();
  });

  it("extracts incoming vs .me outgoing messages and inserts draft into #richInput without sending", async () => {
    const dom = createZaloDom(true);
    const doc = dom.window.document;
    const composer = doc.querySelector("#richInput") as HTMLElement;
    const sendBtn = doc.querySelector("#send-btn") as HTMLElement;

    const events: string[] = [];
    composer.addEventListener("beforeinput", () => events.push("beforeinput"));
    composer.addEventListener("input", () => events.push("input"));
    const sendClickSpy = vi.fn();
    sendBtn.addEventListener("click", sendClickSpy);

    const adapter = new ZaloWebAdapter({ doc, now: () => 1_760_000_000_000 });
    const snapshot = await adapter.readRecentMessages(10);
    expect(snapshot?.messages).toHaveLength(3);
    expect(snapshot?.messages.map((m) => m.direction)).toEqual([
      "incoming",
      "outgoing",
      "incoming",
    ]);

    const draftRes = await adapter.insertDraft("Dạ em test xong rồi ạ", {
      expectedThreadId: "zalo-conv-42",
    });
    expect(draftRes.ok).toBe(true);
    expect(composer.textContent).toBe("Dạ em test xong rồi ạ");
    expect(events).toContain("beforeinput");
    expect(events).toContain("input");
    expect(sendClickSpy).not.toHaveBeenCalled();

    const sendRes = await adapter.sendMessage("Dạ em gửi kết quả ạ", {
      expectedThreadId: "zalo-conv-42",
    });
    expect(sendRes.ok).toBe(true);
    expect(sendClickSpy).toHaveBeenCalledTimes(1);

    adapter.dispose();
  });

  it("subscribes to newly arrived group messages and reads sender names", async () => {
    const dom = createZaloDom(true);
    const doc = dom.window.document;
    const header = doc.querySelector("#header")!;
    header.setAttribute("data-is-group", "true");

    const adapter = new ZaloWebAdapter({ doc, scanIntervalMs: 10 });
    const received: Array<{ sender: string; text: string }> = [];
    const unsub = adapter.subscribeMessages((msg) => {
      received.push({ sender: msg.senderName, text: msg.text });
    });

    const container = doc.querySelector("#messageViewContainer")!;
    const newRow = doc.createElement("div");
    newRow.className = "chat-item";
    newRow.setAttribute("data-id", "msg-z4");
    newRow.innerHTML = `<div class="card-sender-name">Trang</div><div class="text-message__content">Mình vừa restart container rồi nhé</div>`;
    container.appendChild(newRow);

    await adapter.scanNow();
    expect(received).toEqual([
      { sender: "Trang", text: "Mình vừa restart container rồi nhé" },
    ]);

    unsub();
    adapter.dispose();
  });

  it("finds composer via fallback when Zalo uses contenteditable=plaintext-only without #richInput or role=textbox", async () => {
    const dom = new JSDOM(
      `<!DOCTYPE html>
      <html>
        <body>
          <div class="search-bar"><input type="text" placeholder="Tìm kiếm" /></div>
          <div id="header"><div class="header-title">Nhóm Test</div></div>
          <div class="chat-input-v2">
            <div contenteditable="plaintext-only" data-placeholder="Nhập @, tin nhắn tới Nhóm Test"></div>
          </div>
        </body>
      </html>`,
      { url: "https://chat.zalo.me/" },
    );

    const adapter = new ZaloWebAdapter({ doc: dom.window.document });
    const res = await adapter.insertDraft("Chốt 7h tối nhé");
    expect(res.ok).toBe(true);
    const editable = dom.window.document.querySelector('[contenteditable="plaintext-only"]');
    expect(editable?.textContent).toBe("Chốt 7h tối nhé");
    adapter.dispose();
  });

  it("handles real Zalo Web DOM where #richInput starts with contenteditable=false and threadId is anim-data-id", async () => {
    const dom = new JSDOM(
      `<!DOCTYPE html>
      <html>
        <body>
          <div class="msg-item" data-id="div_TabMsg_ThrdChItem" anim-data-id="g8841752637326964802">
            <div class="conv-item selected"><span>Khó chịu vậy ní</span></div>
          </div>
          <main>
            <header id="header">
              <div class="header-title">Khó chịu vậy ní</div>
            </header>
            <div id="messageViewScroll">
              <div class="chat-item">
                <div class="message-sender-name-content"><div class="truncate">Mạnh Béo</div></div>
                <div class="text-message__container" data-id="div_ReceivedMsg_Text">
                  <span-15 data-component="text-container"><span class="text">Cà phê hỷ</span></span-15>
                </div>
              </div>
              <div class="chat-item">
                <div class="text-message__container" data-id="div_SentMsg_Text">
                  <span-15 data-component="text-container"><span class="text">Ok chốt 7h</span></span-15>
                </div>
              </div>
            </div>
            <div id="chatInput" class="chat-box-input">
              <div id="chat-input-content-id">
                <div contenteditable="false" id="richInput" class="rich-input empty" placeholder="Nhập @, tin nhắn tới Khó chịu vậy ní">
                  <div id="input_line_0"><br></div>
                </div>
              </div>
            </div>
          </main>
        </body>
      </html>`,
      { url: "https://chat.zalo.me/" },
    );

    const adapter = new ZaloWebAdapter({ doc: dom.window.document });
    const thread = await adapter.getActiveThread();
    expect(thread?.threadId).toBe("g8841752637326964802");
    expect(thread?.threadTitle).toBe("Khó chịu vậy ní");

    const snapshot = await adapter.readRecentMessages(10);
    expect(snapshot?.messages).toHaveLength(2);
    expect(snapshot?.messages[0]).toMatchObject({
      direction: "incoming",
      senderName: "Mạnh Béo",
      text: "Cà phê hỷ",
    });
    expect(snapshot?.messages[1]).toMatchObject({
      direction: "outgoing",
      text: "Ok chốt 7h",
    });

    const draftRes = await adapter.insertDraft("Mấy giờ chốt lẹ đi!");
    expect(draftRes.ok).toBe(true);
    const richInput = dom.window.document.querySelector("#richInput")!;
    expect(richInput.getAttribute("contenteditable")).toBe("true");
    expect(richInput.textContent).toBe("Mấy giờ chốt lẹ đi!");

    adapter.dispose();
  });

  it("keeps stable threadId from header data-ava-uid even when sidebar row is virtualized out", async () => {
    const dom = new JSDOM(
      `<!DOCTYPE html>
      <html>
        <body>
          <main>
            <header id="header">
              <div id="ava_chat_box_view">
                <img data-ava-uid="g8841752637326964802" />
              </div>
              <div class="header-title">Khó chịu vậy ní</div>
            </header>
          </main>
        </body>
      </html>`,
      { url: "https://chat.zalo.me/" },
    );

    const adapter = new ZaloWebAdapter({ doc: dom.window.document });
    const thread = await adapter.getActiveThread();
    expect(thread?.threadId).toBe("g8841752637326964802");
    adapter.dispose();
  });

  it("extracts Zalo bb_msg_id/data-qid and avoids clicking 'Gửi Sticker' or 'Gửi nhanh biểu tượng cảm xúc'", async () => {
    const dom = new JSDOM(
      `<!DOCTYPE html>
      <html>
        <body>
          <main>
            <header id="header">
              <div id="ava_chat_box_view"><img data-ava-uid="zalo-99" /></div>
              <div class="header-title">Nhóm Trek</div>
            </header>
            <div id="messageViewScroll">
              <div class="chat-item">
                <div id="bb_msg_id_1001" class="chat-message">
                  <div class="text-message__container" data-id="div_ReceivedMsg_Text">
                    <span class="text">Tối đi cà phê</span>
                  </div>
                </div>
              </div>
            </div>
            <div id="chatInput">
              <div title="Gửi Sticker">Sticker</div>
              <div contenteditable="false" id="richInput"></div>
              <div title="Gửi nhanh biểu tượng cảm xúc">Like</div>
              <div data-translate-title="STR_SEND" title="Gửi">Send</div>
            </div>
          </main>
        </body>
      </html>`,
      { url: "https://chat.zalo.me/" },
    );

    const doc = dom.window.document;
    const stickerSpy = vi.fn();
    const likeSpy = vi.fn();
    const sendSpy = vi.fn();
    doc.querySelector('[title="Gửi Sticker"]')?.addEventListener("click", stickerSpy);
    doc
      .querySelector('[title="Gửi nhanh biểu tượng cảm xúc"]')
      ?.addEventListener("click", likeSpy);
    doc.querySelector('[title="Gửi"]')?.addEventListener("click", sendSpy);

    const adapter = new ZaloWebAdapter({ doc });
    const snapshot = await adapter.readRecentMessages(10);
    expect(snapshot?.messages[0]?.id).toBe("bb_msg_id_1001");

    const sendRes = await adapter.sendMessage("Ok chốt 8h");
    expect(sendRes.ok).toBe(true);
    expect(stickerSpy).not.toHaveBeenCalled();
    expect(likeSpy).not.toHaveBeenCalled();
    expect(sendSpy).toHaveBeenCalledTimes(1);

    adapter.dispose();
  });
});
