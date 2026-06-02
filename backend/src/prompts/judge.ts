export function buildJudgePrompt(original: string, draft: string, intents: string[], seoKeywords: string[], lockedFacts: string[]) {
  return `Answer strictly in JSON with keys meaning_preserved (true/false), instruction_followed (true/false), medical_safety_ok (true/false), seo_acceptable (true/false), confidence (high|medium|low).\nAssess the draft rewrite versus the original.\nOriginal:\n${original}\nDraft:\n${draft}\nIntents: ${intents.join(", ")}\nSEO keywords: ${seoKeywords.join(", ")}\nLocked facts: ${lockedFacts.join(", ")}`;
}
