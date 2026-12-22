/** Pure geometry for the SVG charts. Gaps (null values) are always breaks, never interpolated. */

export type LinePath = { d: string; lone: boolean };

const num = (v: number) => String(Math.round(v * 10) / 10);

/** Index ranges [start, end] of consecutive points for which `present` holds. */
function runs(length: number, present: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= length; i++) {
    if (i < length && present(i)) {
      if (start === -1) start = i;
    } else if (start !== -1) {
      out.push([start, i - 1]);
      start = -1;
    }
  }
  return out;
}

/** One path per unbroken run of values; a run of a single point is flagged `lone` so the caller can draw a dot. */
export function linePaths(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): LinePath[] {
  return runs(values.length, (i) => values[i] !== null).map(([start, end]) => {
    let d = "";
    for (let i = start; i <= end; i++) d += `${i === start ? "M" : "L"}${num(x(i))} ${num(y(values[i]!))}`;
    return { d, lone: start === end };
  });
}

/** Closed polygons between a lower and an upper series; a point missing either bound is a gap. */
export function bandPaths(lower: (number | null)[], upper: (number | null)[], x: (i: number) => number, y: (v: number) => number): string[] {
  return runs(lower.length, (i) => lower[i] !== null && upper[i] !== null).map(([start, end]) => {
    let d = "";
    for (let i = start; i <= end; i++) d += `${i === start ? "M" : "L"}${num(x(i))} ${num(y(lower[i]!))}`;
    for (let i = end; i >= start; i--) d += `L${num(x(i))} ${num(y(upper[i]!))}`;
    return `${d}Z`;
  });
}

/** x position of point i of n, spread over [left, right]; a single point sits in the middle. */
export function xAt(n: number, left: number, right: number): (i: number) => number {
  return (i) => (n > 1 ? left + ((right - left) * i) / (n - 1) : (left + right) / 2);
}

/** Padded [min, max] for the price axis; never below zero, never empty. */
export function yDomain(values: number[]): [number, number] {
  if (values.length === 0) return [0, 1];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = hi === lo ? Math.max(1, hi * 0.1) : (hi - lo) * 0.08;
  return [Math.max(0, Math.floor(lo - pad)), Math.ceil(hi + pad)];
}

/** How many x-axis labels fit a chart of this pixel width (about 100 px each), between 2 and 6. */
export function tickCount(width: number): number {
  return Math.max(2, Math.min(6, Math.floor(width / 100)));
}

/** Up to `count` evenly spaced point indexes out of n, always including the first and last. */
export function tickIndexes(n: number, count: number): number[] {
  if (n <= 0) return [];
  if (n <= count) return Array.from({ length: n }, (_, i) => i);
  return [...new Set(Array.from({ length: count }, (_, i) => Math.round((i * (n - 1)) / (count - 1))))];
}
