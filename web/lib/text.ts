import { blockLabel, CONFIG, type NowVerdict } from "@wowah/core";
import { formatMoney, formatPct } from "./format";

export const VERDICT_BADGE: Record<NowVerdict, string> = {
  good: "GOOD TIME TO SELL",
  bad: "BAD TIME TO SELL",
  normal: "NORMAL",
  insufficient: "NOT ENOUGH DATA",
};

export function itemName(item: { id: number; name: string | null }): string {
  return item.name ?? `Item #${item.id}`;
}

const QUALITY_COLORS = ["#9d9d9d", "#ffffff", "#1eff00", "#4a9eff", "#c070ff", "#ff8000"];

export function qualityColor(quality: number | null): string {
  return QUALITY_COLORS[quality ?? 1] ?? QUALITY_COLORS[1]!;
}

/** "Listed at 84g 20s (+18% vs 14-day norm)"; no percentage claim without a verdict. */
export function verdictLine(price: number | null, pct: number | null): string {
  if (price === null) return "Not listed in the latest hour";
  return pct === null ? `Listed at ${formatMoney(price)}` : `Listed at ${formatMoney(price)} (${formatPct(pct)} vs 14-day norm)`;
}

const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
function windowText(block: number): string {
  const { day, startHour, endHour } = blockLabel(block);
  return `${day} ${hh(startHour)}-${hh(endHour)}`;
}

export function rhythmSentence(windows: { best: number; worst: number } | null): string {
  if (!windows) return "No clear weekly pattern yet";
  return `Usually highest: ${windowText(windows.best)} · lowest: ${windowText(windows.worst)}`;
}

const dayMonth = new Intl.DateTimeFormat("en-GB", { timeZone: CONFIG.timeZone, day: "numeric", month: "short" });

/** The plain sentence shown wherever thin data leaves a section empty. */
export function collectingNote(firstHour: Date | null): string {
  const needs = `Verdicts need ${CONFIG.minDays} days of history; weekly patterns need ${CONFIG.rhythmMinWeeks} weeks.`;
  return `${firstHour ? `Collecting since ${dayMonth.format(firstHour)}` : "No data collected yet"}. ${needs}`;
}

export function ageText(then: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

export function historyText(weeksOfData: number): string {
  const days = Math.floor(weeksOfData * 7 + 1e-9);
  if (days < 1) return "Less than a day of history";
  return `${days} ${days === 1 ? "day" : "days"} of history`;
}

const hourParts = new Intl.DateTimeFormat("en-GB", { timeZone: CONFIG.timeZone, day: "numeric", month: "short", hour: "2-digit", hourCycle: "h23" });

/** "22 Dec 14:00" in EU server time, for a Unix-ms hour. */
export function hourLabel(t: number): string {
  const part = (type: string) => hourParts.formatToParts(t).find((p) => p.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("hour")}:00`;
}

/** "22 Dec" for a YYYY-MM-DD day. */
export function dayLabel(day: string): string {
  return dayMonth.format(new Date(`${day}T12:00:00Z`));
}

/** "22 Dec 17:00 to now, 1 hour of data": what the hourly series really covers (first to last recorded hour). */
export function coverageText(points: { t: number; has: boolean }[], now: number): string {
  const recorded = points.filter((p) => p.has);
  const first = recorded[0];
  const last = recorded[recorded.length - 1];
  if (!first || !last) return "No listings recorded yet";
  const hours = Math.round((last.t - first.t) / 3_600_000) + 1;
  const span = hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const end = now - last.t < 3_600_000 ? "now" : hourLabel(last.t);
  return `${hourLabel(first.t)} to ${end}, ${span} of data`;
}

/** One-sentence accessible description of a price series: latest value and range. */
export function chartSummary(values: (number | null)[], name: string): string {
  const present = values.filter((v): v is number => v !== null);
  if (present.length === 0) return "No prices recorded.";
  const latest = present[present.length - 1]!;
  return `Latest ${name.toLowerCase()} ${formatMoney(latest)}; range ${formatMoney(Math.min(...present))} to ${formatMoney(Math.max(...present))} over ${present.length} recorded ${present.length === 1 ? "point" : "points"}.`;
}
