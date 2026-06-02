import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock environment before importing anything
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

// Mock the AI clients
vi.mock("../src/clients/gemini.js", () => {
  let callCount = 0;
  return {
    generateWithGemini: vi.fn().mockImplementation(async (opts: any) => {
      callCount++;
      const prompt = opts.userPrompt || "";

      // Analyzer: return intents
      if (prompt.includes("Editor comment:")) {
        return '["clarity", "general"]';
      }
      // Safety gate: return facts
      if (prompt.includes("Extract key medical facts")) {
        return '{"facts": ["test fact"], "must_not_change": ["term1"], "ambiguous": false}';
      }
      // Writer: return draft
      if (prompt.includes("Rewrite the highlighted text")) {
        return "Improved rewritten text about the topic.";
      }
      // Validator meaning
      if (prompt.includes("preserve all medical meaning")) {
        return "PASS";
      }
      // Validator instruction
      if (prompt.includes("follow these instructions")) {
        return "PASS";
      }
      // Validator SEO
      if (prompt.includes("keywords appear")) {
        return "PASS";
      }
      // Controlled rewrite
      if (prompt.includes("Rewrite again fixing")) {
        return "Fixed rewrite text.";
      }
      return "default response";
    }),
    embedWithGemini: vi.fn().mockResolvedValue(new Array(768).fill(0)),
  };
});

vi.mock("../src/clients/openrouter.js", () => ({
  openRouterChat: vi.fn().mockResolvedValue(
    JSON.stringify({
      meaning_preserved: true,
      instruction_followed: true,
      medical_safety_ok: true,
      seo_acceptable: true,
      confidence: "high",
    })
  ),
}));

// Mock vector store to avoid SQLite dependency in tests
vi.mock("../src/vector/store.js", () => ({
  ensureSchema: vi.fn(),
  retrieveExamples: vi.fn().mockReturnValue([]),
  insertExample: vi.fn(),
  closeDb: vi.fn(),
}));

describe("workflow integration", () => {
  it("runs full pipeline and returns suggestion", { timeout: 30000 }, async () => {
    const { runWorkflow } = await import("../src/graph/workflow.js");

    const result = await runWorkflow({
      docId: "test-doc-id",
      commentId: "test-comment-id",
      originalText: "High blood pressure affects millions of adults worldwide.",
      editorComment: "Make this clearer and more accessible",
      seoKeywords: [],
      traceId: "test-trace-1",
    });

    expect(result.suggestion).toBeDefined();
    expect(typeof result.suggestion).toBe("string");
    expect(result.suggestion!.length).toBeGreaterThan(0);
    expect(result.judge).toBeDefined();
    expect(result.judge.meaning_preserved).toBe(true);
  });

  it("does not auto-store — defers to human approval workflow", { timeout: 30000 }, async () => {
    const { insertExample } = await import("../src/vector/store.js");
    const { runWorkflow } = await import("../src/graph/workflow.js");

    await runWorkflow({
      docId: "test-doc",
      commentId: "test-comment",
      originalText: "Test text for storage.",
      editorComment: "improve clarity",
      traceId: "test-trace-2",
    });

    // Auto-store removed: style DB insertion now happens via /approve-style endpoint
    expect(insertExample).not.toHaveBeenCalled();
  });
});
