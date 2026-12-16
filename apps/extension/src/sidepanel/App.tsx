import { ReplyMode } from "@chat-copilot/core";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BridgeRequest,
  BridgeResult,
  ContactRecordResponse,
  ContentState,
  GenerateProfileResponse,
  MaskedProvider,
  ProvidersResponse,
  RuntimeEventSchema,
  SuggestReplyResponse,
} from "../shared/messages.js";

const PRONOUN_PRESETS = [
  { label: "mình / bạn", self: "mình", peer: "bạn" },
  { label: "anh / em", self: "anh", peer: "em" },
  { label: "em / anh", self: "em", peer: "anh" },
  { label: "tôi / bạn", self: "tôi", peer: "bạn" },
] as const;

const PERSONA_PRESETS = [
  {
    label: "Người yêu",
    selfPronoun: "anh",
    peerPronoun: "em",
    relationship: "người yêu",
    tone: "ấm áp, tự nhiên, quan tâm nhẹ nhàng, ngắn gọn như nhắn tin thật",
    customNotes:
      "Nhắn ngắn 1-2 câu tự nhiên, thêm từ đệm nhẹ ('nè', 'nha'), tránh sến kiểu văn mẫu. Nếu đối phương giận, buồn hoặc hẹn lịch cụ thể chưa rõ thì đặt confidence < 0.6.",
  },
  {
    label: "Bạn thân",
    selfPronoun: "tao",
    peerPronoun: "mày",
    relationship: "bạn thân",
    tone: "thoải mái, hài hước, ngắn gọn, tự nhiên",
    customNotes:
      "Nhắn kiểu bạn bè thân thiết, bắt nhịp teencode tự nhiên, không khách sáo hay giải thích dài dòng.",
  },
  {
    label: "Sếp / PM",
    selfPronoun: "em",
    peerPronoun: "anh",
    relationship: "sếp / quản lý",
    tone: "lịch sự, ngắn gọn, đúng trọng tâm, chuyên nghiệp",
    customNotes:
      "Dùng dạ/vâng tự nhiên khi xác nhận công việc. Không tự hứa deadline hoặc cam kết kỹ thuật nếu lịch sử chat chưa xác nhận.",
  },
  {
    label: "Đồng nghiệp",
    selfPronoun: "mình",
    peerPronoun: "bạn",
    relationship: "đồng nghiệp",
    tone: "thân thiện, rõ ràng, ngắn gọn, hợp tác",
    customNotes: "Trả lời thẳng vào vấn đề công việc, lịch sự nhưng không quá cứng nhắc.",
  },
  {
    label: "Khách hàng",
    selfPronoun: "em",
    peerPronoun: "anh/chị",
    relationship: "khách hàng",
    tone: "tận tâm, lịch sự, rõ ràng, dễ hiểu",
    customNotes:
      "Không tự báo giá, cam kết khuyến mãi hoặc xác nhận giao hàng nếu không có thông tin trong lịch sử chat.",
  },
  {
    label: "Khịa 7 Tạ 🐐",
    selfPronoun: "tao",
    peerPronoun: "bạn",
    relationship: "fan CR7 / đối thủ gáy khét",
    tone: "troll hài hước, khịa nhẹ kiểu bóng đá, tự tin SIUUU, ngắn gọn",
    customNotes:
      "Cà khịa duyên dáng kiểu anh Bảy 7 tạ / tap-in / penalty nhưng vẫn vui vẻ thân thiện, dùng 1-2 câu ngắn gọn, không xúc phạm nặng nề.",
  },
  {
    label: "Người thân",
    selfPronoun: "con",
    peerPronoun: "mẹ",
    relationship: "gia đình",
    tone: "lễ phép, ấm áp, gần gũi, ngắn gọn",
    customNotes: "Dùng dạ/vâng lễ phép, trả lời rõ ràng để người thân yên tâm.",
  },
] as const;

const TONE_PRESETS = [
  "tự nhiên, thân thiện, ngắn gọn",
  "thân mật, ngọt ngào",
  "lịch sự, chuyên nghiệp",
  "vui vẻ, gần gũi",
] as const;

function sendBridge<T>(request: BridgeRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(request, (response: BridgeResult<T> | undefined) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message));
        return;
      }
      if (!response?.ok) {
        reject(new Error(response?.error ?? "Yêu cầu thất bại"));
        return;
      }
      resolve(response.data as T);
    });
  });
}

export function App(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<"chat" | "settings">("chat");
  const [serverOnline, setServerOnline] = useState<boolean>(false);
  const [tabState, setTabState] = useState<ContentState | null>(null);
  const [providersState, setProvidersState] = useState<ProvidersResponse | null>(null);

  // Contact profile state
  const [selfPronoun, setSelfPronoun] = useState("mình");
  const [peerPronoun, setPeerPronoun] = useState("bạn");
  const [relationship, setRelationship] = useState("người quen");
  const [tone, setTone] = useState("tự nhiên, thân thiện, ngắn gọn");
  const [customNotes, setCustomNotes] = useState("");
  const [replyMode, setReplyMode] = useState<ReplyMode>("draft");
  const [autoWhitelisted, setAutoWhitelisted] = useState(false);
  const [preferredProvider, setPreferredProvider] = useState("");
  const [preferredModel, setPreferredModel] = useState("");

  // Suggestion draft state
  const [suggestion, setSuggestion] = useState<SuggestReplyResponse | null>(null);
  const [draftText, setDraftText] = useState("");

  // Global LLM settings editor state
  const [globalProviderId, setGlobalProviderId] = useState("gemini");
  const [globalModelId, setGlobalModelId] = useState("gemini-3.8-flash");
  const [editProviderId, setEditProviderId] = useState("gemini");
  const [editBaseUrl, setEditBaseUrl] = useState("");
  const [editDefaultModel, setEditDefaultModel] = useState("");
  const [editApiKey, setEditApiKey] = useState("");

  const [loadingAction, setLoadingAction] = useState<{
    key: string;
    label: string;
  } | null>(null);
  const busy = loadingAction !== null;
  const [aiProfilePrompt, setAiProfilePrompt] = useState("");
  const loadedThreadKeyRef = useRef<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "error"; text: string } | null>(
    null,
  );

  const pickBestModelForProvider = useCallback(
    (providerId: string, state: ProvidersResponse | null): string => {
      if (!state) return "";
      const discovered =
        state.discoveredModels
          ?.find((d) => d.providerId === providerId)
          ?.models.map((m) => m.id) ?? [];
      if (discovered.length > 0) {
        const flashMatch = discovered.find((id) => /flash/i.test(id));
        return flashMatch ?? discovered[0] ?? "";
      }
      const provider = state.providers.find((p) => p.id === providerId);
      return provider?.defaultModel ?? provider?.fallbackModels?.[0] ?? "";
    },
    [],
  );

  const loadProviders = useCallback(async (discoverModels = false) => {
    const res = await sendBridge<ProvidersResponse>({
      type: "COPILOT_GET_PROVIDERS",
      discoverModels,
    });
    setProvidersState(res);
    setGlobalProviderId(res.globalSettings.defaultProviderId);
    setGlobalModelId(res.globalSettings.defaultModelId);
    setEditProviderId(res.globalSettings.defaultProviderId);
    return res;
  }, []);

  const handleDiscoverModels = async () => {
    setLoadingAction({
      key: "discover",
      label: "Anh Bảy đang dò danh sách model...",
    });
    setNotice(null);
    try {
      const res = await sendBridge<ProvidersResponse>({
        type: "COPILOT_GET_PROVIDERS",
        discoverModels: true,
      });
      setProvidersState(res);
      const activeDiscovered = res.discoveredModels?.find(
        (d) => d.providerId === globalProviderId,
      );
      if (activeDiscovered?.error) {
        setNotice({
          kind: "error",
          text: `Không quét được model từ ${activeDiscovered.displayName}: ${activeDiscovered.error}`,
        });
      } else if (activeDiscovered) {
        const ids = activeDiscovered.models.map((m) => m.id);
        if (ids.length > 0 && !ids.includes(globalModelId)) {
          const suggested = pickBestModelForProvider(globalProviderId, res);
          if (suggested) {
            setGlobalModelId(suggested);
            if (editProviderId === globalProviderId) {
              setEditDefaultModel(suggested);
            }
          }
        }
        setNotice({
          kind: "info",
          text: `Đã quét ${ids.length} model từ ${activeDiscovered.displayName}. Chọn model rồi bấm "Lưu cài đặt LLM".`,
        });
      }
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Không quét được danh sách model",
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const loadContactForThread = useCallback(
    async (platform: string, threadId: string) => {
      const res = await sendBridge<ContactRecordResponse>({
        type: "COPILOT_GET_CONTACT",
        platform,
        threadId,
      });
      setSelfPronoun(res.contact.selfPronoun);
      setPeerPronoun(res.contact.peerPronoun);
      setRelationship(res.contact.relationship);
      setTone(res.contact.tone);
      setCustomNotes(res.contact.customNotes);
      setReplyMode(res.contact.replyMode);
      setAutoWhitelisted(res.autoWhitelisted);
      setPreferredProvider(res.contact.preferredProvider ?? "");
      setPreferredModel(res.contact.preferredModel ?? "");
    },
    [],
  );

  const refreshAll = useCallback(
    async (forceReloadContact = true, silent = false) => {
      if (!silent) {
        setLoadingAction({
          key: "refresh",
          label: "Đang khởi động & bắt sóng 127.0.0.1...",
        });
      }
      setNotice(null);
    try {
      await sendBridge({ type: "COPILOT_GET_HEALTH" });
      setServerOnline(true);
      await loadProviders(false);
    } catch (err) {
      setServerOnline(false);
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Không kết nối được server cục bộ",
      });
    }

    try {
      const state = await sendBridge<ContentState>({
        type: "COPILOT_GET_ACTIVE_TAB_STATE",
      });
      setTabState(state);
      const nextThreadKey = state.activeThread
        ? `${state.activeThread.platform}:${state.activeThread.threadId}`
        : null;
      const threadChanged = nextThreadKey !== loadedThreadKeyRef.current;

      if (state.latestSuggestion) {
        setSuggestion(state.latestSuggestion);
        setDraftText(state.latestSuggestion.decision.replyText);
      } else if (threadChanged || forceReloadContact) {
        setSuggestion(null);
        setDraftText("");
      }

      if (state.activeThread && (forceReloadContact || threadChanged)) {
        loadedThreadKeyRef.current = nextThreadKey;
        await loadContactForThread(
          state.activeThread.platform,
          state.activeThread.threadId,
        );
      } else if (!state.activeThread) {
        loadedThreadKeyRef.current = null;
      }
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Không đọc được trạng thái tab hiện tại",
      });
      } finally {
        if (!silent) {
          setLoadingAction(null);
        }
      }
    },
    [loadContactForThread, loadProviders],
  );

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (serverOnline) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshAll(true, true);
    }, 3000);
    return () => {
      window.clearInterval(timer);
    };
  }, [serverOnline, refreshAll]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) {
      return;
    }
    const listener = (rawMsg: unknown) => {
      const parsed = RuntimeEventSchema.safeParse(rawMsg);
      if (!parsed.success) return;
      if (parsed.data.type === "COPILOT_THREAD_CHANGED") {
        void refreshAll();
      } else if (parsed.data.type === "COPILOT_SUGGESTION_EVENT") {
        setSuggestion(parsed.data.suggestion);
        if (parsed.data.suggestion.decision.replyText) {
          setDraftText(parsed.data.suggestion.decision.replyText);
        }
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    const onTabActivated = () => {
      void refreshAll();
    };
    const onTabUpdated = (
      _tabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
    ) => {
      if (changeInfo.status === "complete" || changeInfo.url) {
        void refreshAll(false);
      }
    };
    chrome.tabs?.onActivated?.addListener(onTabActivated);
    chrome.tabs?.onUpdated?.addListener(onTabUpdated);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
      chrome.tabs?.onActivated?.removeListener(onTabActivated);
      chrome.tabs?.onUpdated?.removeListener(onTabUpdated);
    };
  }, [refreshAll]);

  // Sync provider editor fields when selected editProviderId changes
  const selectedEditProvider: MaskedProvider | undefined = useMemo(
    () => providersState?.providers.find((p) => p.id === editProviderId),
    [providersState, editProviderId],
  );

  const hasActiveDefaultKey = useMemo(() => {
    if (!providersState) return true;
    const activeProvider = providersState.providers.find(
      (p) => p.id === providersState.globalSettings.defaultProviderId,
    );
    if (!activeProvider) return false;
    return !activeProvider.requireApiKey || activeProvider.hasApiKey;
  }, [providersState]);

  useEffect(() => {
    if (!selectedEditProvider) return;
    setEditBaseUrl(selectedEditProvider.baseUrl);
    setEditDefaultModel(selectedEditProvider.defaultModel ?? "");
    setEditApiKey("");
  }, [selectedEditProvider]);

  const availableModelsForThread = useMemo(() => {
    const activePid =
      preferredProvider || providersState?.globalSettings.defaultProviderId || "openai";
    const discovered =
      providersState?.discoveredModels
        ?.find((d) => d.providerId === activePid)
        ?.models.map((m) => m.id) ?? [];
    const fallback =
      providersState?.providers.find((p) => p.id === activePid)?.fallbackModels ?? [];
    return Array.from(new Set([...discovered, ...fallback]));
  }, [preferredProvider, providersState]);

  const availableModelsForGlobal = useMemo(() => {
    const discovered =
      providersState?.discoveredModels
        ?.find((d) => d.providerId === globalProviderId)
        ?.models.map((m) => m.id) ?? [];
    const fallback =
      providersState?.providers.find((p) => p.id === globalProviderId)?.fallbackModels ??
      [];
    return Array.from(new Set([...discovered, ...fallback]));
  }, [globalProviderId, providersState]);

  const handleSaveContact = async (nextOverrides?: {
    replyMode?: ReplyMode;
    autoWhitelisted?: boolean;
  }) => {
    if (!tabState?.activeThread) return;
    setLoadingAction({
      key: "save-contact",
      label: "Đang lưu chiến thuật vào hồ sơ...",
    });
    setNotice(null);
    try {
      const updated = await sendBridge<ContactRecordResponse>({
        type: "COPILOT_UPDATE_CONTACT",
        platform: tabState.activeThread.platform,
        threadId: tabState.activeThread.threadId,
        payload: {
          displayName: tabState.activeThread.threadTitle,
          selfPronoun,
          peerPronoun,
          relationship,
          tone,
          customNotes,
          replyMode: nextOverrides?.replyMode ?? replyMode,
          autoWhitelisted: nextOverrides?.autoWhitelisted ?? autoWhitelisted,
          preferredProvider: preferredProvider.trim() ? preferredProvider.trim() : null,
          preferredModel: preferredModel.trim() ? preferredModel.trim() : null,
        },
      });
      setReplyMode(updated.contact.replyMode);
      setAutoWhitelisted(updated.autoWhitelisted);
      setNotice({ kind: "info", text: "Đã lưu cấu hình cho cuộc trò chuyện." });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Lưu cấu hình thất bại",
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleGenerateSuggestion = async () => {
    setLoadingAction({
      key: "suggest",
      label: "Anh Bảy đang gồng mình nghĩ câu trả lời... SIUUU!",
    });
    setNotice(null);
    try {
      const res = await sendBridge<SuggestReplyResponse>({
        type: "COPILOT_TRIGGER_ACTIVE_TAB_SUGGEST",
        override:
          preferredProvider || preferredModel
            ? {
                providerId: preferredProvider || undefined,
                modelId: preferredModel || undefined,
              }
            : undefined,
      });
      setSuggestion(res);
      if (res.decision.replyText) {
        setDraftText(res.decision.replyText);
      }
      if (!res.safety.allowed) {
        setNotice({ kind: "info", text: res.safety.reason });
      }
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Không tạo được gợi ý",
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleInsertDraft = async () => {
    if (!draftText.trim()) return;
    setLoadingAction({
      key: "insert",
      label: "Đang chuyền bóng vào ô chat...",
    });
    setNotice(null);
    try {
      await sendBridge({
        type: "COPILOT_INSERT_DRAFT",
        text: draftText,
        expectedThreadId: tabState?.activeThread?.threadId,
      });
      setNotice({ kind: "info", text: "Đã chèn bản nháp vào ô nhập chat." });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Không chèn được vào ô chat",
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleSendMessage = async () => {
    if (!draftText.trim()) return;
    setLoadingAction({
      key: "send",
      label: "Đang sút thẳng vào khung thành... SIUUU!",
    });
    setNotice(null);
    try {
      await sendBridge({
        type: "COPILOT_SEND_MESSAGE",
        text: draftText,
        expectedThreadId: tabState?.activeThread?.threadId,
      });
      setNotice({ kind: "info", text: "Đã gửi tin nhắn." });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Không gửi được tin nhắn",
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleGenerateProfile = async () => {
    if (!aiProfilePrompt.trim()) return;
    setLoadingAction({
      key: "gen-profile",
      label: "HLV AI đang đọc chiến thuật đối thủ...",
    });
    setNotice(null);
    try {
      const res = await sendBridge<GenerateProfileResponse>({
        type: "COPILOT_GENERATE_PROFILE",
        description: aiProfilePrompt.trim(),
        threadTitle: tabState?.activeThread?.threadTitle,
        override:
          preferredProvider || preferredModel
            ? {
                providerId: preferredProvider || undefined,
                modelId: preferredModel || undefined,
              }
            : undefined,
      });
      setSelfPronoun(res.profile.selfPronoun);
      setPeerPronoun(res.profile.peerPronoun);
      setRelationship(res.profile.relationship);
      setTone(res.profile.tone);
      setCustomNotes(res.profile.customNotes);
      setNotice({
        kind: "info",
        text: "AI đã điền sẵn cấu hình. Hãy kiểm tra lại rồi bấm 'Lưu hồ sơ liên hệ'.",
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Không tạo được cấu hình bằng AI",
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleSaveGlobalAndProvider = async () => {
    if (!selectedEditProvider) return;
    setLoadingAction({
      key: "save-llm",
      label: "Đang lưu cấu hình LLM vào 127.0.0.1...",
    });
    setNotice(null);
    try {
      const updated = await sendBridge<ProvidersResponse>({
        type: "COPILOT_UPDATE_LLM_SETTINGS",
        payload: {
          globalSettings: {
            defaultProviderId: globalProviderId,
            defaultModelId: globalModelId,
          },
          providers: [
            {
              id: selectedEditProvider.id,
              type: selectedEditProvider.type,
              displayName: selectedEditProvider.displayName,
              baseUrl: editBaseUrl.trim() || selectedEditProvider.baseUrl,
              apiKey: editApiKey.trim() ? editApiKey.trim() : undefined,
              defaultModel: editDefaultModel.trim() ? editDefaultModel.trim() : null,
              enabled: true,
            },
          ],
        },
      });
      setProvidersState(updated);
      setEditApiKey("");
      setNotice({
        kind: "info",
        text: "Đã lưu cấu hình LLM vào server cục bộ 127.0.0.1.",
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Không lưu được cài đặt LLM",
      });
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <div className="app">
      <div className="card brand-card">
        <div className="header">
          <div className="brand-row">
            <img
              src="/icons/icon-128.png"
              alt="Chat 7 Tạ"
              className="brand-avatar"
            />
            <div className="title-block">
              <h1>Chat 7 Tạ</h1>
              <p>
                {tabState?.activeThread
                  ? `${tabState.activeThread.threadTitle} (${tabState.platformId})`
                  : "Mở Messenger Web hoặc Zalo Web để ra sân"}
              </p>
            </div>
          </div>
          <span className={`badge ${serverOnline ? "badge-ok" : "badge-err"}`}>
            {serverOnline ? "127.0.0.1 Đá chính" : "Đang dự bị"}
          </span>
        </div>

        <div className="tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === "chat" ? "active" : ""}`}
            onClick={() => setActiveTab("chat")}
          >
            Trợ lý sân cỏ
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "settings" ? "active" : ""}`}
            onClick={() => setActiveTab("settings")}
          >
            Provider & Model
          </button>
        </div>

        {loadingAction && (
          <div className="loading-bar" role="status" aria-live="polite">
            <span className="spinner" />
            <span>{loadingAction.label}</span>
          </div>
        )}

        {notice && (
          <div
            className={`status-banner ${
              notice.kind === "error" ? "status-error" : "status-info"
            }`}
          >
            {notice.text}
          </div>
        )}

        {!serverOnline && (
          <div className="status-banner status-info">
            <strong>Chưa bật ứng dụng nền:</strong> Hãy nhấp đúp vào file{" "}
            <code>Start-ChatCopilot.bat</code> trong thư mục đã tải về. Hệ thống sẽ tự
            kết nối sau vài giây.
          </div>
        )}

        {serverOnline && !hasActiveDefaultKey && activeTab === "chat" && (
          <div className="status-banner status-info">
            <div style={{ marginBottom: 6 }}>
              <strong>Bước cuối để dùng AI miễn phí:</strong> Bạn chưa nhập API Key cho{" "}
              <strong>{globalProviderId}</strong>.
            </div>
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => setActiveTab("settings")}
            >
              Nhập API Key miễn phí ngay →
            </button>
          </div>
        )}
      </div>

      {activeTab === "chat" ? (
        <>
          <div className="card">
            <div className="header">
              <p className="section-title">Chế độ phản hồi</p>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void refreshAll()}
                disabled={busy}
              >
                {loadingAction?.key === "refresh" ? (
                  <>
                    <span className="spinner" />
                    <span>Đang tải...</span>
                  </>
                ) : (
                  "Làm mới"
                )}
              </button>
            </div>

            <div className="segmented">
              {(["off", "draft", "auto"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`seg-btn ${
                    replyMode === mode
                      ? mode === "auto"
                        ? "active active-auto"
                        : "active"
                      : ""
                  }`}
                  onClick={() => {
                    setReplyMode(mode);
                    void handleSaveContact({ replyMode: mode });
                  }}
                >
                  {mode === "off"
                    ? "Tắt (off)"
                    : mode === "draft"
                      ? "Nháp (draft)"
                      : "Tự động (auto)"}
                </button>
              ))}
            </div>

            {replyMode === "auto" && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={autoWhitelisted}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setAutoWhitelisted(checked);
                    void handleSaveContact({ replyMode: "auto", autoWhitelisted: checked });
                  }}
                />
                <span>
                  Đưa cuộc trò chuyện này vào <strong>whitelist tự động gửi</strong>. Nếu
                  bỏ chọn hoặc bạn đang gõ, hệ thống tự hạ về chế độ nháp an toàn.
                </span>
              </label>
            )}
          </div>

          <div className="card">
            <div className="header">
              <p className="section-title">Bản nháp AI đề xuất</p>
              {suggestion?.route && (
                <span className="badge badge-neutral">
                  {suggestion.route.providerId}/{suggestion.route.modelId}
                </span>
              )}
            </div>

            <textarea
              rows={4}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder="Bấm 'SIUUU! Tạo gợi ý' hoặc chờ tin nhắn mới đến..."
            />

            {suggestion && (
              <p className="hint">
                Độ tin cậy: {Math.round(suggestion.decision.confidence * 100)}% •{" "}
                {suggestion.decision.reason}
              </p>
            )}

            {suggestion?.decision.alternatives &&
              suggestion.decision.alternatives.length > 0 && (
                <div className="field">
                  <span className="hint">Phương án khác (bấm để chọn):</span>
                  <div className="chip-row">
                    {[
                      suggestion.decision.replyText,
                      ...suggestion.decision.alternatives,
                    ]
                      .filter((t, i, arr) => t.trim().length > 0 && arr.indexOf(t) === i)
                      .map((alt) => (
                        <button
                          key={alt}
                          type="button"
                          className={`chip ${draftText === alt ? "active" : ""}`}
                          onClick={() => setDraftText(alt)}
                        >
                          {alt.length > 42 ? `${alt.slice(0, 42)}…` : alt}
                        </button>
                      ))}
                  </div>
                </div>
              )}

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !tabState?.activeThread || !serverOnline}
                onClick={() => void handleGenerateSuggestion()}
              >
                {loadingAction?.key === "suggest" ? (
                  <>
                    <span className="spinner" />
                    <span>Đang nghĩ...</span>
                  </>
                ) : (
                  "SIUUU! Tạo gợi ý"
                )}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || !tabState?.activeThread || !draftText.trim()}
                onClick={() => void handleInsertDraft()}
              >
                {loadingAction?.key === "insert" ? (
                  <>
                    <span className="spinner" />
                    <span>Đang chuyền...</span>
                  </>
                ) : (
                  "Chuyền vào ô chat"
                )}
              </button>
              <button
                type="button"
                className="btn btn-success"
                disabled={busy || !tabState?.activeThread || !draftText.trim()}
                onClick={() => void handleSendMessage()}
              >
                {loadingAction?.key === "send" ? (
                  <>
                    <span className="spinner" />
                    <span>Đang sút...</span>
                  </>
                ) : (
                  "Sút luôn (Gửi)"
                )}
              </button>
            </div>
          </div>

          <div className="card">
            <p className="section-title">Xưng hô, giọng điệu & model riêng</p>

            <div className="field">
              <label>Mẫu nhanh theo mối quan hệ</label>
              <div className="chip-row">
                {PERSONA_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`chip ${relationship === preset.relationship ? "active" : ""}`}
                    onClick={() => {
                      setSelfPronoun(preset.selfPronoun);
                      setPeerPronoun(preset.peerPronoun);
                      setRelationship(preset.relationship);
                      setTone(preset.tone);
                      setCustomNotes(preset.customNotes);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label htmlFor="ai-profile-prompt">Hoặc mô tả để AI tự cấu hình</label>
              <div className="btn-row">
                <input
                  id="ai-profile-prompt"
                  type="text"
                  style={{ flex: 1 }}
                  value={aiProfilePrompt}
                  onChange={(e) => setAiProfilePrompt(e.target.value)}
                  placeholder="VD: người yêu mới quen, xưng anh gọi bé, vui vẻ ngắn gọn"
                />
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busy || !serverOnline || aiProfilePrompt.trim().length < 3}
                  onClick={() => void handleGenerateProfile()}
                >
                  {loadingAction?.key === "gen-profile" ? (
                    <>
                      <span className="spinner" />
                      <span>Đang phân tích...</span>
                    </>
                  ) : (
                    "AI tự điền"
                  )}
                </button>
              </div>
            </div>

            <div className="chip-row">
              {PRONOUN_PRESETS.map((preset) => {
                const isSelected =
                  selfPronoun === preset.self && peerPronoun === preset.peer;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`chip ${isSelected ? "active" : ""}`}
                    onClick={() => {
                      setSelfPronoun(preset.self);
                      setPeerPronoun(preset.peer);
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="row-2">
              <div className="field">
                <label htmlFor="self-pronoun">Tự xưng</label>
                <input
                  id="self-pronoun"
                  type="text"
                  value={selfPronoun}
                  onChange={(e) => setSelfPronoun(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="peer-pronoun">Gọi đối phương</label>
                <input
                  id="peer-pronoun"
                  type="text"
                  value={peerPronoun}
                  onChange={(e) => setPeerPronoun(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="relationship">Mối quan hệ</label>
              <input
                id="relationship"
                type="text"
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                placeholder="VD: bạn thân, người yêu, sếp, khách hàng"
              />
            </div>

            <div className="field">
              <label htmlFor="tone">Giọng điệu</label>
              <input
                id="tone"
                type="text"
                list="tone-presets"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
              />
              <datalist id="tone-presets">
                {TONE_PRESETS.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </div>

            <div className="field">
              <label htmlFor="thread-provider">Provider riêng</label>
              <select
                id="thread-provider"
                value={preferredProvider}
                onChange={(e) => {
                  const nextPid = e.target.value;
                  setPreferredProvider(nextPid);
                  if (!nextPid) {
                    setPreferredModel("");
                  } else {
                    setPreferredModel(pickBestModelForProvider(nextPid, providersState));
                  }
                }}
              >
                <option value="">Mặc định toàn cục</option>
                {(providersState?.providers ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="thread-model">Model ID riêng</label>
              <input
                id="thread-model"
                type="text"
                list="thread-model-options"
                value={preferredModel}
                onChange={(e) => setPreferredModel(e.target.value)}
                placeholder="Theo mặc định"
              />
              {availableModelsForThread.length > 0 && (
                <select
                  aria-label="Chọn nhanh model riêng"
                  value={
                    availableModelsForThread.includes(preferredModel)
                      ? preferredModel
                      : ""
                  }
                  onChange={(e) => {
                    if (e.target.value) setPreferredModel(e.target.value);
                  }}
                >
                  <option value="">-- Chọn nhanh model --</option>
                  {availableModelsForThread.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}
              <datalist id="thread-model-options">
                {availableModelsForThread.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>

            <div className="field">
              <label htmlFor="custom-notes">Ghi chú riêng</label>
              <textarea
                id="custom-notes"
                rows={2}
                value={customNotes}
                onChange={(e) => setCustomNotes(e.target.value)}
                placeholder="VD: Không hứa hẹn lịch hẹn nếu chưa hỏi lại"
              />
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !tabState?.activeThread || !serverOnline}
              onClick={() => void handleSaveContact()}
            >
              {loadingAction?.key === "save-contact" ? (
                <>
                  <span className="spinner" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                "Lưu hồ sơ liên hệ"
              )}
            </button>
          </div>
        </>
      ) : (
        <div className="card">
          <div className="header">
            <p className="section-title">Cấu hình LLM cục bộ</p>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy || !serverOnline}
              onClick={() => void handleDiscoverModels()}
            >
              {loadingAction?.key === "discover" ? (
                <>
                  <span className="spinner" />
                  <span>Đang quét...</span>
                </>
              ) : (
                "Quét danh sách model"
              )}
            </button>
          </div>

          <div className="field">
            <label htmlFor="global-provider">Provider mặc định</label>
            <select
              id="global-provider"
              value={globalProviderId}
              onChange={(e) => {
                const nextPid = e.target.value;
                setGlobalProviderId(nextPid);
                setEditProviderId(nextPid);
                const nextModel = pickBestModelForProvider(nextPid, providersState);
                if (nextModel) {
                  setGlobalModelId(nextModel);
                }
              }}
            >
              {(providersState?.providers ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="global-model">Model ID mặc định</label>
            <input
              id="global-model"
              type="text"
              list="global-model-options"
              value={globalModelId}
              onChange={(e) => setGlobalModelId(e.target.value)}
            />
            {availableModelsForGlobal.length > 0 && (
              <select
                aria-label="Chọn nhanh model mặc định"
                value={
                  availableModelsForGlobal.includes(globalModelId) ? globalModelId : ""
                }
                onChange={(e) => {
                  if (e.target.value) setGlobalModelId(e.target.value);
                }}
              >
                <option value="">-- Chọn nhanh từ danh sách model --</option>
                {availableModelsForGlobal.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}
            <datalist id="global-model-options">
              {availableModelsForGlobal.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>

          <hr style={{ border: "none", borderTop: "1px solid var(--border)", width: "100%" }} />

          <div className="field">
            <label htmlFor="edit-provider">Cấu hình chi tiết provider</label>
            <select
              id="edit-provider"
              value={editProviderId}
              onChange={(e) => setEditProviderId(e.target.value)}
            >
              {(providersState?.providers ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName} ({p.hasApiKey ? p.apiKeyMasked : "Chưa có key"})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="edit-baseurl">Base URL</label>
            <input
              id="edit-baseurl"
              type="url"
              value={editBaseUrl}
              onChange={(e) => setEditBaseUrl(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="edit-default-model">Model gợi ý cho provider này</label>
            <input
              id="edit-default-model"
              type="text"
              value={editDefaultModel}
              onChange={(e) => setEditDefaultModel(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="edit-apikey">
              API Key mới{" "}
              {selectedEditProvider?.hasApiKey
                ? `(Đang lưu cục bộ: ${selectedEditProvider.apiKeyMasked})`
                : "(Chưa thiết lập)"}
            </label>
            <input
              id="edit-apikey"
              type="password"
              value={editApiKey}
              onChange={(e) => setEditApiKey(e.target.value)}
              placeholder="Để trống nếu giữ nguyên key đang lưu trên server"
            />
            <p className="hint">
              Lấy API key miễn phí tại{" "}
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
              >
                Google AI Studio (Gemini)
              </a>{" "}
              hoặc{" "}
              <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer">
                Groq
              </a>
              . Key chỉ lưu cục bộ trên máy bạn (127.0.0.1), không gửi đi đâu khác.
            </p>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !serverOnline}
            onClick={() => void handleSaveGlobalAndProvider()}
          >
            {loadingAction?.key === "save-llm" ? (
              <>
                <span className="spinner" />
                <span>Đang lưu...</span>
              </>
            ) : (
              "Lưu cài đặt LLM"
            )}
          </button>
        </div>
      )}
    </div>
  );
}
