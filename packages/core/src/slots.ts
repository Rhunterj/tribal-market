import { CONFIG } from "./config.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export type Day = (typeof DAYS)[number];

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Weekly slot 0..167 of a UTC hour in the given zone; Monday 00:00 local = 0. */
export function slotOf(utcHour: Date, timeZone: string = CONFIG.timeZone): number {
  const parts = formatterFor(timeZone).formatToParts(utcHour);
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  const day = DAYS.indexOf(weekday as Day);
  if (day < 0 || !Number.isInteger(hour)) throw new Error(`Cannot derive slot for ${utcHour.toISOString()}`);
  return day * 24 + hour;
}

/** 3-hour block 0..55 containing a weekly slot. */
export function blockOf(slot: number): number {
  return Math.floor(slot / 3);
}

export function blockLabel(block: number): { day: Day; startHour: number; endHour: number } {
  const startHour = (block % 8) * 3;
  return { day: DAYS[Math.floor(block / 8)] as Day, startHour, endHour: startHour + 3 };
}
