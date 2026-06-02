import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { env } from "../env.js";

const dbPath = env.SQLITE_PATH;
const dir = path.dirname(dbPath);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

const db = new Database(dbPath);

let vssAvailable = false;
try {
  db.loadExtension("vss0");
  vssAvailable = true;
} catch (e) {
  // running without extension; retrieval will use JS cosine fallback
}

export function ensureSchema() {
  db.exec(`CREATE TABLE IF NOT EXISTS examples (
    id TEXT PRIMARY KEY,
    intent TEXT,
    medical_topic TEXT,
    tone TEXT,
    approved INTEGER,
    input TEXT,
    output TEXT,
    embedding BLOB,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS judgements (
    id TEXT PRIMARY KEY,
    comment_id TEXT,
    judge JSON,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS rewrites (
    id TEXT PRIMARY KEY,
    comment_id TEXT,
    status TEXT,
    reason TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );`);

  if (vssAvailable) {
    try {
      db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS examples_vss USING vss0(embedding(768));`);
    } catch (e) {
      // extension not present; that's ok.
    }
  }
}

export function insertExample(ex: {
  id: string;
  intent: string[];
  medical_topic?: string;
  tone?: string;
  approved: boolean;
  input: string;
  output: string;
  embedding: number[];
}) {
  const intentStr = JSON.stringify(ex.intent || []);
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO examples (id, intent, medical_topic, tone, approved, input, output, embedding)
     VALUES (@id, @intent, @medical_topic, @tone, @approved, @input, @output, @embedding)`
  );
  stmt.run({
    id: ex.id,
    intent: intentStr,
    medical_topic: ex.medical_topic ?? null,
    tone: ex.tone ?? null,
    approved: ex.approved ? 1 : 0,
    input: ex.input,
    output: ex.output,
    embedding: Buffer.from(Float32Array.from(ex.embedding).buffer),
  });

  // sync into vss table if present
  if (vssAvailable) {
    try {
      db.prepare(`INSERT OR REPLACE INTO examples_vss(rowid, embedding) VALUES ((SELECT rowid FROM examples WHERE id=?), ?);`).run(ex.id, Buffer.from(Float32Array.from(ex.embedding).buffer));
    } catch (e) {
      // ignore if vss not available
    }
  }
}

function cosineSimilarity(a: number[], b: Float32Array | number[]): number {
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * (b[i] ?? 0);
    magA += a[i] * a[i];
    magB += (b[i] ?? 0) * (b[i] ?? 0);
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export function retrieveExamples(opts: { intent: string[]; medical_topic?: string; tone?: string; limit?: number; embedding?: number[] }) {
  const limit = opts.limit ?? 3;

  // Try VSS if available
  if (vssAvailable) {
    try {
      const probeVector = opts.embedding ? Buffer.from(Float32Array.from(opts.embedding).buffer) : null;
      const row = db.prepare("SELECT count(*) as c FROM examples_vss").get() as { c: number };
      if (row.c > 0 && probeVector) {
        const stmt = db.prepare(
          `SELECT e.input, e.output FROM examples e
          JOIN examples_vss v ON e.rowid = v.rowid
          WHERE e.approved = 1 AND (json_extract(e.intent,'$') LIKE '%' || @intent || '%')
          ORDER BY vss_distance(v.embedding, @probe)
          LIMIT @limit;`
        );
        return stmt.all({ intent: opts.intent[0] || "", probe: probeVector, limit }) as { input: string; output: string }[];
      }
    } catch (e) {
      // fall through to JS cosine fallback
    }
  }

  // JS cosine-similarity fallback when VSS unavailable
  if (opts.embedding && opts.embedding.length > 0) {
    try {
      const allRows = db.prepare(
        `SELECT input, output, embedding FROM examples
        WHERE approved = 1
          AND (@intent = '' OR intent LIKE '%' || @intent || '%')
          AND (@topic IS NULL OR medical_topic = @topic)`
      ).all({ intent: opts.intent[0] || "", topic: opts.medical_topic ?? null }) as { input: string; output: string; embedding: Buffer }[];

      if (allRows.length > 0) {
        const scored = allRows
          .map(row => {
            const stored = new Float32Array(row.embedding.buffer, row.embedding.byteOffset, row.embedding.byteLength / 4);
            return { input: row.input, output: row.output, score: cosineSimilarity(opts.embedding!, stored) };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);
        return scored.map(s => ({ input: s.input, output: s.output }));
      }
    } catch (e) {
      // fall through to recency fallback
    }
  }

  // Final fallback: approved recents
  const stmt = db.prepare(
    `SELECT input, output FROM examples
    WHERE approved = 1
      AND (@intent = '' OR intent LIKE '%' || @intent || '%')
      AND (@topic IS NULL OR medical_topic = @topic)
    ORDER BY created_at DESC
    LIMIT @limit;`
  );
  return stmt.all({ intent: opts.intent[0] || "", topic: opts.medical_topic ?? null, limit }) as { input: string; output: string }[];
}

export function closeDb() {
  db.close();
}

export { db };
