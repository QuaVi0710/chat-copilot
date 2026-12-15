import { MessengerWebAdapter } from "@chat-copilot/adapter-messenger-web";
import { ZaloWebAdapter } from "@chat-copilot/adapter-zalo-web";
import { ChatPlatformAdapter, PlatformId } from "@chat-copilot/core";

export interface PlatformAdapterRegistration {
  platformId: PlatformId;
  matchesUrl: (url: URL) => boolean;
  createAdapter: () => ChatPlatformAdapter;
}

/**
 * Single registration point for all supported web chat platform adapters.
 * Adding a new platform adapter requires 1 workspace package + 1 entry here.
 */
export const PLATFORM_ADAPTER_REGISTRY: readonly PlatformAdapterRegistration[] = [
  {
    platformId: "messenger-web",
    matchesUrl: (url) =>
      url.hostname === "www.messenger.com" ||
      (url.hostname === "www.facebook.com" && url.pathname.startsWith("/messages")),
    createAdapter: () => new MessengerWebAdapter(),
  },
  {
    platformId: "zalo-web",
    matchesUrl: (url) => url.hostname === "chat.zalo.me",
    createAdapter: () => new ZaloWebAdapter(),
  },
];

export function resolveAdapterForUrl(rawUrl: string): ChatPlatformAdapter | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  for (const registration of PLATFORM_ADAPTER_REGISTRY) {
    if (registration.matchesUrl(parsed)) {
      return registration.createAdapter();
    }
  }
  return null;
}
