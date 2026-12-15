import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const rootDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(rootDir, "../..");

export default defineConfig({
  root: rootDir,
  publicDir: false,
  resolve: {
    conditions: ["development"],
    alias: {
      "@chat-copilot/core": resolve(repoRoot, "packages/core/src/index.ts"),
      "@chat-copilot/dom-utils": resolve(repoRoot, "packages/dom-utils/src/index.ts"),
      "@chat-copilot/adapter-messenger-web": resolve(
        repoRoot,
        "packages/adapters/messenger-web/src/index.ts",
      ),
      "@chat-copilot/adapter-zalo-web": resolve(
        repoRoot,
        "packages/adapters/zalo-web/src/index.ts",
      ),
    },
  },
  build: {
    outDir: resolve(rootDir, "dist"),
    emptyOutDir: false,
    lib: {
      entry: resolve(rootDir, "src/content/index.ts"),
      name: "ChatCopilotContent",
      formats: ["iife"],
      fileName: () => "content.js",
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
