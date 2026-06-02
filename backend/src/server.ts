import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import crypto from "crypto";
import { env } from "./env.js";
import { runWorkflow } from "./graph/workflow.js";
import { RewriteRequest, ApproveStyleRequest } from "./types/payload.js";
import { ensureSchema, insertExample } from "./vector/store.js";
import { generateWithGemini, embedWithGeminiDirect } from "./clients/gemini.js";
import { openRouterChat } from "./clients/openrouter.js";
import { hashPHI } from "./utils/hash.js";
import pino from "pino";

const log = pino({ level: env.LOG_LEVEL });

export function buildApp() {
  ensureSchema();

  const app = Fastify({ logger: log });

  app.register(rateLimit, { max: 30, timeWindow: "1 minute" });

  // Auth hook — skip for health endpoint
  app.addHook("preHandler", async (request, reply) => {
    if (request.url === "/health" || request.url === "/test-embed") return;
    const auth = request.headers["authorization"];
    if (!auth || auth !== `Bearer ${env.BACKEND_API_KEY}`) {
      return reply.code(401).send({ status: "error", message: "unauthorized" });
    }
  });

  app.get("/health", async () => ({
    status: "ok",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  }));

  app.post<{ Body: RewriteRequest }>("/rewrite", async (request, reply) => {
    const traceId = request.body.traceId || crypto.randomUUID();
    const docHash = hashPHI(request.body.docId);
    const commentHash = hashPHI(request.body.commentId);
    const reqLog = log.child({ traceId, docId: docHash, commentId: commentHash });
    const start = Date.now();

    try {
      reqLog.info("rewrite started");
      const result = await runWorkflow({ ...request.body, traceId });
      reqLog.info({ ms: Date.now() - start, usedControlledRewrite: result.usedControlledRewrite }, "rewrite succeeded");
      return reply.send({
        status: "ok",
        suggestion: result.suggestion,
        judge: result.judge,
        usedControlledRewrite: result.usedControlledRewrite,
      });
    } catch (e: any) {
      reqLog.error({ err: e, ms: Date.now() - start }, "rewrite failed");
      // Best-attempt: return partial draft with warning if available
      const partialDraft = e?.partialDraft as string | undefined;
      if (partialDraft) {
        return reply.code(200).send({
          status: "error",
          message: e?.message || "internal error",
          suggestion: `\u26a0\ufe0f ${partialDraft}`,
          usedControlledRewrite: false,
        });
      }
      return reply.code(500).send({
        status: "error",
        message: e?.message || "internal error",
      });
    }
  });

  // Seed style guide — accepts text blocks from approved blogs,
  // generates embeddings, and stores as style examples
  app.post<{ Body: { blocks: string[]; docMeta?: { tone?: string; topic?: string } } }>(
    "/seed-style",
    async (request, reply) => {
      const { blocks, docMeta } = request.body;
      if (!blocks || !Array.isArray(blocks) || blocks.length === 0) {
        return reply.code(400).send({ status: "error", message: "blocks array required" });
      }

      const seedLog = log.child({ endpoint: "seed-style" });
      seedLog.info({ blockCount: blocks.length }, "seed-style started");
      let stored = 0;
      let skippedShort = 0;
      const errors: string[] = [];

      for (let i = 0; i < blocks.length; i++) {
        const text = blocks[i].trim();
        if (!text || text.length < 20) {
          skippedShort++;
          continue;
        }

        try {
          // Use direct embed (no circuit breaker) for batch operations
          const embedding = await embedWithGeminiDirect(text);
          const id = crypto.randomUUID();
          insertExample({
            id,
            intent: ["style-reference"],
            medical_topic: docMeta?.topic,
            tone: docMeta?.tone,
            approved: true,
            input: text,
            output: text,
            embedding,
          });
          stored++;
          seedLog.info({ i: i + 1, total: blocks.length, stored }, "embedded block");
        } catch (e: any) {
          const errMsg = e?.message || String(e);
          seedLog.error({ err: errMsg, blockIndex: i, textLen: text.length, textPreview: text.slice(0, 80) }, "failed to embed block");
          errors.push(`Block ${i}: ${errMsg}`);
        }

        // Small delay between API calls to avoid rate limits
        if (i < blocks.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }

      seedLog.info({ stored, total: blocks.length, skippedShort, errorCount: errors.length }, "seed-style complete");
      return reply.send({
        status: stored > 0 ? "ok" : "error",
        message: errors.length > 0 ? errors[0] : (stored > 0 ? "ok" : "all blocks failed"),
        stored,
        total: blocks.length,
        skippedShort,
        errors: errors.length > 0 ? errors.slice(0, 5) : undefined,
      });
    }
  );

  // Approve style — accepts human-approved comment+response pairs from Google Sheet,
  // embeds them, and stores as style examples for future retrieval
  app.post<{ Body: ApproveStyleRequest }>("/approve-style", async (request, reply) => {
    const { pairs } = request.body;
    if (!pairs || !Array.isArray(pairs) || pairs.length === 0) {
      return reply.code(400).send({ status: "error", message: "pairs array required" });
    }

    const approveLog = log.child({ endpoint: "approve-style" });
    approveLog.info({ pairCount: pairs.length }, "approve-style started");

    let stored = 0;
    const errors: string[] = [];

    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i];
      if (!pair.originalText || !pair.aiResponse) {
        errors.push(`Pair ${i}: missing originalText or aiResponse`);
        continue;
      }

      try {
        const embedding = await embedWithGeminiDirect(pair.originalText);
        const id = crypto.randomUUID();

        // Classify intent from the editor comment
        let intent: string[] = ["general"];
        try {
          const intentRaw = await generateWithGemini({
            model: env.WRITER_MODEL,
            systemPrompt: "Classify intents",
            userPrompt: `Editor comment: ${pair.editorComment}\nPick all applicable intents from [tone, clarity, grammar, brevity, expansion, seo, general]. Return JSON array of strings only.`,
            temperature: 0,
            topP: 0.1,
            maxOutputTokens: 100,
          });
          intent = JSON.parse(intentRaw);
        } catch {
          // Keep default ["general"]
        }

        insertExample({
          id,
          intent,
          medical_topic: pair.docMeta?.topic,
          tone: pair.docMeta?.tone,
          approved: true,
          input: pair.originalText,
          output: pair.aiResponse,
          embedding,
        });
        stored++;
        approveLog.info({ i: i + 1, stored }, "stored approved pair");
      } catch (e: any) {
        const errMsg = e?.message || String(e);
        approveLog.error({ err: errMsg, pairIndex: i }, "failed to store approved pair");
        errors.push(`Pair ${i}: ${errMsg}`);
      }

      // Rate limit delay between embedding calls
      if (i < pairs.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    approveLog.info({ stored, total: pairs.length, errorCount: errors.length }, "approve-style complete");
    return reply.send({
      status: stored > 0 ? "ok" : "error",
      message: errors.length > 0 ? errors[0] : "ok",
      stored,
      total: pairs.length,
      errors: errors.length > 0 ? errors.slice(0, 5) : undefined,
    });
  });

  // Diagnostic: test a single embedding
  app.get("/test-embed", async (_request, reply) => {
    try {
      const vec = await embedWithGeminiDirect("This is a test sentence for embedding.");
      return reply.send({ status: "ok", dimensions: vec.length, sample: vec.slice(0, 3) });
    } catch (e: any) {
      return reply.code(500).send({ status: "error", message: e?.message || String(e) });
    }
  });

  return app;
}

async function startupHealthCheck() {
  log.info("Running startup health checks...");

  // Check Gemini
  try {
    await generateWithGemini({
      model: env.WRITER_MODEL,
      systemPrompt: "ping",
      userPrompt: "Reply OK",
      temperature: 0,
      maxOutputTokens: 5,
    });
    log.info("Gemini reachable");
  } catch (e: any) {
    log.error({ err: e.message }, "Gemini NOT reachable at startup");
  }

  // Check OpenRouter judge
  try {
    await openRouterChat(env.JUDGE_MODEL, [{ role: "user", content: "Reply OK" }], 0);
    log.info({ model: env.JUDGE_MODEL }, "OpenRouter judge reachable");
  } catch {
    log.warn({ model: env.JUDGE_MODEL }, "Primary judge unreachable, checking fallback...");
    try {
      await openRouterChat(env.JUDGE_FALLBACK, [{ role: "user", content: "Reply OK" }], 0);
      log.info({ model: env.JUDGE_FALLBACK }, "Fallback judge reachable");
    } catch (e: any) {
      log.error({ err: e.message }, "Both judge models unreachable at startup");
    }
  }
}

// Only start server if this file is the entry point (not imported by tests)
const isMain = process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js");
if (isMain) {
  const app = buildApp();
  const port = Number(env.PORT);
  await startupHealthCheck();
  app.listen({ port, host: "0.0.0.0" }).then(() => {
    log.info({ port }, "server listening");
  });
}
