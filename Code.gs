// ============================================================
// AI Blog Editor — Google Apps Script (Logic-Free Backend Client)
// Fetches comments, calls Node.js backend POST /rewrite,
// and posts AI suggestions as comment replies.
// ============================================================

// ── CONFIG ──────────────────────────────────────────────────

var CONFIG = {
  AI_PREFIX: "\ud83e\udd16 AI Suggestion",
  MAX_EXECUTION_MS: 300000, // 5 minutes safety margin
  RATE_LIMIT_DELAY_MS: 1000, // Delay between backend calls

  // Script Properties keys
  PROP_BACKEND_URL: "BACKEND_URL",
  PROP_BACKEND_KEY: "BACKEND_API_KEY",
  PROP_FOLDER_ID: "TARGET_FOLDER_ID",
  PROP_DOC_TONE: "DOCUMENT_TONE",
  PROP_DOC_VOICE: "DOCUMENT_VOICE",
  PROP_READING_LEVEL: "READING_LEVEL",
  PROP_SEO_INTENT: "SEO_INTENT",
  PROP_KEYWORDS: "KEYWORDS_LIST",
  PROP_LOG_SHEET_ID: "LOG_SHEET_ID",
  PROP_PROCESSED_SUGGESTIONS: "PROCESSED_SUGGESTIONS",
  LOG_SHEET_NAME: "AI Interaction Log",
};

var SCRIPT_START_TIME = null;

// ── HELPERS ─────────────────────────────────────────────────

function showAlert_(message) {
  try {
    DocumentApp.getUi().alert(message);
  } catch (e) {
    Logger.log("ALERT: " + message);
  }
}

function getUiSafe_() {
  try {
    return DocumentApp.getUi();
  } catch (e) {
    return null;
  }
}

function escapeHtml_(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function checkExecutionTime_() {
  if (!SCRIPT_START_TIME) return true;
  return Date.now() - SCRIPT_START_TIME < CONFIG.MAX_EXECUTION_MS;
}

function rateLimitDelay_() {
  Utilities.sleep(CONFIG.RATE_LIMIT_DELAY_MS);
}

// ── INSTALLATION ────────────────────────────────────────────

function installTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "onOpen") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger("onOpen")
    .forDocument(DocumentApp.getActiveDocument())
    .onOpen()
    .create();
  Logger.log("Trigger installed. Menu will appear on open.");
}

// ── MENU ────────────────────────────────────────────────────

function onOpen() {
  try {
    var ui = DocumentApp.getUi();
    ui.createMenu("AI Blog Editor")
      .addItem("Process Current Doc", "processCurrentDoc")
      .addItem("Process Folder", "processFolderPrompt")
      .addItem("Process Client Suggestions", "processClientSuggestions")
      .addSeparator()
      .addItem("Sync Approved Styles", "syncApprovedStyles")
      .addItem("Open Interaction Log", "openInteractionLog")
      .addSeparator()
      .addItem("Seed Style Guide from This Doc", "seedStyleGuide")
      .addSeparator()
      .addItem("Settings", "showSettings")
      .addSeparator()
      .addItem("About", "showAbout")
      .addToUi();
  } catch (e) {
    Logger.log("onOpen: No UI context (run from a Google Doc)");
  }
}

// ── CORE PROCESSING ─────────────────────────────────────────

function processCurrentDoc() {
  SCRIPT_START_TIME = Date.now();

  var doc;
  try {
    doc = DocumentApp.getActiveDocument();
  } catch (e) {
    Logger.log("Error: Must run from a Google Doc.");
    return;
  }

  if (!doc) {
    showAlert_("Please open a Google Doc first.");
    return;
  }

  var docId = doc.getId();
  var docName = doc.getName();
  Logger.log("Processing: " + docName + " (" + docId + ")");

  var stats = { processed: 0, skipped: 0, errors: 0, docName: docName };
  processDocument_(docId, stats);
  showCompletionSummary_(stats);
}

function processFolderPrompt() {
  var ui = getUiSafe_();
  if (!ui) {
    Logger.log("Error: Must run from a Google Doc.");
    return;
  }

  var props = PropertiesService.getScriptProperties();
  var savedFolderId = props.getProperty(CONFIG.PROP_FOLDER_ID) || "";

  var response = ui.prompt(
    "Process Folder",
    "Enter the Google Drive folder ID:\n(Current: " +
      (savedFolderId || "not set") +
      ")",
    ui.ButtonSet.OK_CANCEL,
  );

  if (response.getSelectedButton() !== ui.Button.OK) return;

  var folderId = response.getResponseText().trim() || savedFolderId;
  if (!folderId) {
    ui.alert("No folder ID provided.");
    return;
  }

  props.setProperty(CONFIG.PROP_FOLDER_ID, folderId);
  processFolder_(folderId);
}

function processFolder_(folderId) {
  SCRIPT_START_TIME = Date.now();

  var folder;
  try {
    folder = DriveApp.getFolderById(folderId);
  } catch (e) {
    showAlert_("Could not access folder: " + e.message);
    return;
  }

  var files = folder.getFilesByType(MimeType.GOOGLE_DOCS);
  var totalStats = {
    processed: 0,
    skipped: 0,
    errors: 0,
    docs: 0,
    docName: folder.getName() + " (folder)",
  };

  while (files.hasNext()) {
    if (!checkExecutionTime_()) {
      Logger.log("Approaching execution time limit. Stopping.");
      totalStats.docName += " [PARTIAL - time limit]";
      break;
    }

    var file = files.next();
    var docId = file.getId();
    Logger.log("Processing doc: " + file.getName() + " (" + docId + ")");
    totalStats.docs++;
    processDocument_(docId, totalStats);
  }

  showCompletionSummary_(totalStats);
}

// ── CLIENT SUGGESTION PROCESSING ────────────────────────────

/**
 * Detects tracked changes (Suggest edits) made by the client in the document,
 * runs each through the AI validation pipeline, and posts the result as a comment.
 */
function processClientSuggestions() {
  SCRIPT_START_TIME = Date.now();

  var doc;
  try {
    doc = DocumentApp.getActiveDocument();
  } catch (e) {
    Logger.log("Error: Must run from a Google Doc.");
    return;
  }
  if (!doc) {
    showAlert_("Please open a Google Doc first.");
    return;
  }

  var docId = doc.getId();
  var docName = doc.getName();

  // Fetch doc with suggestions visible
  var docsDoc;
  try {
    docsDoc = Docs.Documents.get(docId, { suggestionsViewMode: "SUGGESTIONS_INLINE" });
  } catch (e) {
    showAlert_("Could not read document suggestions. Ensure Google Docs API is enabled.\n\n" + e.message);
    return;
  }

  var suggestions = detectDocSuggestions_(docsDoc);
  if (suggestions.length === 0) {
    showAlert_("No pending client suggestions found in this document.");
    return;
  }

  Logger.log("Found " + suggestions.length + " client suggestion(s) to process.");
  var processed = 0, skipped = 0, errors = 0;

  for (var i = 0; i < suggestions.length; i++) {
    if (!checkExecutionTime_()) {
      Logger.log("Time limit approaching. Stopping.");
      break;
    }

    var s = suggestions[i];

    if (hasProcessedSuggestion_(docId, s.suggestionId)) {
      skipped++;
      Logger.log("  SKIPPED (already processed): " + s.suggestionId);
      continue;
    }

    try {
      var editorComment = 'Replace: "' + s.deletedText + '" with "' + s.insertedText + '"';
      Logger.log("  Processing: " + editorComment);

      var suggestion = callBackend_(docId, s.suggestionId, s.paragraphContext, editorComment, null, false);

      if (suggestion && suggestion.trim()) {
        var commentBody = CONFIG.AI_PREFIX + " (suggestion validation):\n\n" +
          editorComment + "\n\n" + suggestion;
        createDocComment_(docId, commentBody);
        markSuggestionProcessed_(docId, s.suggestionId);
        logInteractionToSheet_(docId, docName, s.suggestionId, 0, editorComment, s.paragraphContext, suggestion);
        processed++;
        Logger.log("  SUCCESS: Validation posted for " + s.suggestionId);
      } else {
        skipped++;
        Logger.log("  SKIPPED: Empty response for " + s.suggestionId);
      }

      rateLimitDelay_();
    } catch (e) {
      errors++;
      Logger.log("  ERROR on suggestion " + s.suggestionId + ": " + e.message);
    }
  }

  showAlert_(
    "Client Suggestions Processed\n\n" +
    "Validated: " + processed + "\n" +
    "Skipped: " + skipped + "\n" +
    "Errors: " + errors
  );
}

/**
 * Walks the document body (SUGGESTIONS_INLINE mode) and extracts all pending
 * client suggestions. For each suggestion ID, returns:
 *   - deletedText: the original text being replaced
 *   - insertedText: the new text the client suggested
 *   - paragraphContext: the full paragraph as it was before the suggestion
 */
function detectDocSuggestions_(docsDoc) {
  var results = [];
  var seen = {};
  var body = docsDoc.body;
  if (!body || !body.content) return results;

  body.content.forEach(function(structEl) {
    if (!structEl.paragraph) return;
    var elements = structEl.paragraph.elements || [];

    // Collect all suggestion IDs referenced in this paragraph
    var ids = {};
    elements.forEach(function(el) {
      var run = el.textRun;
      if (!run) return;
      (run.suggestedDeletionIds || []).forEach(function(id) { ids[id] = true; });
      (run.suggestedInsertionIds || []).forEach(function(id) { ids[id] = true; });
    });

    Object.keys(ids).forEach(function(suggestionId) {
      if (seen[suggestionId]) return;
      seen[suggestionId] = true;

      var deletedText = "";
      var insertedText = "";
      var originalParaText = "";

      elements.forEach(function(el) {
        var run = el.textRun;
        if (!run || !run.content) return;
        var content = run.content;
        var isDel = (run.suggestedDeletionIds || []).indexOf(suggestionId) !== -1;
        var isIns = (run.suggestedInsertionIds || []).indexOf(suggestionId) !== -1;

        if (isDel) {
          deletedText += content;
          originalParaText += content; // deleted text was part of the original
        } else if (isIns) {
          insertedText += content;
          // not included in originalParaText (wasn't there before)
        } else {
          originalParaText += content; // unchanged text
        }
      });

      // Trim trailing newlines from runs
      deletedText = deletedText.replace(/\n$/, "");
      insertedText = insertedText.replace(/\n$/, "");
      originalParaText = originalParaText.replace(/\n$/, "").trim();

      // Only process if both sides of the replacement exist and paragraph has enough context
      if (deletedText && insertedText && originalParaText.length >= 10) {
        results.push({
          suggestionId: suggestionId,
          deletedText: deletedText,
          insertedText: insertedText,
          paragraphContext: originalParaText,
        });
      }
    });
  });

  return results;
}

function processDocument_(docId, stats) {
  try {
    var comments = getUnprocessedComments_(docId);
    if (comments.length === 0) {
      Logger.log("No unprocessed comments for doc: " + docId);
      return;
    }

    Logger.log("Found " + comments.length + " unprocessed comments.");

    var docName = "";
    try { docName = DriveApp.getFileById(docId).getName(); } catch (e) { docName = docId; }

    for (var i = 0; i < comments.length; i++) {
      if (!checkExecutionTime_()) {
        Logger.log("Time limit approaching. Stopping.");
        break;
      }

      var comment = comments[i];
      var threadInfo = comment._threadInfo;
      var originalText = comment.quotedFileContent.value;
      var editorComment = threadInfo.latestUserComment;

      Logger.log(
        "Processing comment " + comment.id +
        (threadInfo.isFollowUp ? " (follow-up #" + threadInfo.threadIndex + ")" : "")
      );

      try {
        var suggestion = callBackend_(
          docId,
          comment.id,
          originalText,
          editorComment,
          threadInfo.isFollowUp ? threadInfo.conversationHistory : null,
          threadInfo.isFollowUp
        );

        if (suggestion && suggestion.trim()) {
          var replyContent = CONFIG.AI_PREFIX + ":\n\n" + suggestion;
          postReplyContent_(docId, comment.id, replyContent);
          stats.processed++;
          Logger.log("  SUCCESS: Posted suggestion for comment " + comment.id);

          // Log interaction to Google Sheet
          logInteractionToSheet_(
            docId,
            docName,
            comment.id,
            threadInfo.threadIndex,
            editorComment,
            originalText,
            suggestion
          );
        } else {
          stats.skipped++;
          Logger.log("  SKIPPED: Empty suggestion for comment " + comment.id);
        }

        rateLimitDelay_();
      } catch (e) {
        stats.errors++;
        Logger.log("  ERROR on comment " + comment.id + ": " + e.message);
      }
    }
  } catch (e) {
    stats.errors++;
    Logger.log("ERROR on doc " + docId + ": " + e.message);
  }
}

// ── STYLE GUIDE SEEDING ─────────────────────────────────────

function seedStyleGuide() {
  var doc;
  try {
    doc = DocumentApp.getActiveDocument();
  } catch (e) {
    Logger.log("Error: Must run from a Google Doc.");
    return;
  }

  if (!doc) {
    showAlert_("Please open a Google Doc first.");
    return;
  }

  var props = PropertiesService.getScriptProperties();
  var backendUrl = (props.getProperty(CONFIG.PROP_BACKEND_URL) || "").trim().replace(/\/+$/, "");
  var backendKey = (props.getProperty(CONFIG.PROP_BACKEND_KEY) || "").trim();

  if (!backendUrl || !backendKey) {
    showAlert_("Backend URL or API key not set. Go to Settings first.");
    return;
  }

  // Extract all paragraphs from the document
  var body = doc.getBody();
  var paragraphs = body.getParagraphs();
  var blocks = [];

  for (var i = 0; i < paragraphs.length; i++) {
    var text = paragraphs[i].getText().trim();
    // Skip empty, very short, or heading-only paragraphs
    if (text.length >= 20) {
      blocks.push(text);
    }
  }

  if (blocks.length === 0) {
    showAlert_(
      "No usable text blocks found (need paragraphs with 20+ characters).",
    );
    return;
  }

  // Confirm with user
  var ui = getUiSafe_();
  if (ui) {
    var confirm = ui.alert(
      "Seed Style Guide",
      "This will send " +
        blocks.length +
        ' text blocks from "' +
        doc.getName() +
        '" to the backend as style examples.\n\nContinue?',
      ui.ButtonSet.YES_NO,
    );
    if (confirm !== ui.Button.YES) return;
  }

  // Send to backend
  var payload = {
    blocks: blocks,
    docMeta: {
      tone: props.getProperty(CONFIG.PROP_DOC_TONE) || "",
      topic: props.getProperty(CONFIG.PROP_SEO_INTENT) || "",
    },
  };

  var options = {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + backendKey,
      "ngrok-skip-browser-warning": "true",
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  };

  try {
    var response = UrlFetchApp.fetch(backendUrl + "/seed-style", options);
    var code = response.getResponseCode();
    var rawText = response.getContentText();

    var body;
    try {
      body = JSON.parse(rawText);
    } catch (e) {
      showAlert_("Backend returned non-JSON (HTTP " + code + "): " + rawText.substring(0, 300));
      return;
    }

    if (code === 200 && body.stored > 0) {
      showAlert_(
        "Style guide seeded successfully!\n\n" +
          "Stored: " +
          body.stored +
          " blocks\n" +
          "Skipped: " +
          (body.total - body.stored) +
          " blocks\n\n" +
          "These will now be used as few-shot style examples for future rewrites.",
      );
    } else {
      var errMsg = "Backend error: " + (body.message || "Unknown error");
      if (body.errors && body.errors.length > 0) {
        errMsg += "\n\nFirst errors:\n" + body.errors.join("\n");
      }
      errMsg += "\n\nStored: " + (body.stored || 0) + " / Total: " + (body.total || 0);
      showAlert_(errMsg);
    }
  } catch (e) {
    showAlert_("Failed to reach backend: " + e.message);
  }
}

// ── BACKEND CLIENT ──────────────────────────────────────────

function callBackend_(docId, commentId, originalText, editorComment, conversationHistory, isFollowUp) {
  var props = PropertiesService.getScriptProperties();
  var backendUrl = (props.getProperty(CONFIG.PROP_BACKEND_URL) || "").trim().replace(/\/+$/, "");
  var backendKey = (props.getProperty(CONFIG.PROP_BACKEND_KEY) || "").trim();

  if (!backendUrl || !backendKey) {
    throw new Error("Backend URL or API key not set. Go to Settings.");
  }

  var keywordsRaw = props.getProperty(CONFIG.PROP_KEYWORDS) || "";
  var seoKeywords = keywordsRaw
    .split(",")
    .map(function (k) {
      return k.trim();
    })
    .filter(function (k) {
      return k.length > 0;
    });

  var payload = {
    docId: docId,
    commentId: commentId,
    originalText: originalText,
    editorComment: editorComment,
    seoKeywords: seoKeywords,
    docMeta: {
      tone: props.getProperty(CONFIG.PROP_DOC_TONE) || "",
      voice: props.getProperty(CONFIG.PROP_DOC_VOICE) || "active voice",
      readingLevel:
        props.getProperty(CONFIG.PROP_READING_LEVEL) || "general audience",
      topic: props.getProperty(CONFIG.PROP_SEO_INTENT) || "",
    },
  };

  // Attach conversation history for follow-up comments
  if (conversationHistory && conversationHistory.length > 0) {
    payload.conversationHistory = conversationHistory;
    payload.isFollowUp = true;
  }

  var options = {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + backendKey,
      "ngrok-skip-browser-warning": "true",
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  };

  var response = UrlFetchApp.fetch(backendUrl + "/rewrite", options);
  var code = response.getResponseCode();
  var rawText = response.getContentText();

  var body;
  try {
    body = JSON.parse(rawText);
  } catch (e) {
    throw new Error("Backend returned non-JSON (HTTP " + code + "): " + rawText.substring(0, 200));
  }

  if (code === 401) {
    throw new Error(
      "Backend authentication failed. Check API key in Settings.",
    );
  }

  if (body.status === "ok" && body.suggestion) {
    return body.suggestion;
  }

  // Partial success — backend returned a draft with warning
  if (body.status === "error" && body.suggestion) {
    return body.suggestion;
  }

  throw new Error("Backend error: " + (body.message || "Unknown error"));
}

// ── COMMENT HANDLING (Drive API v3) ─────────────────────────

function getUnprocessedComments_(docId) {
  var comments = [];
  var pageToken = null;
  var accessToken = ScriptApp.getOAuthToken();
  var baseUrl =
    "https://www.googleapis.com/drive/v3/files/" + docId + "/comments";

  do {
    var url =
      baseUrl +
      "?fields=comments(id,content,resolved,quotedFileContent,replies(id,content,createdTime)),nextPageToken";
    url += "&includeDeleted=false";
    url += "&pageSize=100";
    if (pageToken) {
      url += "&pageToken=" + encodeURIComponent(pageToken);
    }

    var response = UrlFetchApp.fetch(url, {
      method: "get",
      headers: { Authorization: "Bearer " + accessToken },
      muteHttpExceptions: true,
    });

    var code = response.getResponseCode();
    if (code !== 200) {
      throw new Error(
        "Drive API error (" + code + "): " + response.getContentText(),
      );
    }

    var data = JSON.parse(response.getContentText());

    if (data.comments) {
      for (var i = 0; i < data.comments.length; i++) {
        var comment = data.comments[i];
        if (comment.resolved) continue;
        if (!comment.quotedFileContent || !comment.quotedFileContent.value)
          continue;

        var threadInfo = analyzeThread_(comment);
        if (!threadInfo.needsProcessing) continue;

        // Attach thread info for downstream use
        comment._threadInfo = threadInfo;
        comments.push(comment);
      }
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return comments;
}

/**
 * Analyzes a comment thread and returns its processing state.
 * Detects follow-up user replies after AI responses.
 */
function analyzeThread_(comment) {
  var result = {
    needsProcessing: false,
    isFollowUp: false,
    conversationHistory: [],
    latestUserComment: "",
    threadIndex: 0
  };

  var replies = comment.replies || [];

  // No replies at all => first-time processing
  if (replies.length === 0) {
    result.needsProcessing = true;
    result.latestUserComment = comment.content || "";
    result.threadIndex = 0;
    return result;
  }

  // Build conversation history from the thread
  // Root comment is always the first "user" turn
  result.conversationHistory.push({
    role: "user",
    content: comment.content || ""
  });

  var lastAiReplyIndex = -1;
  var aiReplyCount = 0;

  for (var i = 0; i < replies.length; i++) {
    var reply = replies[i];
    var isAiReply = reply.content && reply.content.startsWith(CONFIG.AI_PREFIX);

    if (isAiReply) {
      result.conversationHistory.push({
        role: "ai",
        content: reply.content
      });
      lastAiReplyIndex = i;
      aiReplyCount++;
    } else {
      result.conversationHistory.push({
        role: "user",
        content: reply.content || ""
      });
    }
  }

  // No AI reply yet => needs first-time processing
  if (lastAiReplyIndex === -1) {
    result.needsProcessing = true;
    result.latestUserComment = comment.content || "";
    result.threadIndex = 0;
    return result;
  }

  // Check if there are user replies after the last AI reply
  var hasUserFollowUp = false;
  var latestUserContent = "";
  for (var j = lastAiReplyIndex + 1; j < replies.length; j++) {
    var r = replies[j];
    if (!(r.content && r.content.startsWith(CONFIG.AI_PREFIX))) {
      hasUserFollowUp = true;
      latestUserContent = r.content || "";
    }
  }

  if (hasUserFollowUp && latestUserContent) {
    result.needsProcessing = true;
    result.isFollowUp = true;
    result.latestUserComment = latestUserContent;
    result.threadIndex = aiReplyCount; // nth follow-up
  }
  // else: last reply is AI => nothing to do

  return result;
}

function postReplyContent_(docId, commentId, replyContent) {
  var accessToken = ScriptApp.getOAuthToken();
  var url =
    "https://www.googleapis.com/drive/v3/files/" +
    docId +
    "/comments/" +
    commentId +
    "/replies?fields=id,content";

  var response = UrlFetchApp.fetch(url, {
    method: "post",
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
    },
    payload: JSON.stringify({ content: replyContent }),
    muteHttpExceptions: true,
  });

  var code = response.getResponseCode();
  if (code !== 200) {
    throw new Error(
      "Failed to post reply (" + code + "): " + response.getContentText(),
    );
  }
}

/**
 * Creates an unanchored comment on the document via Drive API v3.
 * Used to post AI validation results for client suggestions.
 */
function createDocComment_(docId, content) {
  var accessToken = ScriptApp.getOAuthToken();
  var url = "https://www.googleapis.com/drive/v3/files/" + docId + "/comments?fields=id";

  var response = UrlFetchApp.fetch(url, {
    method: "post",
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
    },
    payload: JSON.stringify({ content: content }),
    muteHttpExceptions: true,
  });

  var code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error(
      "Failed to create comment (" + code + "): " + response.getContentText()
    );
  }
  Logger.log("  Comment posted OK (HTTP " + code + ")");
}

// ── GOOGLE SHEET LOGGING ────────────────────────────────────

/**
 * Gets or creates the interaction log spreadsheet.
 * Stores the sheet ID in Script Properties for reuse.
 */
function getOrCreateLogSheet_() {
  var props = PropertiesService.getScriptProperties();
  var sheetId = props.getProperty(CONFIG.PROP_LOG_SHEET_ID);

  if (sheetId) {
    try {
      var ss = SpreadsheetApp.openById(sheetId);
      return ss.getSheetByName(CONFIG.LOG_SHEET_NAME) || ss.getSheets()[0];
    } catch (e) {
      Logger.log("Stored sheet not accessible, creating new one: " + e.message);
    }
  }

  // Create new spreadsheet
  var ss = SpreadsheetApp.create("AI Blog Editor - Interaction Log");
  var sheet = ss.getActiveSheet();
  sheet.setName(CONFIG.LOG_SHEET_NAME);

  // Set headers
  var headers = [
    "Timestamp", "DocId", "DocName", "CommentId", "ThreadIndex",
    "UserComment", "OriginalText", "AIResponse", "Approval", "Synced"
  ];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
  sheet.setFrozenRows(1);

  // Add data validation for Approval column (column I = 9)
  var approvalRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(["APPROVED", "REJECTED"], true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange("I2:I").setDataValidation(approvalRule);

  // Store sheet ID
  props.setProperty(CONFIG.PROP_LOG_SHEET_ID, ss.getId());
  Logger.log("Created interaction log sheet: " + ss.getUrl());

  return sheet;
}

/**
 * Logs a single interaction to the Google Sheet.
 */
function logInteractionToSheet_(docId, docName, commentId, threadIndex, userComment, originalText, aiResponse) {
  try {
    var sheet = getOrCreateLogSheet_();
    var row = [
      new Date().toISOString(),
      docId,
      docName,
      commentId,
      threadIndex,
      userComment,
      originalText,
      aiResponse,
      "",  // Approval (empty = pending)
      ""   // Synced (empty = not yet)
    ];
    sheet.appendRow(row);
  } catch (e) {
    // Sheet logging should never break the main flow
    Logger.log("WARNING: Failed to log to sheet: " + e.message);
  }
}

// ── APPROVAL SYNC ───────────────────────────────────────────

/**
 * Reads approved rows from the sheet and sends them to the backend.
 * Called manually from the menu.
 */
function syncApprovedStyles() {
  SCRIPT_START_TIME = Date.now();
  var sheet;
  try {
    sheet = getOrCreateLogSheet_();
  } catch (e) {
    showAlert_("Could not open log sheet: " + e.message);
    return;
  }

  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) {
    showAlert_("No interactions logged yet.");
    return;
  }

  var headers = data[0];
  var colApproval = headers.indexOf("Approval");
  var colSynced = headers.indexOf("Synced");
  var colOriginal = headers.indexOf("OriginalText");
  var colAI = headers.indexOf("AIResponse");
  var colUserComment = headers.indexOf("UserComment");

  var approvedPairs = [];
  var approvedRowIndices = [];
  var rejectedRowIndices = [];

  for (var i = 1; i < data.length; i++) {
    if (!checkExecutionTime_()) break;

    var approval = (data[i][colApproval] || "").toString().toUpperCase().trim();
    var synced = (data[i][colSynced] || "").toString().toUpperCase().trim();

    if (approval === "APPROVED" && synced !== "YES") {
      approvedPairs.push({
        originalText: data[i][colOriginal],
        aiResponse: data[i][colAI],
        editorComment: data[i][colUserComment]
      });
      approvedRowIndices.push(i);
    } else if (approval === "REJECTED" && synced !== "YES") {
      rejectedRowIndices.push(i);
    }
  }

  // Send approved pairs to backend
  var storedCount = 0;
  if (approvedPairs.length > 0) {
    try {
      storedCount = sendApprovedToBackend_(approvedPairs);
      // Mark as synced
      for (var k = 0; k < approvedRowIndices.length; k++) {
        sheet.getRange(approvedRowIndices[k] + 1, colSynced + 1).setValue("YES");
      }
    } catch (e) {
      Logger.log("Error syncing approved pairs: " + e.message);
    }
  }

  // Mark rejected rows as synced (so they are not re-processed)
  for (var m = 0; m < rejectedRowIndices.length; m++) {
    sheet.getRange(rejectedRowIndices[m] + 1, colSynced + 1).setValue("YES");
  }

  showAlert_(
    "Sync Complete\n\n" +
    "Approved & stored: " + storedCount + "\n" +
    "Rejected & marked: " + rejectedRowIndices.length + "\n" +
    "Pending: " + (data.length - 1 - approvedRowIndices.length - rejectedRowIndices.length)
  );
}

/**
 * Sends approved pairs to the backend /approve-style endpoint.
 */
function sendApprovedToBackend_(pairs) {
  var props = PropertiesService.getScriptProperties();
  var backendUrl = (props.getProperty(CONFIG.PROP_BACKEND_URL) || "").trim().replace(/\/+$/, "");
  var backendKey = (props.getProperty(CONFIG.PROP_BACKEND_KEY) || "").trim();

  if (!backendUrl || !backendKey) {
    throw new Error("Backend URL or API key not set.");
  }

  var payload = {
    pairs: pairs.map(function (p) {
      return {
        originalText: p.originalText,
        aiResponse: p.aiResponse,
        editorComment: p.editorComment,
        docMeta: {
          tone: props.getProperty(CONFIG.PROP_DOC_TONE) || "",
          topic: props.getProperty(CONFIG.PROP_SEO_INTENT) || ""
        }
      };
    })
  };

  var response = UrlFetchApp.fetch(backendUrl + "/approve-style", {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + backendKey,
      "ngrok-skip-browser-warning": "true"
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  var body = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200) {
    throw new Error("Backend error: " + (body.message || "unknown"));
  }
  return body.stored || 0;
}

// ── SUGGESTION DUPLICATE PREVENTION ─────────────────────────

/**
 * Returns true if this suggestion has already been AI-validated for this doc.
 * Checks a JSON array stored in Script Properties.
 */
function hasProcessedSuggestion_(docId, suggestionId) {
  var props = PropertiesService.getScriptProperties();
  var key = CONFIG.PROP_PROCESSED_SUGGESTIONS + "_" + docId;
  try {
    var ids = JSON.parse(props.getProperty(key) || "[]");
    return ids.indexOf(suggestionId) !== -1;
  } catch (e) {
    return false;
  }
}

/**
 * Marks a suggestion ID as processed for this doc.
 * Keeps at most 200 IDs to stay within Script Properties size limits.
 */
function markSuggestionProcessed_(docId, suggestionId) {
  var props = PropertiesService.getScriptProperties();
  var key = CONFIG.PROP_PROCESSED_SUGGESTIONS + "_" + docId;
  try {
    var ids = JSON.parse(props.getProperty(key) || "[]");
    if (ids.indexOf(suggestionId) === -1) {
      ids.push(suggestionId);
      if (ids.length > 200) ids = ids.slice(-200); // keep the 200 most recent
      props.setProperty(key, JSON.stringify(ids));
    }
  } catch (e) {
    Logger.log("Warning: could not store processed suggestion ID: " + e.message);
  }
}

/**
 * Opens the interaction log spreadsheet URL.
 */
function openInteractionLog() {
  var props = PropertiesService.getScriptProperties();
  var sheetId = props.getProperty(CONFIG.PROP_LOG_SHEET_ID);
  if (!sheetId) {
    showAlert_("No interaction log exists yet. Process some comments first.");
    return;
  }
  var url = "https://docs.google.com/spreadsheets/d/" + sheetId;
  showAlert_("Open your interaction log:\n\n" + url);
}

// ── UI FUNCTIONS ────────────────────────────────────────────

function showSettings() {
  var ui = getUiSafe_();
  if (!ui) {
    Logger.log("Error: Must run from a Google Doc.");
    return;
  }
  var html = HtmlService.createHtmlOutput(getSettingsHtml_())
    .setWidth(450)
    .setHeight(500)
    .setTitle("AI Blog Editor Settings");
  ui.showModalDialog(html, "Settings");
}

function showAbout() {
  var ui = getUiSafe_();
  if (!ui) {
    Logger.log("AI Blog Editor v5.0 — Backend Mode");
    return;
  }
  ui.alert(
    "AI Blog Editor",
    "Version 5.0 — Backend Mode\n\n" +
      "Processes Google Docs comments via a Node.js backend.\n\n" +
      "Pipeline:\n" +
      "  Intent analysis \u2192 Medical safety gate \u2192 Style retrieval\n" +
      "  \u2192 Rewrite \u2192 Validators \u2192 Judge \u2192 Decision\n\n" +
      "Go to Settings to configure your backend URL and API key.",
    ui.ButtonSet.OK,
  );
}

function showCompletionSummary_(stats) {
  var msg =
    "Processing Complete: " +
    (stats.docName || "Document") +
    "\n\n" +
    "Suggestions posted: " +
    stats.processed +
    "\n" +
    "Skipped: " +
    stats.skipped +
    "\n" +
    "Errors: " +
    stats.errors +
    (stats.docs ? "\nDocuments processed: " + stats.docs : "");

  try {
    DocumentApp.getUi().alert(
      "AI Blog Editor",
      msg,
      DocumentApp.getUi().ButtonSet.OK,
    );
  } catch (e) {
    Logger.log(msg);
  }
}

// ── SETTINGS PERSISTENCE ────────────────────────────────────

function saveSettingsFromForm(
  backendUrl,
  backendKey,
  folderId,
  docTone,
  docVoice,
  readingLevel,
  seoIntent,
  keywords,
) {
  var props = PropertiesService.getScriptProperties();
  if (backendUrl) props.setProperty(CONFIG.PROP_BACKEND_URL, backendUrl.trim());
  if (backendKey) props.setProperty(CONFIG.PROP_BACKEND_KEY, backendKey.trim());
  if (folderId) props.setProperty(CONFIG.PROP_FOLDER_ID, folderId.trim());
  props.setProperty(CONFIG.PROP_DOC_TONE, docTone || "");
  props.setProperty(CONFIG.PROP_DOC_VOICE, docVoice || "active voice");
  props.setProperty(
    CONFIG.PROP_READING_LEVEL,
    readingLevel || "general audience",
  );
  props.setProperty(CONFIG.PROP_SEO_INTENT, seoIntent || "");
  props.setProperty(CONFIG.PROP_KEYWORDS, keywords || "");
  return "Settings saved successfully.";
}

function getSettingsValues() {
  var props = PropertiesService.getScriptProperties();
  return {
    backendUrl: props.getProperty(CONFIG.PROP_BACKEND_URL) || "",
    backendKey: props.getProperty(CONFIG.PROP_BACKEND_KEY) || "",
    folderId: props.getProperty(CONFIG.PROP_FOLDER_ID) || "",
    docTone: props.getProperty(CONFIG.PROP_DOC_TONE) || "",
    docVoice: props.getProperty(CONFIG.PROP_DOC_VOICE) || "active voice",
    readingLevel:
      props.getProperty(CONFIG.PROP_READING_LEVEL) || "general audience",
    seoIntent: props.getProperty(CONFIG.PROP_SEO_INTENT) || "",
    keywords: props.getProperty(CONFIG.PROP_KEYWORDS) || "",
  };
}

// ── SETTINGS HTML ───────────────────────────────────────────

function getSettingsHtml_() {
  return (
    "<!DOCTYPE html>" +
    "<html><head>" +
    "<style>" +
    "body { font-family: Arial, sans-serif; padding: 16px; overflow-y: auto; }" +
    "label { display: block; margin-top: 10px; font-weight: bold; font-size: 13px; }" +
    "input[type=text], input[type=password], select { width: 100%; padding: 8px; margin-top: 4px; box-sizing: border-box; border: 1px solid #ccc; border-radius: 4px; font-size: 13px; }" +
    ".section { margin-top: 16px; padding-top: 10px; border-top: 1px solid #eee; }" +
    ".section-title { font-size: 14px; font-weight: bold; color: #333; }" +
    "button { margin-top: 16px; padding: 10px 24px; background: #1a73e8; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 14px; }" +
    "button:hover { background: #1557b0; }" +
    ".note { font-size: 11px; color: #666; margin-top: 2px; }" +
    "#status { margin-top: 8px; font-size: 13px; color: green; }" +
    "</style>" +
    "</head><body>" +
    "<h3 style='margin-top:0'>\u2699\ufe0f Settings</h3>" +
    '<div class="section">' +
    '<div class="section-title">Backend Connection</div>' +
    "<label>Backend URL</label>" +
    '<input type="text" id="backendUrl" placeholder="http://localhost:8787">' +
    '<div class="note">The URL of your Node.js rewrite backend</div>' +
    "<label>Backend API Key</label>" +
    '<input type="password" id="backendKey" placeholder="your-backend-api-key">' +
    "</div>" +
    '<div class="section">' +
    '<div class="section-title">Folder</div>' +
    "<label>Target Folder ID</label>" +
    '<input type="text" id="folderId" placeholder="Google Drive folder ID">' +
    "</div>" +
    '<div class="section">' +
    '<div class="section-title">Content Settings</div>' +
    "<label>Document Tone</label>" +
    '<select id="docTone">' +
    '<option value="">Default</option>' +
    '<option value="professional">Professional</option>' +
    '<option value="conversational">Conversational</option>' +
    '<option value="academic">Academic</option>' +
    '<option value="empathetic">Empathetic</option>' +
    "</select>" +
    "<label>Voice</label>" +
    '<select id="docVoice">' +
    '<option value="active voice">Active Voice</option>' +
    '<option value="passive voice">Passive Voice</option>' +
    "</select>" +
    "<label>Reading Level</label>" +
    '<select id="readingLevel">' +
    '<option value="general audience">General Audience</option>' +
    '<option value="health-literate">Health Literate</option>' +
    '<option value="clinical">Clinical / Professional</option>' +
    "</select>" +
    "<label>SEO Topic / Intent</label>" +
    '<input type="text" id="seoIntent" placeholder="e.g., diabetes management">' +
    "<label>SEO Keywords (comma-separated)</label>" +
    '<input type="text" id="keywords" placeholder="keyword1, keyword2">' +
    "</div>" +
    '<button onclick="saveSettings()">Save Settings</button>' +
    '<div id="status"></div>' +
    "<script>" +
    "function loadSettings() {" +
    "  google.script.run.withSuccessHandler(function(v) {" +
    "    document.getElementById('backendUrl').value = v.backendUrl;" +
    "    document.getElementById('backendKey').value = v.backendKey;" +
    "    document.getElementById('folderId').value = v.folderId;" +
    "    document.getElementById('docTone').value = v.docTone;" +
    "    document.getElementById('docVoice').value = v.docVoice;" +
    "    document.getElementById('readingLevel').value = v.readingLevel;" +
    "    document.getElementById('seoIntent').value = v.seoIntent;" +
    "    document.getElementById('keywords').value = v.keywords;" +
    "  }).getSettingsValues();" +
    "}" +
    "function saveSettings() {" +
    "  google.script.run.withSuccessHandler(function(msg) {" +
    "    document.getElementById('status').textContent = msg;" +
    "  }).saveSettingsFromForm(" +
    "    document.getElementById('backendUrl').value," +
    "    document.getElementById('backendKey').value," +
    "    document.getElementById('folderId').value," +
    "    document.getElementById('docTone').value," +
    "    document.getElementById('docVoice').value," +
    "    document.getElementById('readingLevel').value," +
    "    document.getElementById('seoIntent').value," +
    "    document.getElementById('keywords').value" +
    "  );" +
    "}" +
    "loadSettings();" +
    "</script>" +
    "</body></html>"
  );
}
