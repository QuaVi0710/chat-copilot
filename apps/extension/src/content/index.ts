import {
  BridgeRequest,
  BridgeResult,
  ContactRecordResponse,
  ContentCommandSchema,
  ContentState,
  RuntimeEvent,
  SuggestReplyResponse,
} from "../shared/messages.js";
import { resolveAdapterForUrl } from "./adapter-registry.js";
import {
  ContentBridgeTransport,
  ContentCopilotController,
} from "./content-controller.js";

function sendBridgeMessage<T>(request: BridgeRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(request, (response: BridgeResult<T> | undefined) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message));
        return;
      }
      if (!response?.ok) {
        reject(new Error(response?.error ?? "Bridge request failed"));
        return;
      }
      resolve(response.data as T);
    });
  });
}

function createBridgeTransport(): ContentBridgeTransport {
  return {
    getContact: (platform, threadId) =>
      sendBridgeMessage<ContactRecordResponse>({
        type: "COPILOT_GET_CONTACT",
        platform,
        threadId,
      }),
    suggestReply: (params) =>
      sendBridgeMessage<SuggestReplyResponse>({
        type: "COPILOT_SUGGEST_REPLY",
        snapshot: params.snapshot,
        triggerSource: params.triggerSource,
        override: params.override,
      }),
    emitEvent: (event: RuntimeEvent) => {
      try {
        chrome.runtime.sendMessage(event, () => {
          void chrome.runtime.lastError;
        });
      } catch {
        // Side panel may be closed
      }
    },
  };
}

function bootstrapContentScript(): void {
  const transport = createBridgeTransport();
  let controller: ContentCopilotController | null = null;
  let lastUrl = "";

  const syncAdapterForCurrentUrl = (): void => {
    const currentUrl = window.location.href;
    if (currentUrl === lastUrl) {
      return;
    }
    lastUrl = currentUrl;

    const nextAdapter = resolveAdapterForUrl(currentUrl);
    if (!nextAdapter) {
      if (controller) {
        controller.dispose();
        controller = null;
      }
      return;
    }

    // Keep existing controller if same platform (adapter handles intra-platform thread switches).
    if (controller) {
      return;
    }

    controller = new ContentCopilotController({
      adapter: nextAdapter,
      bridge: transport,
    });
    void controller.start();
  };

  syncAdapterForCurrentUrl();

  // Handle SPA route transitions (e.g. facebook.com feed -> facebook.com/messages/e2ee/t/...)
  window.addEventListener("popstate", syncAdapterForCurrentUrl);
  const spaUrlTimer = window.setInterval(syncAdapterForCurrentUrl, 800);

  chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const parsed = ContentCommandSchema.safeParse(rawMessage);
    if (!parsed.success) {
      return false;
    }

    syncAdapterForCurrentUrl();

    if (!controller) {
      if (parsed.data.type === "CONTENT_GET_STATE") {
        const unsupported: ContentState = {
          supported: false,
          platformId: null,
          activeThread: null,
          snapshot: null,
          isUserTyping: false,
          pendingDebounceCount: 0,
          latestSuggestion: null,
        };
        sendResponse({ ok: true, data: unsupported } satisfies BridgeResult<ContentState>);
        return false;
      }
      sendResponse({
        ok: false,
        error: "Trang hiện tại không phải cửa sổ chat được hỗ trợ.",
      } satisfies BridgeResult);
      return false;
    }

    void controller
      .handleCommand(parsed.data)
      .then((res) => sendResponse(res))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        sendResponse({ ok: false, error: message } satisfies BridgeResult);
      });

    return true;
  });

  window.addEventListener("pagehide", () => {
    window.clearInterval(spaUrlTimer);
    window.removeEventListener("popstate", syncAdapterForCurrentUrl);
    controller?.dispose();
    controller = null;
  });
}

bootstrapContentScript();
