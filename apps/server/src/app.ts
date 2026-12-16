import { ReplyDecisionParseError } from "@chat-copilot/core";
import { LLMProviderError } from "@chat-copilot/llm-router";
import Fastify, { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import {
  ContactRouteParamsSchema,
  GenerateProfileBodySchema,
  ListLogsQuerySchema,
  ListProvidersQuerySchema,
  SuggestReplyBodySchema,
  UpdateContactBodySchema,
  UpdateLLMSettingsBodySchema,
} from "./schemas/http-schemas.js";
import {
  BadRequestError,
  CopilotRuntime,
  CopilotRuntimeOptions,
} from "./services/copilot-runtime.js";

export const DEFAULT_SERVER_HOST = "127.0.0.1";
export const DEFAULT_SERVER_PORT = 3847;

const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

export function assertLoopbackHost(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(
      `Refusing to bind non-loopback host "${host}". Server must bind to 127.0.0.1.`,
    );
  }
  return host;
}

function isAllowedOrigin(origin: string): boolean {
  return (
    origin.startsWith("chrome-extension://") ||
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)
  );
}

export interface CreateServerAppOptions extends CopilotRuntimeOptions {
  logger?: boolean;
}

export interface ServerAppContext {
  app: FastifyInstance;
  runtime: CopilotRuntime;
}

export function createServerApp(options: CreateServerAppOptions): ServerAppContext {
  const startTime = Date.now();
  const runtime = new CopilotRuntime({
    dbPath: options.dbPath,
    fetchFn: options.fetchFn,
    safetyGuardConfig: options.safetyGuardConfig,
    promptBuilderConfig: options.promptBuilderConfig,
  });

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 1024 * 1024, // 1 MiB max payload
  });

  // Restrict browser CORS strictly to extension origins and local loopback
  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Vary", "Origin");
      reply.header("Access-Control-Allow-Methods", "GET,PUT,POST,OPTIONS");
      reply.header("Access-Control-Allow-Headers", "Content-Type");
    }

    if (request.method === "OPTIONS") {
      if (origin && !isAllowedOrigin(origin)) {
        return reply.status(403).send({ error: "Origin not allowed" });
      }
      return reply.status(204).send();
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        issues: error.issues,
      });
    }

    if (error instanceof BadRequestError) {
      return reply.status(400).send({
        error: error.message,
        code: "BAD_REQUEST",
      });
    }

    if (error instanceof LLMProviderError) {
      return reply.status(502).send({
        error: error.message,
        code: "LLM_PROVIDER_ERROR",
        providerId: error.providerId,
        upstreamStatus: error.statusCode,
        retryable: error.retryable,
      });
    }

    if (error instanceof ReplyDecisionParseError) {
      return reply.status(502).send({
        error: error.message,
        code: "INVALID_LLM_OUTPUT",
      });
    }

    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;
    const message = error instanceof Error ? error.message : "Internal server error";
    return reply.status(statusCode).send({
      error: message,
      code: "INTERNAL_ERROR",
    });
  });

  app.addHook("onClose", async () => {
    runtime.close();
  });

  app.get("/health", async () => ({
    ok: true,
    service: "chat-copilot-server",
    host: DEFAULT_SERVER_HOST,
    uptimeMs: Math.max(0, Date.now() - startTime),
    timestamp: Date.now(),
  }));

  app.get("/api/providers", async (request) => {
    const query = ListProvidersQuerySchema.parse(request.query ?? {});
    return runtime.getProvidersView(query.discoverModels);
  });

  app.put("/api/settings/llm", async (request) => {
    const body = UpdateLLMSettingsBodySchema.parse(request.body);
    return runtime.updateLLMSettings(body);
  });

  app.get("/api/contacts/:platform/:threadId", async (request) => {
    const params = ContactRouteParamsSchema.parse(request.params);
    return runtime.getContact(params.platform, params.threadId);
  });

  app.put("/api/contacts/:platform/:threadId", async (request) => {
    const params = ContactRouteParamsSchema.parse(request.params);
    const body = UpdateContactBodySchema.parse(request.body ?? {});
    return runtime.upsertContact(params.platform, params.threadId, body);
  });

  app.post("/api/contacts/generate-profile", async (request) => {
    const body = GenerateProfileBodySchema.parse(request.body);
    return runtime.generateContactProfile(body);
  });

  app.post("/api/replies/suggest", async (request) => {
    const body = SuggestReplyBodySchema.parse(request.body);
    return runtime.suggestReply({
      snapshot: body.snapshot,
      triggerSource: body.triggerSource,
      override: body.override,
    });
  });

  app.get("/api/logs", async (request) => {
    const query = ListLogsQuerySchema.parse(request.query ?? {});
    return {
      logs: runtime.listLogs(query),
    };
  });

  return { app, runtime };
}
