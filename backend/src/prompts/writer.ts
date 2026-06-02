export function buildWriterPrompt(input: {
  original: string;
  editorComment: string;
  intents: string[];
  lockedFacts: string[];
  mustNotChange: string[];
  styleExamples: { input: string; output: string }[];
  seoKeywords: string[];
  conversationHistory?: { role: string; content: string }[];
  isFollowUp?: boolean;
}) {
  const styleBlock = input.styleExamples.length
    ? input.styleExamples
        .map((ex, i) => `Example ${i + 1} (approved)\nOriginal: ${ex.input}\nRewrite: ${ex.output}`)
        .join("\n\n")
    : "No style examples available.";

  const lockedBlock = input.lockedFacts.length
    ? `Locked medical facts (do not alter meaning):\n- ${input.lockedFacts.join("\n- ")}`
    : "";
  const mustNot = input.mustNotChange.length
    ? `Terms that must NOT change wording: ${input.mustNotChange.join(", ")}`
    : "";
  const seoBlock = input.seoKeywords.length
    ? `SEO keywords (try to keep): ${input.seoKeywords.join(", ")}`
    : "";

  const historyBlock = (input.isFollowUp && input.conversationHistory && input.conversationHistory.length > 0)
    ? `\nCONVERSATION HISTORY (this is a follow-up — the editor wants further changes):\n` +
      input.conversationHistory.map((turn) => {
        const label = turn.role === "user" ? "EDITOR" : "AI SUGGESTION";
        return `[${label}]: ${turn.content}`;
      }).join("\n") +
      `\n\nThe editor's LATEST comment (EDITOR'S COMMENT above) is a follow-up. ` +
      `Consider the full conversation history. The editor may be refining their previous request ` +
      `or asking for additional changes to the AI's last suggestion.\n`
    : "";

  const followUpRule = input.isFollowUp
    ? "\n- This is a FOLLOW-UP request. The editor has seen a previous AI suggestion and wants changes. Focus on what the editor is asking to change NOW."
    : "";

  return `You are a medical blog copyeditor. Your job is to rewrite the highlighted text based on the editor's comment.

RULES:
- Follow the editor's instruction precisely
- Preserve all medical meaning and facts — never invent or remove medical information
- Rewrite the COMPLETE text from start to finish — do NOT stop mid-sentence
- Output ONLY the rewritten text — no explanations, labels, or commentary
- Match the tone and style of the approved examples below${followUpRule}

EDITOR'S COMMENT: "${input.editorComment}"
DETECTED INTENTS: ${input.intents.join(", ")}
${lockedBlock}
${mustNot}
${seoBlock}
${historyBlock}
STYLE EXAMPLES (match this tone):
${styleBlock}

---

ORIGINAL TEXT TO REWRITE:
${input.original}

REWRITTEN TEXT:`;
}
