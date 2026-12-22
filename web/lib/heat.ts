import { blockLabel, CONFIG } from "@tribal-market/core";
import { formatPct } from "./format";

const SCALE = 0.25; // ±25% against the norm is the full colour
const BELOW_HUE = 212;
const ABOVE_HUE = 32;

/** Diverging colour for a block's average ratio to norm: neutral at 1.0, blue below, amber above. Null for an invalid block. */
export function heatColor(ratio: number | null): string | null {
  if (ratio === null) return null;
  const t = Math.min(Math.abs(ratio - 1) / SCALE, 1);
  const hue = ratio < 1 ? BELOW_HUE : ABOVE_HUE;
  const saturation = Math.round(8 + 62 * t);
  const lightness = Math.round(24 + 24 * t);
  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}

export type HeatCell = { label: string; title: string; color: string | null };

const pad = (h: number) => String(h).padStart(2, "0");

/** 7 rows (Mon-Sun) of 8 cells (00, 03, ... 21) from the 56 block averages. */
export function heatCells(averages: (number | null)[]): HeatCell[][] {
  return Array.from({ length: 7 }, (_, day) =>
    Array.from({ length: 8 }, (_, slot) => {
      const block = day * 8 + slot;
      const { day: dayName, startHour, endHour } = blockLabel(block);
      const label = `${dayName} ${pad(startHour)}:00-${pad(endHour)}:00`;
      const avg = averages[block] ?? null;
      return {
        label,
        title: avg === null ? `${label}: not enough data` : `${label}: ${formatPct(avg - 1)} vs norm`,
        color: heatColor(avg),
      };
    }),
  );
}

/** What to say about the heatmap, and whether to draw it muted, given the history so far and whether a clear window exists. */
export function heatmapStatus(weeksOfData: number, hasClearPattern: boolean): { muted: boolean; note: string | null } {
  if (weeksOfData < CONFIG.rhythmMinWeeks) {
    return { muted: true, note: `Weekly pattern appears after ${CONFIG.rhythmMinWeeks} weeks of history.` };
  }
  if (!hasClearPattern) return { muted: false, note: "No clear weekly pattern yet: the differences below are within normal noise." };
  return { muted: false, note: null };
}
