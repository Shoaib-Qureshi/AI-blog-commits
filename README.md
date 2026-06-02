# AI Blog Editor

An AI-powered Google Docs editor add-on with a Node.js + LangGraph backend. Reads editor comments on highlighted text, runs a multi-step AI rewrite pipeline with validation, and posts suggestions as comment replies. Built for medical/healthcare blog content with safety gates and style learning.

---

## Architecture

```
Google Docs (Code.gs)
    |
    v
Drive API v3 (fetch comments + detect follow-ups)
    |
    v
Node.js Backend (Fastify + LangGraph)
    |
    v
8-Node Workflow Pipeline (with conversation context)
    |
    v
Drive API v3 (post reply)
    |
    v
Google Sheet (log interaction)
    |
    v
Human reviews → APPROVED / REJECTED
    |
    v
/approve-style → style.db (learning)
```

**Frontend**: Google Apps Script (`Code.gs`) — handles UI, comment fetching, follow-up detection, Sheet logging
**Backend**: Node.js + TypeScript + Fastify — runs the AI rewrite pipeline
**Orchestration**: LangGraph state machine — 8-node workflow with validation and retry
**AI Models**: Gemini (primary writer/embeddings) + OpenRouter (judge + fallback)
**Storage**: SQLite with vector search for style examples
**Logging**: Google Sheets — interaction log with approval workflow

---

## Features

- **Comment-driven rewrites** — Highlight text, leave a comment, AI rewrites it following your instruction
- **Follow-up conversation support** — Reply to an AI suggestion with further feedback, and the AI responds again with full thread context
- **Google Sheet interaction log** — Every comment + AI response is logged automatically with approval tracking
- **Human approval-based learning** — Only APPROVED interactions are stored in the style DB; rejected ones are discarded
- **8-node validation pipeline** — Intent analysis, safety gate, style retrieval, rewrite, 3 parallel validators, judge
- **Medical safety gates** — Extracts and locks medical facts, prevents meaning drift
- **Style learning** — Stores approved rewrites as embeddings, retrieves similar examples for future prompts
- **Automatic fallback chain** — Gemini > OpenRouter primary > OpenRouter secondary
- **Independent AI judge** — Scores rewrites on meaning, instruction adherence, medical safety, SEO
- **Controlled rewrite retry** — Auto-fixes validation failures (1 retry attempt)
- **Folder batch processing** — Process all Google Docs in a Drive folder
- **Duplicate prevention** — Never posts the same AI suggestion twice
- **Circuit breaker** — Graceful degradation on API failures
- **PHI-safe logging** — Document/comment IDs are hashed in logs

---

## Workflow Pipeline

```
START -> analyzeIntent -> safetyGate -> styleRetrieve -> rewrite -> validate
                                                                       |
                                        [retry if failed] -> controlledRewrite
                                                                       |
                                                              judge -> decide -> END
```

| Node | Purpose | Model |
|------|---------|-------|
| **analyzeIntent** | Extract intents from editor comment (tone, clarity, brevity, etc.) | Gemini |
| **safetyGate** | Extract locked medical facts and must-not-change terms | Gemini |
| **styleRetrieve** | Find top 3 similar approved examples from SQLite vector store | Local DB |
| **rewrite** | Generate draft rewrite following editor comment + constraints | Gemini (fallback: OpenRouter) |
| **validate** | 3 parallel checks: meaning preserved, instruction followed, SEO keywords | Gemini |
| **controlledRewrite** | Fix validation failures (runs once if validators fail) | Gemini |
| **judge** | Independent scoring: meaning, instruction, safety, SEO, confidence | OpenRouter |
| **decide** | Format final suggestion with warnings if needed | Logic only |

---

## Prerequisites

- A Google account with Google Docs
- Node.js 18+ (for the backend)
- A Gemini API key (free tier)
- An OpenRouter API key (free tier)
- ngrok or similar tunnel (to expose the backend to Google Apps Script)

---

## Setup

### 1. Get API Keys

**Gemini API Key** (required for writing + embeddings):
1. Go to [Google AI Studio](https://aistudio.google.com/apikey)
2. Click **"Create API Key"**
3. Copy the key

**OpenRouter API Key** (required for judge + fallback):
1. Go to [OpenRouter.ai](https://openrouter.ai/keys)
2. Sign up and click **"Create Key"**
3. Copy the key (starts with `sk-or-v1-...`)

### 2. Set Up the Backend

```bash
cd backend
npm install
```

Create a `.env` file in the `backend/` directory:

```env
PORT=8787
BACKEND_API_KEY=<generate-a-random-hex-string>
GEMINI_API_KEY=<your-gemini-api-key>
OPENROUTER_API_KEY=<your-openrouter-api-key>
WRITER_MODEL=gemini-3-flash-preview
WRITER_FALLBACK=openai/gpt-oss-120b:free
WRITER_FALLBACK_2=openai/gpt-oss-20b:free
JUDGE_MODEL=openai/gpt-oss-120b:free
JUDGE_FALLBACK=qwen/qwen-2.5-72b-instruct:free
EMBEDDING_MODEL=gemini-embedding-001
SQLITE_PATH=./data/style.db
LOG_LEVEL=info
MODEL_TIMEOUT_MS=30000
CIRCUIT_BREAKER_THRESHOLD=3
```

Generate a random API key for `BACKEND_API_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Initialize the database and start the server:

```bash
npm run bootstrap:db
npm run dev
```

The server starts at `http://localhost:8787`. Verify with:

```
GET http://localhost:8787/health
```

### 3. Expose the Backend (ngrok)

Google Apps Script needs a public URL to reach the backend:

```bash
ngrok http 8787
```

Copy the `https://xxx.ngrok-free.app` URL — you'll need it in Settings.

### 4. Set Up Google Apps Script

1. Open a Google Doc
2. Go to **Extensions > Apps Script**
3. Rename the project to **"AI Blog Editor"**

**Code.gs:**
1. Delete the default code in `Code.gs`
2. Paste the entire contents of `Code.gs` from this project
3. Save (Ctrl+S)

**appsscript.json:**
1. Click the gear icon (**Project Settings**) in the sidebar
2. Check **"Show 'appsscript.json' manifest file in editor"**
3. Go back to the Editor tab
4. Click `appsscript.json` and replace all contents with:

```json
{
  "timeZone": "America/New_York",
  "dependencies": {
    "enabledAdvancedServices": [
      {
        "userSymbol": "Drive",
        "version": "v3",
        "serviceId": "drive"
      }
    ]
  },
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "oauthScopes": [
    "https://www.googleapis.com/auth/documents",
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/script.container.ui",
    "https://www.googleapis.com/auth/script.scriptapp",
    "https://www.googleapis.com/auth/script.external_request"
  ],
  "addOns": {
    "common": {
      "name": "AI Blog Editor",
      "logoUrl": "https://www.gstatic.com/images/branding/product/1x/apps_script_48dp.png",
      "useLocaleFromApp": true
    },
    "docs": {
      "onFileScopeGrantedTrigger": {
        "runFunction": "onOpen"
      }
    }
  }
}
```

5. Save (Ctrl+S)

**Enable Drive API:**
1. In the sidebar, click the **+** next to **Services**
2. Find **Drive API**, select version **v3**
3. Click **Add**

### 5. Authorize and Configure

1. In Apps Script, select `onOpen` from the function dropdown and click **Run**
2. Authorize when prompted (click Advanced > Go to AI Blog Editor)
3. Reload the Google Doc
4. Go to **AI Blog Editor > Settings**
5. Enter:
   - **Backend URL**: Your ngrok URL (e.g., `https://xxx.ngrok-free.app`)
   - **Backend API Key**: The `BACKEND_API_KEY` value from your `.env`
   - Configure tone, voice, reading level, and SEO keywords as needed
6. Click **Save Settings**

---

## Usage

### Process a Single Document

1. Open a Google Doc with comments on highlighted text
2. Go to **AI Blog Editor > Process Current Doc**
3. The script processes each unresolved comment and posts AI suggestions as replies
4. Each interaction is automatically logged to a Google Sheet

### Follow-Up Comments

The AI supports multi-turn conversations within a comment thread:

1. You leave a comment on highlighted text (e.g., "make this simpler")
2. AI posts a reply with its suggestion
3. You reply to the AI's suggestion with further feedback (e.g., "too formal, make it conversational")
4. Run **Process Current Doc** again — the AI detects your follow-up and responds with full thread context
5. This can continue for multiple rounds

The AI receives the entire conversation history so it understands what was already tried and what you want changed.

### Process an Entire Folder

1. Go to **AI Blog Editor > Process Folder**
2. Enter the folder ID (from the folder URL: `drive.google.com/drive/folders/[FOLDER_ID]`)
3. All Google Docs in that folder are processed

### Approve or Reject AI Suggestions (Style Learning)

Every AI interaction is logged to a Google Sheet automatically. To train the AI:

1. Go to **AI Blog Editor > Open Interaction Log** to find the Sheet URL
2. Open the Sheet — you'll see columns: Timestamp, DocId, DocName, CommentId, ThreadIndex, UserComment, OriginalText, AIResponse, Approval, Synced
3. In the **Approval** column, select **APPROVED** for good suggestions or **REJECTED** for bad ones
4. Go to **AI Blog Editor > Sync Approved Styles**
5. Approved pairs are embedded and stored in the style database — the AI uses them as few-shot examples for future rewrites
6. Rejected pairs are marked as synced and ignored

Only human-approved interactions are used for learning. The AI never auto-stores its own output.

### Seed the Style Guide

1. Open a Google Doc with approved/finalized blog content
2. Go to **AI Blog Editor > Seed Style Guide from This Doc**
3. The backend extracts paragraphs, embeds them, and stores them as style examples
4. Future rewrites will match the tone and style of these examples

### Comment Format

For the AI to process a comment:
- The comment **must** be on highlighted/selected text (anchored comment)
- The comment **must** be unresolved
- The comment text should describe the desired change (e.g., "make this simpler", "fix the tone", "clarify this paragraph")

### Reply Format

```
🤖 AI Suggestion:

[rewritten text]
```

If the judge flags meaning drift:
```
🤖 AI Suggestion:

⚠️ Meaning may have shifted — please review:

[rewritten text]
```

---

## Menu Reference

| Menu Item | Description |
|-----------|-------------|
| Process Current Doc | Process all unresolved comments (including follow-ups) in the active document |
| Process Folder | Process all documents in a Google Drive folder |
| Sync Approved Styles | Push APPROVED interactions from the Google Sheet into the style database |
| Open Interaction Log | Show the URL of the Google Sheet interaction log |
| Seed Style Guide from This Doc | Extract paragraphs and store as style examples |
| Settings | Configure backend URL, API key, tone, voice, SEO |
| About | Version info and architecture summary |

---

## API Endpoints

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/health` | No | Server health check |
| GET | `/test-embed` | No | Embedding API diagnostic |
| POST | `/rewrite` | Bearer | Run the full rewrite pipeline |
| POST | `/seed-style` | Bearer | Embed and store style examples |
| POST | `/approve-style` | Bearer | Store human-approved interaction pairs |

### POST /rewrite

```json
{
  "docId": "...",
  "commentId": "...",
  "originalText": "highlighted text from the doc",
  "editorComment": "make this simpler",
  "seoKeywords": ["keyword1", "keyword2"],
  "docMeta": {
    "tone": "professional",
    "voice": "active voice",
    "readingLevel": "general audience",
    "topic": "Parkinson's disease"
  },
  "conversationHistory": [
    { "role": "user", "content": "make this simpler" },
    { "role": "ai", "content": "🤖 AI Suggestion:\n\nSimplified text..." },
    { "role": "user", "content": "too formal, make it conversational" }
  ],
  "isFollowUp": true
}
```

The `conversationHistory` and `isFollowUp` fields are optional. They are sent automatically by Code.gs when a follow-up comment is detected.

Response:
```json
{
  "status": "ok",
  "suggestion": "rewritten text...",
  "judge": {
    "meaning_preserved": true,
    "instruction_followed": true,
    "medical_safety_ok": true,
    "seo_acceptable": true,
    "confidence": "high"
  },
  "usedControlledRewrite": false
}
```

### POST /seed-style

```json
{
  "blocks": ["paragraph 1 text...", "paragraph 2 text..."],
  "docMeta": { "tone": "professional", "topic": "cardiology" }
}
```

### POST /approve-style

Accepts human-approved interaction pairs from the Google Sheet and stores them as style examples.

```json
{
  "pairs": [
    {
      "originalText": "highlighted text from the doc",
      "aiResponse": "the AI's rewritten text",
      "editorComment": "make this simpler",
      "docMeta": { "tone": "professional", "topic": "cardiology" }
    }
  ]
}
```

Response:
```json
{
  "status": "ok",
  "message": "ok",
  "stored": 1,
  "total": 1
}
```

---

## Project Structure

```
├── Code.gs                    # Google Apps Script frontend (comment handling, follow-ups, Sheet logging)
├── appsscript.json            # GAS scopes and add-on config (includes Sheets scope)
├── CLAUDE.md                  # Development instructions
├── README.md                  # This file
├── backend/
│   ├── .env                   # Environment variables
│   ├── package.json           # Dependencies and scripts
│   ├── tsconfig.json          # TypeScript configuration
│   ├── vitest.config.ts       # Test configuration
│   ├── src/
│   │   ├── server.ts          # Fastify HTTP server (5 endpoints)
│   │   ├── env.ts             # Zod-validated environment schema
│   │   ├── clients/
│   │   │   ├── gemini.ts      # Gemini API: generation + embedding + fallback
│   │   │   └── openrouter.ts  # OpenRouter API: judge + fallback generation
│   │   ├── graph/
│   │   │   └── workflow.ts    # LangGraph 8-node state machine (with conversation context)
│   │   ├── prompts/
│   │   │   ├── analyzer.ts    # Intent extraction prompt
│   │   │   ├── safetyGate.ts  # Medical fact extraction prompt
│   │   │   ├── writer.ts      # Rewrite prompt with editor comment + conversation history
│   │   │   ├── judge.ts       # Multi-criteria scoring prompt
│   │   │   ├── validatorMeaning.ts
│   │   │   ├── validatorInstruction.ts
│   │   │   ├── validatorSeo.ts
│   │   │   └── controlledRewrite.ts
│   │   ├── types/
│   │   │   └── payload.ts     # Request/response types (ConversationTurn, ApproveStyleRequest)
│   │   ├── utils/
│   │   │   ├── circuitBreaker.ts  # Fault tolerance (3 failures > open)
│   │   │   └── hash.ts           # SHA256 PHI hashing for logs
│   │   └── vector/
│   │       └── store.ts       # SQLite + vector similarity search
│   ├── scripts/
│   │   └── bootstrap-db.ts    # Initialize SQLite schema
│   └── tests/
│       ├── api.test.ts        # Endpoint tests (5 tests)
│       ├── workflow.test.ts   # Full pipeline tests (2 tests)
│       ├── decision.test.ts   # Retry logic tests (13 tests)
│       ├── gate.test.ts       # Safety gate tests (2 tests)
│       └── prompts.test.ts    # Prompt builder tests (10 tests)
```

---

## AI Models Used

| Role | Model | Provider | Fallback |
|------|-------|----------|----------|
| Writer | `gemini-3-flash-preview` | Gemini | `openai/gpt-oss-120b:free` > `openai/gpt-oss-20b:free` (OpenRouter) |
| Analyzer | `gemini-3-flash-preview` | Gemini | — |
| Safety Gate | `gemini-3-flash-preview` | Gemini | — |
| Validators (3x) | `gemini-3-flash-preview` | Gemini | — |
| Judge | `openai/gpt-oss-120b:free` | OpenRouter | `qwen/qwen-2.5-72b-instruct:free` |
| Embeddings | `gemini-embedding-001` | Gemini (REST v1beta) | — |

---

## Backend Scripts

```bash
npm run dev           # Start dev server (tsx, hot reload)
npm run build         # Compile TypeScript to dist/
npm start             # Run compiled server
npm test              # Run all 32 tests (vitest)
npm run bootstrap:db  # Initialize SQLite schema
```

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Menu doesn't appear | Reload the Google Doc after authorizing the script |
| "Backend returned non-JSON" | Check that ngrok is running and the URL hasn't expired |
| "Route POST://rewrite not found" | Remove trailing slash from Backend URL in Settings |
| 429 rate limit errors | Free tier quota exceeded — wait a few minutes or switch models in `.env` |
| "unauthorized" on /rewrite | Check that the Backend API Key in Settings matches `BACKEND_API_KEY` in `.env` |
| Embedding errors | Run `GET /test-embed` to diagnose; check `EMBEDDING_MODEL` in `.env` |
| Script times out | Large folders may exceed the 6-minute GAS limit — run again to continue |
| Response cut off | Increase `maxOutputTokens` in `gemini.ts` or `max_tokens` in `openrouter.ts` |
| "All generation models failed" | Both Gemini and OpenRouter are down — check API keys and quotas |
| No AI reply appears | Ensure the comment is on highlighted text and is unresolved |
| Follow-up not detected | Ensure your reply is after the AI's reply and the comment is unresolved |
| "No interaction log exists" | Process at least one comment first — the Sheet is created on first use |
| Sync shows 0 stored | Ensure you selected APPROVED in the Approval column dropdown before syncing |

---

## Limits

| Resource | Limit |
|----------|-------|
| Gemini free tier | ~5 requests/min per model |
| OpenRouter free models | Varies by model availability |
| Apps Script execution | 6 minutes per run |
| Backend rate limit | 30 requests/min |
| Circuit breaker | Opens after 3 consecutive failures (60s reset) |
| Model timeout | 30 seconds per API call |

---

## Tech Stack

- **Google Apps Script** — Frontend, Drive API v3 comment access, follow-up detection
- **Google Sheets** — Interaction logging and human approval workflow
- **Node.js + TypeScript** — Backend server
- **Fastify** — HTTP framework with rate limiting
- **LangGraph** — State machine workflow orchestration
- **Gemini API** — Text generation and embeddings
- **OpenRouter** — Judge model and generation fallback
- **SQLite + better-sqlite3** — Style example storage with vector search
- **Zod** — Request/environment validation
- **Pino** — Structured logging
- **Vitest** — Testing (32 tests across 5 suites)
