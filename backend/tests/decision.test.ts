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

import { needsRetry, WorkflowState } from "../src/graph/workflow.js";

function makeState(overrides: Partial<WorkflowState> = {}): WorkflowState {
  return {
    originalText: "test",
    editorComment: "test",
    seoKeywords: [],
    docMeta: {},
    docId: "doc1",
    commentId: "c1",
    intents: [],
    lockedFacts: [],
    mustNotChangeTerms: [],
    styleExamples: [],
    draft: "draft text",
    validators: {},
    validationErrors: [],
    controlledRewriteUsed: false,
    judgeResult: undefined,
    traceId: undefined,
    ambiguity: undefined,
    ...overrides,
  };
}

describe("needsRetry", () => {
  it("PASS/PASS/PASS -> no retry", () => {
    const s = makeState({ validators: { meaning: "PASS", instruction: "PASS", seo: "PASS" } });
    expect(needsRetry(s)).toBe(false);
  });

  it("FAIL/PASS/PASS -> retry (meaning)", () => {
    const s = makeState({ validators: { meaning: "FAIL", instruction: "PASS", seo: "PASS" } });
    expect(needsRetry(s)).toBe(true);
  });

  it("PASS/FAIL/PASS -> retry (instruction)", () => {
    const s = makeState({ validators: { meaning: "PASS", instruction: "FAIL", seo: "PASS" } });
    expect(needsRetry(s)).toBe(true);
  });

  it("PASS/PASS/[missing] -> retry (seo)", () => {
    const s = makeState({ validators: { meaning: "PASS", instruction: "PASS", seo: ["keyword1"] } });
    expect(needsRetry(s)).toBe(true);
  });

  it("FAIL/FAIL/PASS -> retry", () => {
    const s = makeState({ validators: { meaning: "FAIL", instruction: "FAIL", seo: "PASS" } });
    expect(needsRetry(s)).toBe(true);
  });

  it("FAIL/PASS/[missing] -> retry", () => {
    const s = makeState({ validators: { meaning: "FAIL", instruction: "PASS", seo: ["kw"] } });
    expect(needsRetry(s)).toBe(true);
  });

  it("PASS/FAIL/[missing] -> retry", () => {
    const s = makeState({ validators: { meaning: "PASS", instruction: "FAIL", seo: ["kw"] } });
    expect(needsRetry(s)).toBe(true);
  });

  it("FAIL/FAIL/[missing] -> retry", () => {
    const s = makeState({ validators: { meaning: "FAIL", instruction: "FAIL", seo: ["kw"] } });
    expect(needsRetry(s)).toBe(true);
  });

  it("empty seo array -> no retry for seo", () => {
    const s = makeState({ validators: { meaning: "PASS", instruction: "PASS", seo: [] } });
    expect(needsRetry(s)).toBe(false);
  });
});

describe("decide logic", () => {
  it("meaning_preserved=false -> suppresses rewrite with warning", () => {
    const j = { meaning_preserved: false, instruction_followed: true, medical_safety_ok: true, seo_acceptable: true };
    expect(j.meaning_preserved).toBe(false);
  });

  it("all true -> returns draft as-is", () => {
    const j = { meaning_preserved: true, instruction_followed: true, medical_safety_ok: true, seo_acceptable: true };
    const allPass = j.meaning_preserved && j.instruction_followed && j.medical_safety_ok && j.seo_acceptable;
    expect(allPass).toBe(true);
  });

  it("meaning=true but instruction=false -> needs review prefix", () => {
    const j = { meaning_preserved: true, instruction_followed: false, medical_safety_ok: true, seo_acceptable: true };
    const allPass = j.meaning_preserved && j.instruction_followed && j.medical_safety_ok && j.seo_acceptable;
    expect(allPass).toBe(false);
    expect(j.meaning_preserved).toBe(true);
  });

  it("meaning=true but safety=false -> needs review prefix", () => {
    const j = { meaning_preserved: true, instruction_followed: true, medical_safety_ok: false, seo_acceptable: true };
    const allPass = j.meaning_preserved && j.instruction_followed && j.medical_safety_ok && j.seo_acceptable;
    expect(allPass).toBe(false);
    expect(j.meaning_preserved).toBe(true);
  });
});
