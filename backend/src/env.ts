import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  PORT: z.string().default("8787"),
  BACKEND_API_KEY: z.string(),
  GEMINI_API_KEY: z.string(),
  OPENROUTER_API_KEY: z.string(),
  WRITER_MODEL: z.string().default("gemini-2.5-flash"),
  WRITER_FALLBACK: z.string().default("openai/gpt-oss-120b:free"),
  WRITER_FALLBACK_2: z.string().default("openai/gpt-oss-20b:free"),
  JUDGE_MODEL: z.string().default("openai/gpt-oss-120b:free"),
  JUDGE_FALLBACK: z.string().default("qwen/qwen-2.5-72b-instruct:free"),
  EMBEDDING_MODEL: z.string().default("text-embedding-004"),
  SQLITE_PATH: z.string().default("./data/style.db"),
  LOG_LEVEL: z.string().default("info"),
  MODEL_TIMEOUT_MS: z.string().default("30000"),
  CIRCUIT_BREAKER_THRESHOLD: z.string().default("3"),
});

export const env = envSchema.parse(process.env);
