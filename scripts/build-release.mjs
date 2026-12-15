import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const releaseDir = join(rootDir, "dist-release");
const portableDir = join(releaseDir, "chat-copilot-windows");
const extensionStageDir = join(portableDir, "extension");
const runtimeDir = join(portableDir, "runtime");

rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(runtimeDir, { recursive: true });

// 1. Bundle apps/server into a single CJS file with zero node_modules needed at runtime.
await build({
  entryPoints: [join(rootDir, "apps", "server", "src", "main.ts")],
  outfile: join(portableDir, "server.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["node:*"],
  alias: {
    "@chat-copilot/core": join(rootDir, "packages", "core", "src", "index.ts"),
    "@chat-copilot/llm-router": join(
      rootDir,
      "packages",
      "llm-router",
      "src",
      "index.ts",
    ),
  },
  logLevel: "info",
});

// 2. Copy built Chrome Extension MV3 output into portable/extension.
cpSync(join(rootDir, "apps", "extension", "dist"), extensionStageDir, {
  recursive: true,
});

// 3. Bundle current Node.js runtime so end users do not need to install Node or pnpm.
if (process.platform === "win32") {
  cpSync(process.execPath, join(runtimeDir, "node.exe"));
}

// 4. Write 1-click launcher and quick-start guide for non-technical users.
const batContent = [
  "@echo off",
  "chcp 65001 >nul",
  "title Chat Copilot - Local AI Server",
  'cd /d "%~dp0"',
  "echo ========================================================",
  "echo   CHAT COPILOT - SERVER CUC BO (127.0.0.1:3847)",
  "echo   Giu cua so nay mo trong khi dung Messenger / Zalo.",
  "echo   Du lieu va API key duoc luu an toan tren may ban.",
  "echo ========================================================",
  "echo.",
  'if exist "runtime\\node.exe" (',
  '  "runtime\\node.exe" server.cjs',
  ") else (",
  "  node server.cjs",
  ")",
  "if %ERRORLEVEL% NEQ 0 (",
  "  echo.",
  "  echo Server da dung voi ma loi %ERRORLEVEL%.",
  "  pause",
  ")",
  "",
].join("\r\n");

writeFileSync(join(portableDir, "Start-ChatCopilot.bat"), batContent, "utf8");

const quickGuide = [
  "CHAT COPILOT - HUONG DAN CAI DAT NHANH (MIEN PHI 100%)",
  "======================================================",
  "",
  "BUOC 1: BAT SERVER CUC BO",
  "- Nhap dup chuot vao file: Start-ChatCopilot.bat",
  "- Giu cua so den mo (hien 'Server listening at http://127.0.0.1:3847').",
  "",
  "BUOC 2: CAI EXTENSION VAO CHROME / EDGE / COC COC",
  "1. Mo trinh duyet, go len thanh dia chi: chrome://extensions/",
  "2. Bat cong tac 'Developer mode' (Che do danh cho nha phat trien) o goc tren phai.",
  "3. Bam 'Load unpacked' (Tai tien ich da giai nen) -> chon thu muc 'extension' ben canh file nay.",
  "4. Bam icon manh ghep tren thanh trinh duyet va ghim 'Chat Copilot'.",
  "",
  "BUOC 3: LAY API KEY MIEN PHI VA SU DUNG",
  "1. Mo tab Messenger Web (messenger.com / facebook.com/messages) hoac Zalo Web (chat.zalo.me).",
  "2. Bam icon Chat Copilot de mo Side Panel -> sang tab 'Provider & Model'.",
  "3. Lay key mien phi tai https://aistudio.google.com/apikey (khong can the tin dung).",
  "4. Dan API key vao o 'API Key moi', chon Provider mac dinh = Google Gemini,",
  "   Model ID mac dinh = gemini-3.8-flash (hoac bam 'Quet danh sach model'), roi bam 'Luu cai dat LLM'.",
  "",
  "Luu y an toan:",
  "- Mac dinh la che do 'Nhap (draft)': chi tao goi y, khong tu gui.",
  "- Du lieu luu tai %LOCALAPPDATA%\\ChatCopilot\\chat-copilot.sqlite (khong mat khi cap nhat).",
  "",
].join("\r\n");

writeFileSync(join(portableDir, "HUONG-DAN-NHANH.txt"), quickGuide, "utf8");

// 5. Create distributable ZIP archives on Windows.
if (process.platform === "win32") {
  const portableZip = join(releaseDir, "chat-copilot-windows-portable.zip");
  const extensionZip = join(releaseDir, "chat-copilot-extension.zip");

  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `$ProgressPreference = 'SilentlyContinue'; Compress-Archive -Path '${portableDir}\\*' -DestinationPath '${portableZip}' -Force`,
    ],
    { stdio: "inherit" },
  );
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `$ProgressPreference = 'SilentlyContinue'; Compress-Archive -Path '${extensionStageDir}\\*' -DestinationPath '${extensionZip}' -Force`,
    ],
    { stdio: "inherit" },
  );
}

console.log(`Release artifacts written to: ${releaseDir}`);
