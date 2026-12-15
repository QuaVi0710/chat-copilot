import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    conditions: ["development"],
    alias: {
      "@chat-copilot/core": resolve(rootDir, "packages/core/src/index.ts"),
      "@chat-copilot/dom-utils": resolve(rootDir, "packages/dom-utils/src/index.ts"),
      "@chat-copilot/llm-router": resolve(rootDir, "packages/llm-router/src/index.ts"),
      "@chat-copilot/adapter-mock-chat": resolve(
        rootDir,
        "packages/adapters/mock-chat/src/index.ts",
      ),
      "@chat-copilot/adapter-messenger-web": resolve(
        rootDir,
        "packages/adapters/messenger-web/src/index.ts",
      ),
      "@chat-copilot/adapter-zalo-web": resolve(
        rootDir,
        "packages/adapters/zalo-web/src/index.ts",
      ),
    },
  },
  test: {
    environment: "node",
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts"],
  },
});
