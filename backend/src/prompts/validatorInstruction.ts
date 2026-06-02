export function buildValidatorInstructionPrompt(intents: string[], editorComment: string, draft: string) {
  return `Intents: ${intents.join(", ")}. Editor said: ${editorComment}.\nDid the rewrite follow these instructions? Answer PASS or FAIL only.\nRewrite:\n${draft}`;
}
