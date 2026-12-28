import { blockLabel, CONFIG, isHouseStale, type NowVerdict } from "@tribal-market/core";
import { formatMoney, formatPct } from "./format";

/** Badge copy. A stale house shows no badge at all. */
export const VERDICT_BADGE: Record<Exclude<NowVerdict, "stale">, string> = {
  good: "GOOD TIME TO SELL",
  bad: "BAD TIME TO SELL",
  normal: "NORMAL",
  insufficient: "NOT ENOUGH DATA",
  unlisted: "NOT LISTED",
};

export function itemName(item: { id: number; name: string | null }): string {
  return item.name ?? `Item #${item.id}`;
}

const QUALITY_COLORS = ["#9d9d9d", "#ffffff", "#1eff00", "#4a9eff", "#c070ff", "#ff8000"];

export function qualityColor(quality: number | null): string {
  return QUALITY_COLORS[quality ?? 1] ?? QUALITY_COLORS[1]!;
}

type PriceState = { verdict: NowVerdict; latestMarket: number | null; latestAt: string | Date | null; pct: number | null };

/**
 * The item page's price sentence: "Listed at 84g 20s (+18% vs 14-day norm)" for an item listed now (no percentage claim
 * without a verdict); "Not listed right now. Last listed at 12g, 22 Dec 14:00." for one missing from the latest snapshot;
 * "Last seen at ..." when the house's data is stale.
 */
export function verdictLine(row: PriceState): string {
  const price = row.latestMarket;
  const when = row.latestAt === null ? null : hourLabel(new Date(row.latestAt).getTime());
  if (row.verdict === "stale") return price === null || when === null ? "Not listed in the latest hour" : `Last seen at ${formatMoney(price)}, ${when}`;
  if (row.verdict === "unlisted") return price === null || when === null ? "Not listed right now." : `Not listed right now. Last listed at ${formatMoney(price)}, ${when}.`;
  if (price === null) return "Not listed in the latest hour";
  return row.pct === null ? `Listed at ${formatMoney(price)}` : `Listed at ${formatMoney(price)} (${formatPct(row.pct)} vs 14-day norm)`;
}

/** The short price cell of an item row: "listed at" only for an item on the auction house now. */
export function priceText(row: { verdict: NowVerdict; latestMarket: number | null }): string {
  if (row.latestMarket === null || row.verdict === "unlisted") return "not listed";
  if (row.verdict === "stale") return `last seen ${formatMoney(row.latestMarket)}`;
  return `listed at ${formatMoney(row.latestMarket)}`;
}

/** "Data is 26 h old. Collection may have stopped." once the house's last hour is older than CONFIG.staleHours; else null. */
export function staleBanner(lastHour: Date | null, now: Date): string | null {
  if (lastHour === null || !isHouseStale(lastHour, now)) return null;
  return `Data is ${ageSpan(lastHour, now)} old. Collection may have stopped.`;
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

/** Why the movers list is empty. */
export function noMoversText(house: { firstHour: Date | null; dataHour: Date | null; weeksOfData: number }, now: Date): string {
  if (isHouseStale(house.dataHour, now)) return "No movers while the data is out of date.";
  if (house.weeksOfData * 7 < CONFIG.minDays) return collectingNote(house.firstHour);
  return "No big moves in well-stocked items right now.";
}

/** "10 min", "3 h", "3 days"; null under a minute. */
function ageSpan(then: Date, now: Date): string | null {
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return null;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

export function ageText(then: Date, now: Date): string {
  const span = ageSpan(then, now);
  return span === null ? "just now" : `${span} ago`;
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
