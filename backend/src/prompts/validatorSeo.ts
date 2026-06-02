export function buildValidatorSeoPrompt(keywords: string[], draft: string) {
  return `Keywords: ${keywords.join(", ")}.\nCheck if all keywords appear (any inflection is ok). If any missing or altered meaning, list them; else respond PASS.\nRewrite:\n${draft}`;
}
