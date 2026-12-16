import {
  BridgeRequest,
  BridgeRequestSchema,
  BridgeResult,
  ContentCommand,
  ContentState,
  DEFAULT_SERVER_URL,
} from "../shared/messages.js";
import { ServerBridgeClient } from "./server-client.js";

const SERVER_URL_STORAGE_KEY = "chatCopilotServerUrl";

async function getBridgeClient(): Promise<ServerBridgeClient> {
  try {
    const stored = await chrome.storage.local.get(SERVER_URL_STORAGE_KEY);
    const configuredUrl =
      typeof stored[SERVER_URL_STORAGE_KEY] === "string" &&
      stored[SERVER_URL_STORAGE_KEY].trim().length > 0
        ? stored[SERVER_URL_STORAGE_KEY].trim()
        : DEFAULT_SERVER_URL;
    return new ServerBridgeClient(configuredUrl);
  } catch {
    return new ServerBridgeClient(DEFAULT_SERVER_URL);
  }
}

async function queryActiveTabId(): Promise<number | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.id ?? null;
}

async function sendToActiveTab<T>(command: ContentCommand): Promise<BridgeResult<T>> {
  const tabId = await queryActiveTabId();
  if (tabId === null) {
    return {
      ok: false,
      error: "Không tìm thấy tab trình duyệt đang mở.",
    };
  }

  try {
    const response = (await chrome.tabs.sendMessage(tabId, command)) as BridgeResult<T>;
    return response;
  } catch {
    return {
      ok: false,
      error:
        "Tab hiện tại chưa chạy Chat Copilot (chỉ hỗ trợ Messenger Web và Zalo Web).",
    };
  }
}

async function handleBridgeRequest(request: BridgeRequest): Promise<BridgeResult> {
  const client = await getBridgeClient();

  switch (request.type) {
    case "COPILOT_GET_HEALTH":
      return { ok: true, data: await client.getHealth() };

    case "COPILOT_GET_PROVIDERS":
      return { ok: true, data: await client.getProviders(request.discoverModels) };

    case "COPILOT_UPDATE_LLM_SETTINGS":
      return { ok: true, data: await client.updateLLMSettings(request.payload) };

    case "COPILOT_GET_CONTACT":
      return {
        ok: true,
        data: await client.getContact(request.platform, request.threadId),
      };

    case "COPILOT_UPDATE_CONTACT":
      return {
        ok: true,
        data: await client.updateContact(
          request.platform,
          request.threadId,
          request.payload,
        ),
      };

    case "COPILOT_GENERATE_PROFILE":
      return {
        ok: true,
        data: await client.generateContactProfile({
          description: request.description,
          threadTitle: request.threadTitle,
          override: request.override,
        }),
      };

    case "COPILOT_SUGGEST_REPLY":
      return {
        ok: true,
        data: await client.suggestReply({
          snapshot: request.snapshot,
          triggerSource: request.triggerSource,
          override: request.override,
        }),
      };

    case "COPILOT_GET_ACTIVE_TAB_STATE": {
      const tabResult = await sendToActiveTab<ContentState>({ type: "CONTENT_GET_STATE" });
      if (!tabResult.ok) {
        const unsupportedState: ContentState = {
          supported: false,
          platformId: null,
          activeThread: null,
          snapshot: null,
          isUserTyping: false,
          pendingDebounceCount: 0,
          latestSuggestion: null,
        };
        return { ok: true, data: unsupportedState };
      }
      return tabResult;
    }

    case "COPILOT_TRIGGER_ACTIVE_TAB_SUGGEST":
      return sendToActiveTab({
        type: "CONTENT_TRIGGER_SUGGEST",
        override: request.override,
      });

    case "COPILOT_INSERT_DRAFT":
      return sendToActiveTab({
        type: "CONTENT_INSERT_DRAFT",
        text: request.text,
        expectedThreadId: request.expectedThreadId,
      });

    case "COPILOT_SEND_MESSAGE":
      return sendToActiveTab({
        type: "CONTENT_SEND_MESSAGE",
        text: request.text,
        expectedThreadId: request.expectedThreadId,
      });
  }
}

if (typeof chrome !== "undefined" && chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => undefined);
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const parsed = BridgeRequestSchema.safeParse(rawMessage);
    if (!parsed.success) {
      // Ignore messages meant for Side Panel or Content Script directly.
      return false;
    }

    void handleBridgeRequest(parsed.data)
      .then((result) => sendResponse(result))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        sendResponse({ ok: false, error: message } satisfies BridgeResult);
      });

    return true; // Keep message channel open for async response
  });
}
