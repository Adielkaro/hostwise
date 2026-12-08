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
