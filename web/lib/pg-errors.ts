/** True for Postgres "undefined table" (42P01): the collector has not created the newer tables yet. */
export function isMissingTable(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "42P01";
}
