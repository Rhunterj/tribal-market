import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s).digest();

/** True when the Authorization header is exactly "Bearer <secret>". Compared in constant time; an empty secret never matches. */
export function isAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || header === null) return false;
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}
