const MAX_DEPTH = 10;

function one(value: unknown): string {
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** An error's stack followed by its `cause` chain ("Caused by: ..."), for the unattended job's log. Adds no secrets: the collector's messages name kinds, ids and HTTP statuses, never the token or credentials. */
export function describeError(err: unknown): string {
  const parts = [one(err)];
  const seen = new Set<unknown>([err]);
  let cause = err instanceof Error ? err.cause : undefined;
  for (let depth = 0; cause !== undefined && depth < MAX_DEPTH; depth++) {
    if (seen.has(cause)) {
      parts.push("(cause cycle)");
      break;
    }
    seen.add(cause);
    parts.push(`Caused by: ${one(cause)}`);
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return parts.join("\n");
}
