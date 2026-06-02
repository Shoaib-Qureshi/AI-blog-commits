# Claude Instructions – AI Blog Editor (Google Apps Script)

You are assisting in building an AI-powered Google Docs editor using **Google Apps Script**, **Drive API v3**, and **Gemini**.

This project scans Google Docs comments, extracts highlighted text, generates AI rewrite suggestions, and posts them back as comment replies.

---

## 🎯 Project Goal

Build a Google Docs Editor Add-on that:
- Processes comments across multiple Google Docs in a folder
- Uses Gemini to generate rewrite suggestions
- Learns editorial style over time using Google Sheets
- Works safely within free-tier rate limits

---

## 🧱 Tech Stack

- Google Apps Script (standalone + Editor Add-on)
- Drive API v3 (Advanced Service)
- Gemini API (`gemini-2.5-flash`)
- Google Sheets (style learning storage)

---

## 🧠 Core Constraints (IMPORTANT)

- **DocumentApp does NOT support comments**
- Comments MUST be accessed via **Drive API v3**
- Highlighted text is only available via:
  `comment.quotedFileContent.value`
- Only anchored comments can be processed
- Avoid duplicate AI replies
- Respect Gemini free-tier limits (15 RPM)

---

## 📁 Required Files

- `Code.gs` – main logic
- `appsscript.json` – scopes, services, add-on config
- `README.md` – setup & usage
- `CLAUDE.md` – this file

---

## 🔁 Processing Rules

Claude must ensure:
- Skip resolved comments
- Skip comments without quoted text
- Skip comments already replied to with AI output
- Add delays between Gemini API calls
- Fail gracefully on quota errors

Duplicate detection rule:
```js
comment.replies?.some(r =>
  r.content?.startsWith('🤖 AI Suggestion:')
);




✍️ AI Prompting Rules

When generating text:

Preserve original meaning

Apply editor comment feedback exactly

Match learned style patterns

Output ONLY rewritten text

No explanations or meta commentary

Few-shot examples must be injected when available.

🧠 Style Learning Rules

Store corrections in Google Sheets

Fields: Original, Corrected, Category, Timestamp, UsedCount

Select top 5 examples by:

UsedCount

Recency

Increment UsedCount when reused

🚀 Deployment Awareness

Claude should:

Support standalone script for development

Support Editor Add-on for production

Never assume Marketplace publication

Keep menus inside onOpen()

🧪 Testing Expectations

Claude-generated changes must:

Work within 6-minute execution limit

Handle empty folders gracefully

Log meaningful errors

Not require manual Drive permissions beyond scopes

🚫 Do NOT Do

Do NOT use DocumentApp for comments

Do NOT hardcode API keys

Do NOT exceed rate limits

Do NOT modify resolved comments

Do NOT overwrite user content directly

✅ Success Criteria

The project is successful when:

AI suggestions appear as comment replies

Multiple Docs can be processed safely

Style improves over time

No duplicate or spam replies occur



---

# 🧩 Claude Code Task Breakdown

Use this as a **task list for Claude Code execution**.

---

## Phase 1 – Project Setup

- [ ] Create new Apps Script project
- [ ] Enable Drive API v3 (Advanced Service)
- [ ] Configure `appsscript.json` scopes
- [ ] Add Editor Add-on configuration
- [ ] Store Gemini API key in Script Properties

---

## Phase 2 – Folder & Document Processing

- [ ] Read target folder via `DriveApp`
- [ ] Filter Google Docs only
- [ ] Iterate safely within execution limits
- [ ] Allow single-document processing

---

## Phase 3 – Comment Handling

- [ ] Fetch comments using `Drive.Comments.list`
- [ ] Request required fields explicitly
- [ ] Filter unresolved comments
- [ ] Extract highlighted text via `quotedFileContent.value`
- [ ] Skip non-anchored comments

---

## Phase 4 – AI Rewrite Engine

- [ ] Build Gemini request payload
- [ ] Inject system instructions
- [ ] Inject style examples (if any)
- [ ] Send editor comment + original text
- [ ] Parse and validate Gemini response
- [ ] Handle 429 and API errors

---

## Phase 5 – Comment Reply Posting

- [ ] Post reply using `Drive.Replies.create`
- [ ] Prefix reply with 🤖 AI Suggestion
- [ ] Avoid duplicate replies
- [ ] Rate-limit replies

---

## Phase 6 – Style Learning System

- [ ] Create Google Sheet if missing
- [ ] Store correction pairs
- [ ] Track usage count
- [ ] Sort examples by relevance
- [ ] Inject few-shot examples into prompts

---

## Phase 7 – UI & UX

- [ ] Create custom Docs menu
- [ ] Add settings modal
- [ ] Add style guide viewer
- [ ] Display completion summaries
- [ ] Handle errors with user alerts

---

## Phase 8 – Stability & Limits

- [ ] Implement exponential backoff
- [ ] Add execution-safe delays
- [ ] Log failures without crashing
- [ ] Prevent infinite loops
- [ ] Respect daily quotas

---

## Phase 9 – Deployment

- [ ] Test standalone execution
- [ ] Test Editor Add-on deployment
- [ ] Verify menus load in Docs
- [ ] Confirm authorization flow
- [ ] Validate comment replies

---

## Phase 10 – Optional Enhancements

- [ ] Sidebar progress UI
- [ ] Resume via continuation tokens
- [ ] Category-based rewriting
- [ ] Cloud logging
- [ ] Accept/Reject UI

---

If you want next, I can:
- Generate a **Claude Code prompt** you paste directly into Claude
- Create a **minimal OSS version README**
- Turn this into a **step-by-step build checklist**

Just say the word 🚀
