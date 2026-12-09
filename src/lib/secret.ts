import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time check of a shared secret (e.g. a request header against an env var).
 * Both values are hashed first so the comparison takes the same time whatever their lengths.
 * Returns false when the expected secret is not configured: a missing env var never means "open".
 */
export function secretMatches(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!expected || !provided) return false;
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * True when an Authorization header is "Bearer <expected>". Vercel Cron sends
 * "Authorization: Bearer $CRON_SECRET" automatically when CRON_SECRET is set in the project.
 */
export function bearerMatches(authorization: string | null | undefined, expected: string | null | undefined): boolean {
  const m = (authorization ?? "").match(/^Bearer\s+(\S+)\s*$/i);
  return secretMatches(m?.[1], expected);
}
