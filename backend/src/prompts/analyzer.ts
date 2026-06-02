export function buildAnalyzerPrompt(editorComment: string) {
  return `Editor comment: ${editorComment}\nPick all applicable intents from [tone, clarity, grammar, brevity, expansion, seo, general]. Return JSON array of strings only.`;
}
