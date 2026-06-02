export function buildValidatorMeaningPrompt(original: string, draft: string, lockedFacts: string[]) {
  const locked = lockedFacts.length ? `Facts to preserve: ${lockedFacts.join(", ")}` : "";
  return `Did the rewrite preserve all medical meaning? ${locked}\nAnswer PASS or FAIL only.\nOriginal:\n${original}\nRewrite:\n${draft}`;
}
