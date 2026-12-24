import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const MAX_ATTEMPTS = 4;
const BACKOFF_MS = [5_000, 10_000, 20_000];

export function sanitizeErrorMessage(raw: string): string {
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "[REDACTED_DB_URL]")
    .replace(/(password|secret|token|apikey)=[^\s&'"]+/gi, "$1=[REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export function emitGithubAnnotation(level: "error" | "notice", message: string) {
  if (process.env.GITHUB_ACTIONS === "true") {
    console.log(`::${level}::${message.replace(/\r?\n/g, " ")}`);
  }
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wybudza uśpioną bazę PostgreSQL (np. Neon/Supabase serverless) z ponowieniami i bezpiecznym logowaniem.
 */
export async function waitForDatabase(maxAttempts = MAX_ATTEMPTS): Promise<void> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    const msg = "Brak sekretu DATABASE_URL (pusty lub nieustawiony).";
    emitGithubAnnotation("error", msg);
    throw new Error(msg);
  }

  let lastError = "Unknown database error";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const startedAt = Date.now();
    const client = new Client({
      connectionString,
      connectionTimeoutMillis: 20_000,
    });
    try {
      await client.connect();
      await client.query("SELECT 1");
      await client.end().catch(() => {});
      const elapsed = Date.now() - startedAt;
      console.log(`PostgreSQL ready on attempt ${attempt}/${maxAttempts} (${elapsed} ms).`);
      return;
    } catch (error) {
      await client.end().catch(() => {});
      const errObj = error as { code?: string; message?: string } | null;
      const codePrefix = errObj?.code ? `[${errObj.code}] ` : "";
      lastError = sanitizeErrorMessage(`${codePrefix}${errObj?.message ?? String(error)}`);
      console.error(`Attempt ${attempt}/${maxAttempts} failed: ${lastError}`);
      if (attempt < maxAttempts) {
        const waitMs = BACKOFF_MS[attempt - 1] ?? 15_000;
        console.log(`Retrying database connection in ${waitMs / 1000}s...`);
        await sleep(waitMs);
      }
    }
  }

  const finalMsg = `PostgreSQL unreachable after ${maxAttempts} attempts: ${lastError}`;
  emitGithubAnnotation("error", finalMsg);
  throw new Error(finalMsg);
}

const isDirectEntry =
  typeof process.argv[1] === "string" && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  waitForDatabase().catch((error) => {
    const msg = sanitizeErrorMessage(error instanceof Error ? error.message : String(error));
    console.error(msg);
    process.exit(1);
  });
}
