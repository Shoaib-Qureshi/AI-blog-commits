# Medical Rewrite Backend (free-tier models)

## Quick start
1) cp .env.example .env and fill keys (Gemini + OpenRouter + BACKEND_API_KEY).
2) 
pm install
3) 
pm run bootstrap:db
4) 
pm run dev (Fastify on PORT, default 8787)

## API
POST /rewrite
Headers: Authorization: Bearer <BACKEND_API_KEY>; Content-Type: application/json
Body:
`
{
  "docId": "...",
  "commentId": "...",
  "originalText": "...",
  "editorComment": "...",
  "seoKeywords": ["keyword1", "keyword2"],
  "docMeta": { "tone": "", "voice": "", "readingLevel": "", "topic": "" },
  "userId": "optional",
  "traceId": "optional"
}
`
Response success: { status: "ok", suggestion, judge, usedControlledRewrite }
Partial failure: { status: "error", message, suggestion? } (best attempt always returned if a draft exists, prefixed with ??)

## Models
- Writer: gemini-2.5-flash (temp 0.35, top_p 0.5, 1 candidate)
- Judge: openai/gpt-oss-120b:free via OpenRouter; fallback qwen/qwen-2.5-72b-instruct:free
- Embeddings: 	ext-embedding-004 (Gemini) for sqlite-vss

## Workflow
LangGraph pipeline:
1) analyze intent ? 2) medical safety gate ? 3) style retrieval (top 3 approved, filtered) ? 4) rewrite ? 5) validators A/B/C ? 6) controlled rewrite once ? 7) independent judge ? 8) decision/?? policy.

## Vector store (sqlite-vss)
Tables: examples, judgements, ewrites; see scripts/bootstrap-db.ts.

## Testing
- 
pm test runs Vitest unit tests (prompts, decision truth table stubs).
- Add your own fixtures under 	ests/.
