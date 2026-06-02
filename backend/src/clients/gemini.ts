import { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold } from "@google/generative-ai";
import { env } from "../env.js";
import { CircuitBreaker } from "../utils/circuitBreaker.js";
import { openRouterChat, type ChatMessage } from "./openrouter.js";
import pino from "pino";

const log = pino({ level: env.LOG_LEVEL });
const client = new GoogleGenerativeAI(env.GEMINI_API_KEY);
const breaker = new CircuitBreaker(Number(env.CIRCUIT_BREAKER_THRESHOLD), 60000);
const timeoutMs = Number(env.MODEL_TIMEOUT_MS);

interface GenerateOpts {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
}

async function geminiGenerate(opts: GenerateOpts): Promise<string> {
  return breaker.call(async () => {
    const genModel = client.getGenerativeModel({
      model: opts.model,
      systemInstruction: opts.systemPrompt,
      safetySettings: [
        { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
        { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
        { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
        { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
      ],
    });

    const resultPromise = genModel.generateContent({
      contents: [
        { role: "user", parts: [{ text: opts.userPrompt }] },
      ],
      generationConfig: {
        temperature: opts.temperature ?? 0.35,
        topP: opts.topP ?? 0.5,
        maxOutputTokens: opts.maxOutputTokens ?? 2048,
      },
    });

    const result = await Promise.race([
      resultPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Gemini timeout after ${timeoutMs}ms`)), timeoutMs)
      ),
    ]);

    const text = result.response.text();
    return text?.trim() ?? "";
  });
}

async function openRouterFallback(opts: GenerateOpts): Promise<string> {
  const messages: ChatMessage[] = [
    { role: "system", content: opts.systemPrompt },
    { role: "user", content: opts.userPrompt },
  ];

  // Try primary fallback first, then secondary
  const models = [env.WRITER_FALLBACK, env.WRITER_FALLBACK_2];
  for (const model of models) {
    try {
      log.info({ model }, "trying OpenRouter fallback");
      const result = await openRouterChat(model, messages, opts.temperature ?? 0.35);
      log.info({ model }, "OpenRouter fallback succeeded");
      return result;
    } catch (e: any) {
      log.warn({ model, err: e.message }, "OpenRouter fallback failed");
    }
  }

  throw new Error("All generation models failed (Gemini + OpenRouter fallbacks)");
}

export async function generateWithGemini(opts: GenerateOpts) {
  try {
    return await geminiGenerate(opts);
  } catch (geminiErr: any) {
    log.warn({ err: geminiErr.message }, "Gemini failed, falling back to OpenRouter");
    return await openRouterFallback(opts);
  }
}

// REST-based embedding using v1beta API
async function embedViaRest(text: string): Promise<number[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.EMBEDDING_MODEL}:embedContent?key=${env.GEMINI_API_KEY}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: `models/${env.EMBEDDING_MODEL}`,
      content: { parts: [{ text }] },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Embedding API error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return data.embedding.values;
}

export async function embedWithGemini(text: string) {
  return breaker.call(() => embedViaRest(text));
}

// Direct embed without circuit breaker — for batch operations like seed-style
export async function embedWithGeminiDirect(text: string) {
  return embedViaRest(text);
}
