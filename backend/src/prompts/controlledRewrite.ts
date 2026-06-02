export function buildControlledRewritePrompt(draft: string, failures: string[]) {
  return `Rewrite again fixing these issues: ${failures.join("; ")}. Preserve all medical facts and keywords. Output rewrite only. Previous draft: ${draft}`;
}
