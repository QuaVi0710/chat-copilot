import {
  assertLoopbackHost,
  createServerApp,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
} from "./app.js";
import { resolveDefaultDbPath } from "./db/database.js";

async function main(): Promise<void> {
  const host = assertLoopbackHost(
    process.env["CHAT_COPILOT_HOST"] ?? DEFAULT_SERVER_HOST,
  );
  const port = Number(process.env["CHAT_COPILOT_PORT"] ?? DEFAULT_SERVER_PORT);
  const dbPath = resolveDefaultDbPath();

  const { app } = createServerApp({
    dbPath,
    logger: true,
  });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  try {
    await app.listen({ host, port });
    console.log(`Chat Copilot local server running at http://${host}:${port}`);
    console.log(`SQLite database: ${dbPath}`);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "EADDRINUSE") {
      console.error(
        `Port ${port} is already in use. Chat Copilot server may already be running in another window.`,
      );
      process.exit(1);
    }
    throw error;
  }
}

void main();
