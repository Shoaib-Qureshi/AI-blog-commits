import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

// Mock environment
vi.stubEnv("BACKEND_API_KEY", "test-key");
vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
vi.stubEnv("WRITER_MODEL", "gemini-2.5-flash");
vi.stubEnv("WRITER_FALLBACK", "openai/gpt-oss-120b:free");
vi.stubEnv("WRITER_FALLBACK_2", "openai/gpt-oss-20b:free");
vi.stubEnv("JUDGE_MODEL", "openai/gpt-oss-120b:free");
vi.stubEnv("JUDGE_FALLBACK", "qwen/qwen-2.5-72b-instruct:free");
vi.stubEnv("EMBEDDING_MODEL", "text-embedding-004");
vi.stubEnv("SQLITE_PATH", ":memory:");
vi.stubEnv("LOG_LEVEL", "silent");
vi.stubEnv("MODEL_TIMEOUT_MS", "30000");
vi.stubEnv("CIRCUIT_BREAKER_THRESHOLD", "3");

// Mock workflow to avoid real AI calls
vi.mock("../src/graph/workflow.js", () => ({
  runWorkflow: vi.fn().mockResolvedValue({
    suggestion: "Improved text here.",
    judge: { meaning_preserved: true, instruction_followed: true, medical_safety_ok: true, seo_acceptable: true, confidence: "high" },
    usedControlledRewrite: false,
  }),
}));

// Mock vector store
vi.mock("../src/vector/store.js", () => ({
  ensureSchema: vi.fn(),
  retrieveExamples: vi.fn().mockReturnValue([]),
  insertExample: vi.fn(),
  closeDb: vi.fn(),
}));

// Mock AI clients (they get imported by server.ts)
vi.mock("../src/clients/gemini.js", () => ({
  generateWithGemini: vi.fn().mockResolvedValue("OK"),
  embedWithGemini: vi.fn().mockResolvedValue(new Array(768).fill(0)),
}));
vi.mock("../src/clients/openrouter.js", () => ({
  openRouterChat: vi.fn().mockResolvedValue("OK"),
}));

let app: any;

beforeAll(async () => {
  const { buildApp } = await import("../src/server.js");
  app = buildApp();
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe("POST /rewrite", () => {
  it("returns 401 without authorization header", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/rewrite",
      payload: { docId: "d1", commentId: "c1", originalText: "test", editorComment: "fix" },
    });
    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body);
    expect(body.status).toBe("error");
    expect(body.message).toBe("unauthorized");
  });

  it("returns 401 with wrong key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/rewrite",
      headers: { authorization: "Bearer wrong-key" },
      payload: { docId: "d1", commentId: "c1", originalText: "test", editorComment: "fix" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 200 with valid auth and payload", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/rewrite",
      headers: { authorization: "Bearer test-key" },
      payload: {
        docId: "doc-123",
        commentId: "comment-456",
        originalText: "High blood pressure is a common condition.",
        editorComment: "Make this more accessible",
      },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe("ok");
    expect(body.suggestion).toBeDefined();
    expect(typeof body.suggestion).toBe("string");
    expect(body.judge).toBeDefined();
    expect(body.usedControlledRewrite).toBeDefined();
  });

  it("response matches RewriteResponse schema", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/rewrite",
      headers: { authorization: "Bearer test-key" },
      payload: {
        docId: "d1",
        commentId: "c1",
        originalText: "test text",
        editorComment: "improve",
        seoKeywords: ["keyword1"],
        docMeta: { tone: "professional", topic: "health" },
      },
    });
    const body = JSON.parse(res.body);
    expect(body).toHaveProperty("status");
    expect(body).toHaveProperty("suggestion");
    expect(body).toHaveProperty("judge");
    expect(body).toHaveProperty("usedControlledRewrite");
    expect(["ok", "error"]).toContain(body.status);
  });
});

describe("GET /health", () => {
  it("returns health status without auth", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/health",
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe("ok");
    expect(body).toHaveProperty("uptime");
    expect(body).toHaveProperty("timestamp");
  });
});
