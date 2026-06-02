export interface ConversationTurn {
  role: "user" | "ai";
  content: string;
}

export interface RewriteRequest {
  docId: string;
  commentId: string;
  originalText: string;
  editorComment: string;
  seoKeywords?: string[];
  docMeta?: {
    tone?: string;
    voice?: string;
    readingLevel?: string;
    topic?: string;
  };
  userId?: string;
  traceId?: string;
  styleTopic?: string;
  conversationHistory?: ConversationTurn[];
  isFollowUp?: boolean;
}

export interface RewriteResponse {
  status: "ok" | "error";
  suggestion?: string;
  judge?: any;
  usedControlledRewrite?: boolean;
  message?: string;
}

export interface ApproveStyleRequest {
  pairs: Array<{
    originalText: string;
    aiResponse: string;
    editorComment: string;
    docMeta?: {
      tone?: string;
      topic?: string;
    };
  }>;
}
