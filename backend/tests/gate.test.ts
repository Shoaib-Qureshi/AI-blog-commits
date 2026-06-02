import { describe, it, expect, vi } from "vitest";

// Mock env and heavy deps (hoisted before static imports)
vi.mock("../src/env.js", () => ({
  env: {
    BACKEND_API_KEY: "test",
    GEMINI_API_KEY: "test",
    OPENROUTER_API_KEY: "test",
    WRITER_MODEL: "gemini-2.5-flash",
    WRITER_FALLBACK: "test",
    WRITER_FALLBACK_2: "test",
    JUDGE_MODEL: "test",
    JUDGE_FALLBACK: "test",
    EMBEDDING_MODEL: "text-embedding-004",
    SQLITE_PATH: ":memory:",
    LOG_LEVEL: "silent",
    MODEL_TIMEOUT_MS: "30000",
    CIRCUIT_BREAKER_THRESHOLD: "3",
  },
}));
vi.mock("../src/clients/gemini.js", () => ({
  generateWithGemini: vi.fn(),
  embedWithGemini: vi.fn(),
}));
vi.mock("../src/clients/openrouter.js", () => ({
  openRouterChat: vi.fn(),
}));
vi.mock("../src/vector/store.js", () => ({
  retrieveExamples: vi.fn().mockReturnValue([]),
  insertExample: vi.fn(),
}));

import { needsRetry } from "../src/graph/workflow.js";

describe("gate logic", () => {
  it("retries when meaning validator fails", () => {
    const state: any = { validators: { meaning: "FAIL", instruction: "PASS", seo: "PASS" } };
    expect(needsRetry(state)).toBe(true);
  });

  it("does not retry when all pass", () => {
    const state: any = { validators: { meaning: "PASS", instruction: "PASS", seo: "PASS" } };
    expect(needsRetry(state)).toBe(false);
  });
});
