import type { DailyPoint } from "@tribal-market/core/db";

const DAY_MS = 86_400_000;

/** One entry per calendar day from the first to the last given day; days without data carry `point: null` so charts show a break. */
export function withDayGaps(daily: DailyPoint[]): { day: string; point: DailyPoint | null }[] {
  const first = daily[0];
  const last = daily[daily.length - 1];
  if (!first || !last) return [];
  const byDay = new Map(daily.map((p) => [p.day, p]));
  const out: { day: string; point: DailyPoint | null }[] = [];
  for (let t = Date.parse(`${first.day}T00:00:00Z`); t <= Date.parse(`${last.day}T00:00:00Z`); t += DAY_MS) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push({ day, point: byDay.get(day) ?? null });
  }
  return out;
}
