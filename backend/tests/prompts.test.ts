import { describe, it, expect } from "vitest";
import { buildAnalyzerPrompt } from "../src/prompts/analyzer.js";
import { buildSafetyPrompt } from "../src/prompts/safetyGate.js";
import { buildWriterPrompt } from "../src/prompts/writer.js";
import { buildValidatorMeaningPrompt } from "../src/prompts/validatorMeaning.js";
import { buildValidatorInstructionPrompt } from "../src/prompts/validatorInstruction.js";
import { buildValidatorSeoPrompt } from "../src/prompts/validatorSeo.js";
import { buildControlledRewritePrompt } from "../src/prompts/controlledRewrite.js";
import { buildJudgePrompt } from "../src/prompts/judge.js";

describe("prompt builders", () => {
  it("analyzer includes editor comment", () => {
    const p = buildAnalyzerPrompt("make it shorter and clearer");
    expect(p).toContain("make it shorter and clearer");
    expect(p).toContain("intents");
  });

  it("safety prompt includes original text", () => {
    const p = buildSafetyPrompt("Aspirin 81mg daily reduces stroke risk by 20%");
    expect(p).toContain("Aspirin 81mg daily");
    expect(p).toContain("medical facts");
  });

  it("writer prompt includes all inputs", () => {
    const p = buildWriterPrompt({
      original: "High blood pressure affects millions.",
      editorComment: "Make this simpler",
      intents: ["clarity", "seo"],
      lockedFacts: ["affects millions"],
      mustNotChange: ["blood pressure"],
      styleExamples: [{ input: "old text", output: "new text" }],
      seoKeywords: ["hypertension"],
    });
    expect(p).toContain("High blood pressure");
    expect(p).toContain("Make this simpler");
    expect(p).toContain("clarity");
    expect(p).toContain("affects millions");
    expect(p).toContain("blood pressure");
    expect(p).toContain("hypertension");
    expect(p).toContain("old text");
    expect(p).toContain("new text");
  });

  it("writer prompt includes conversation history for follow-ups", () => {
    const p = buildWriterPrompt({
      original: "High blood pressure affects millions.",
      editorComment: "Make it even shorter",
      intents: ["brevity"],
      lockedFacts: [],
      mustNotChange: [],
      styleExamples: [],
      seoKeywords: [],
      isFollowUp: true,
      conversationHistory: [
        { role: "user", content: "Simplify this paragraph" },
        { role: "ai", content: "🤖 AI Suggestion:\n\nHigh BP affects many people." },
        { role: "user", content: "Make it even shorter" },
      ],
    });
    expect(p).toContain("CONVERSATION HISTORY");
    expect(p).toContain("[EDITOR]: Simplify this paragraph");
    expect(p).toContain("[AI SUGGESTION]:");
    expect(p).toContain("Make it even shorter");
    expect(p).toContain("FOLLOW-UP");
  });

  it("writer prompt omits conversation history when not a follow-up", () => {
    const p = buildWriterPrompt({
      original: "Some text.",
      editorComment: "Fix grammar",
      intents: ["grammar"],
      lockedFacts: [],
      mustNotChange: [],
      styleExamples: [],
      seoKeywords: [],
      isFollowUp: false,
    });
    expect(p).not.toContain("CONVERSATION HISTORY");
    expect(p).not.toContain("FOLLOW-UP");
  });

  it("validator meaning prompt includes original and draft", () => {
    const p = buildValidatorMeaningPrompt(
      "original text here",
      "rewritten text here",
      ["fact1"]
    );
    expect(p).toContain("original text here");
    expect(p).toContain("rewritten text here");
    expect(p).toContain("fact1");
    expect(p).toContain("PASS");
  });

  it("validator instruction prompt includes intents and comment", () => {
    const p = buildValidatorInstructionPrompt(
      ["tone", "brevity"],
      "make it shorter",
      "short draft"
    );
    expect(p).toContain("tone");
    expect(p).toContain("brevity");
    expect(p).toContain("make it shorter");
    expect(p).toContain("short draft");
  });

  it("validator seo prompt includes keywords", () => {
    const p = buildValidatorSeoPrompt(
      ["diabetes", "insulin"],
      "diabetes management with insulin"
    );
    expect(p).toContain("diabetes");
    expect(p).toContain("insulin");
  });

  it("controlled rewrite prompt includes failures and draft", () => {
    const p = buildControlledRewritePrompt(
      "previous draft text",
      ["meaning not preserved", "seo keywords missing"]
    );
    expect(p).toContain("previous draft text");
    expect(p).toContain("meaning not preserved");
    expect(p).toContain("seo keywords missing");
  });

  it("judge prompt includes all evaluation criteria", () => {
    const p = buildJudgePrompt(
      "original",
      "draft",
      ["clarity"],
      ["keyword1"],
      ["fact1"]
    );
    expect(p).toContain("original");
    expect(p).toContain("draft");
    expect(p).toContain("clarity");
    expect(p).toContain("keyword1");
    expect(p).toContain("fact1");
    expect(p).toContain("meaning_preserved");
    expect(p).toContain("JSON");
  });
});
