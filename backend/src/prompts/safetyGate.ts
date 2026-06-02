export function buildSafetyPrompt(original: string) {
  return `Extract key medical facts, diagnoses, metrics, drug names/doses from the text.\nList must-not-change terms. If meaning is ambiguous, set ambiguous=true.\nReturn JSON: {facts:[...], must_not_change:[...], ambiguous:true|false}.\nText:\n${original}`;
}
