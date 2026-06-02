import { StateGraph, END, START } from "@langchain/langgraph";
import { buildAnalyzerPrompt } from "../prompts/analyzer.js";
import { buildSafetyPrompt } from "../prompts/safetyGate.js";
import { buildWriterPrompt } from "../prompts/writer.js";
import { buildValidatorMeaningPrompt } from "../prompts/validatorMeaning.js";
import { buildValidatorInstructionPrompt } from "../prompts/validatorInstruction.js";
import { buildValidatorSeoPrompt } from "../prompts/validatorSeo.js";
import { buildControlledRewritePrompt } from "../prompts/controlledRewrite.js";
import { buildJudgePrompt } from "../prompts/judge.js";
import { generateWithGemini, embedWithGemini } from "../clients/gemini.js";
import { openRouterChat } from "../clients/openrouter.js";
import { retrieveExamples } from "../vector/store.js";
import { env } from "../env.js";
import { RewriteRequest, ConversationTurn } from "../types/payload.js";

export interface WorkflowState {
  originalText: string;
  editorComment: string;
  seoKeywords: string[];
  docMeta: {
    tone?: string;
    voice?: string;
    readingLevel?: string;
    topic?: string;
  };
  docId: string;
  commentId: string;
  intents: string[];
  lockedFacts: string[];
  mustNotChangeTerms: string[];
  styleExamples: { input: string; output: string }[];
  draft: string | undefined;
  validators: {
    meaning?: "PASS" | "FAIL";
    instruction?: "PASS" | "FAIL";
    seo?: "PASS" | string[];
  };
  validationErrors: string[];
  controlledRewriteUsed: boolean;
  judgeResult: any;
  traceId: string | undefined;
  ambiguity: boolean | undefined;
  conversationHistory: ConversationTurn[];
  isFollowUp: boolean;
}

// Last-writer-wins reducer for all channels
function lastValue<T>(fallback: T) {
  return {
    value: (_old: T, next: T) => next,
    default: () => fallback,
  };
}

const graphChannels = {
  originalText: lastValue(""),
  editorComment: lastValue(""),
  seoKeywords: lastValue([] as string[]),
  docMeta: lastValue({} as WorkflowState["docMeta"]),
  docId: lastValue(""),
  commentId: lastValue(""),
  intents: lastValue([] as string[]),
  lockedFacts: lastValue([] as string[]),
  mustNotChangeTerms: lastValue([] as string[]),
  styleExamples: lastValue([] as { input: string; output: string }[]),
  draft: lastValue(undefined as string | undefined),
  validators: lastValue({} as WorkflowState["validators"]),
  validationErrors: lastValue([] as string[]),
  controlledRewriteUsed: lastValue(false),
  judgeResult: lastValue(undefined as any),
  traceId: lastValue(undefined as string | undefined),
  ambiguity: lastValue(undefined as boolean | undefined),
  conversationHistory: lastValue([] as ConversationTurn[]),
  isFollowUp: lastValue(false),
};

const writerModel = env.WRITER_MODEL;
const writerTemp = 0.35;
const writerTopP = 0.5;

async function analyzeIntent(state: WorkflowState): Promise<Partial<WorkflowState>> {
  const prompt = buildAnalyzerPrompt(state.editorComment);
  const raw = await generateWithGemini({
    model: writerModel,
    systemPrompt: "Classify intents",
    userPrompt: prompt,
    temperature: 0,
    topP: 0.1,
  });
  let intents: string[] = [];
  try {
    intents = JSON.parse(raw);
  } catch (e) {
    intents = ["general"];
  }
  return { intents };
}

async function safetyGate(state: WorkflowState): Promise<Partial<WorkflowState>> {
  const raw = await generateWithGemini({
    model: writerModel,
    systemPrompt: "Extract medical facts",
    userPrompt: buildSafetyPrompt(state.originalText),
    temperature: 0,
    topP: 0.1,
  });
  let lockedFacts: string[] = [];
  let mustNot: string[] = [];
  let ambiguity = false;
  try {
    const parsed = JSON.parse(raw);
    lockedFacts = parsed.facts || [];
    mustNot = parsed.must_not_change || [];
    ambiguity = Boolean(parsed.ambiguous);
  } catch (e) {
    lockedFacts = [];
    mustNot = [];
  }
  return { lockedFacts, mustNotChangeTerms: mustNot, ambiguity };
}

async function styleRetrieve(state: WorkflowState): Promise<Partial<WorkflowState>> {
  const embedding = await embedWithGemini(state.originalText);
  const examples = retrieveExamples({
    intent: state.intents,
    medical_topic: state.docMeta.topic,
    tone: state.docMeta.tone,
    limit: 3,
    embedding,
  });
  return { styleExamples: examples };
}

async function rewrite(state: WorkflowState): Promise<Partial<WorkflowState>> {
  const prompt = buildWriterPrompt({
    original: state.originalText,
    editorComment: state.editorComment,
    intents: state.intents,
    lockedFacts: state.lockedFacts,
    mustNotChange: state.mustNotChangeTerms,
    styleExamples: state.styleExamples,
    seoKeywords: state.seoKeywords,
    conversationHistory: state.conversationHistory,
    isFollowUp: state.isFollowUp,
  });
  const systemPrompt = state.isFollowUp
    ? "Medical copyeditor handling follow-up feedback; incorporate previous context; preserve meaning; output text only"
    : "Medical copyeditor; preserve meaning; no added facts; output text only";
  const draft = await generateWithGemini({
    model: writerModel,
    systemPrompt,
    userPrompt: prompt,
    temperature: writerTemp,
    topP: writerTopP,
  });
  return { draft: draft.trim() };
}

async function validators(state: WorkflowState): Promise<Partial<WorkflowState>> {
  if (!state.draft) throw new Error("No draft available for validation");

  const meaning = await generateWithGemini({
    model: writerModel,
    systemPrompt: "Binary check",
    userPrompt: buildValidatorMeaningPrompt(state.originalText, state.draft, state.lockedFacts),
    temperature: 0,
    topP: 0.1,
  });

  const instruction = await generateWithGemini({
    model: writerModel,
    systemPrompt: "Binary check",
    userPrompt: buildValidatorInstructionPrompt(state.intents, state.editorComment, state.draft),
    temperature: 0,
    topP: 0.1,
  });

  const seo = state.seoKeywords.length
    ? await generateWithGemini({
        model: writerModel,
        systemPrompt: "SEO keyword check",
        userPrompt: buildValidatorSeoPrompt(state.seoKeywords, state.draft),
        temperature: 0,
        topP: 0.1,
      })
    : "PASS";

  const val: WorkflowState["validators"] = {
    meaning: meaning.toUpperCase().includes("PASS") ? "PASS" : "FAIL",
    instruction: instruction.toUpperCase().includes("PASS") ? "PASS" : "FAIL",
    seo: seo.toUpperCase().startsWith("PASS") ? "PASS" : seo.split(/[,\n]/).map((s) => s.trim()).filter(Boolean),
  };

  const errors: string[] = [];
  if (val.meaning === "FAIL") errors.push("meaning not preserved");
  if (val.instruction === "FAIL") errors.push("instruction not followed");
  if (val.seo !== "PASS") errors.push("seo keywords missing: " + (val.seo as string[]).join(", "));

  return { validators: val, validationErrors: errors };
}

export function needsRetry(state: WorkflowState) {
  return (
    state.validators.meaning === "FAIL" ||
    state.validators.instruction === "FAIL" ||
    (Array.isArray(state.validators.seo) && state.validators.seo.length > 0)
  );
}

async function controlledRewrite(state: WorkflowState): Promise<Partial<WorkflowState>> {
  if (!state.draft) throw new Error("No draft");
  const prompt = buildControlledRewritePrompt(state.draft, state.validationErrors);
  const newDraft = await generateWithGemini({
    model: writerModel,
    systemPrompt: "Fix issues; preserve meaning; no new facts",
    userPrompt: prompt,
    temperature: writerTemp,
    topP: writerTopP,
  });
  return { draft: newDraft.trim(), controlledRewriteUsed: true };
}

async function judge(state: WorkflowState): Promise<Partial<WorkflowState>> {
  if (!state.draft) throw new Error("No draft to judge");
  const prompt = buildJudgePrompt(
    state.originalText,
    state.draft,
    state.intents,
    state.seoKeywords,
    state.lockedFacts,
  );
  let text: string;
  try {
    text = await openRouterChat(env.JUDGE_MODEL, [
      { role: "system", content: "Answer with JSON only" },
      { role: "user", content: prompt },
    ]);
  } catch (e) {
    text = await openRouterChat(env.JUDGE_FALLBACK, [
      { role: "system", content: "Answer with JSON only" },
      { role: "user", content: prompt },
    ]);
  }
  let parsed: any = {};
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    parsed = { meaning_preserved: false, instruction_followed: false, medical_safety_ok: false, seo_acceptable: false, confidence: "low" };
  }
  return { judgeResult: parsed };
}

async function decide(state: WorkflowState): Promise<Partial<WorkflowState>> {
  const j = state.judgeResult || {};
  let suggestion = "";

  if (j.meaning_preserved === true && j.instruction_followed && j.medical_safety_ok && j.seo_acceptable) {
    suggestion = state.draft || "";
  } else if (j.meaning_preserved === false) {
    suggestion = `\u26a0\ufe0f Meaning may have shifted — please review:\n\n${state.draft || ""}`;
  } else if (j.meaning_preserved === true) {
    suggestion = `\u26a0\ufe0f Needs quick review:\n\n${state.draft || ""}`;
  } else {
    suggestion = `\u26a0\ufe0f Unable to fully validate — please review:\n\n${state.draft || ""}`;
  }

  return { draft: suggestion };
}

const graph = new StateGraph<WorkflowState>({
  channels: graphChannels,
})
  .addNode("analyzeIntent", analyzeIntent)
  .addNode("safetyGate", safetyGate)
  .addNode("styleRetrieve", styleRetrieve)
  .addNode("rewrite", rewrite)
  .addNode("validate", validators)
  .addNode("controlledRewrite", controlledRewrite)
  .addNode("judge", judge)
  .addNode("decide", decide)
  .addEdge(START, "analyzeIntent")
  .addEdge("analyzeIntent", "safetyGate")
  .addEdge("safetyGate", "styleRetrieve")
  .addEdge("styleRetrieve", "rewrite")
  .addEdge("rewrite", "validate")
  .addConditionalEdges(
    "validate",
    (state) => {
      if (needsRetry(state) && !state.controlledRewriteUsed) return "controlledRewrite";
      return "judge";
    },
    {
      controlledRewrite: "controlledRewrite",
      judge: "judge",
    },
  )
  .addEdge("controlledRewrite", "validate")
  .addEdge("judge", "decide")
  .addEdge("decide", END);

const compiledGraph = graph.compile();

export async function runWorkflow(req: RewriteRequest & { traceId?: string }) {
  const initial: WorkflowState = {
    originalText: req.originalText,
    editorComment: req.editorComment,
    seoKeywords: req.seoKeywords || [],
    docMeta: req.docMeta || {},
    docId: req.docId,
    commentId: req.commentId,
    intents: [],
    lockedFacts: [],
    mustNotChangeTerms: [],
    styleExamples: [],
    draft: undefined,
    validators: {},
    validationErrors: [],
    controlledRewriteUsed: false,
    judgeResult: undefined,
    traceId: req.traceId,
    ambiguity: undefined,
    conversationHistory: req.conversationHistory || [],
    isFollowUp: req.isFollowUp || false,
  };

  const result = await compiledGraph.invoke(initial);

  return {
    suggestion: result.draft,
    judge: result.judgeResult,
    usedControlledRewrite: result.controlledRewriteUsed,
  };
}
