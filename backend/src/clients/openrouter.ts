import fetch from "node-fetch";
import { env } from "../env.js";
import { CircuitBreaker } from "../utils/circuitBreaker.js";

const breaker = new CircuitBreaker(Number(env.CIRCUIT_BREAKER_THRESHOLD), 60000);
const timeoutMs = Number(env.MODEL_TIMEOUT_MS);

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export async function openRouterChat(model: string, messages: ChatMessage[], temperature = 0.2) {
  return breaker.call(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: 2048,
        }),
        signal: controller.signal as any,
      });

      if (!res.ok) {
        const body = await res.text();
        throw new Error(`OpenRouter error ${res.status}: ${body}`);
      }

      const data: any = await res.json();
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (!text) throw new Error("Empty OpenRouter response");
      return text;
    } finally {
      clearTimeout(timer);
    }
  });
}
