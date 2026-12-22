const UNITS = [
  { size: 10000, suffix: "g" },
  { size: 100, suffix: "s" },
  { size: 1, suffix: "c" },
] as const;

/** Copper as gold/silver/copper: starts at the largest non-zero unit, shows at most it and the next one, omits zero parts. */
export function formatMoney(copper: number): string {
  let rest = Math.round(Math.abs(copper));
  const parts = UNITS.map(({ size, suffix }) => {
    const n = Math.floor(rest / size);
    rest -= n * size;
    return { n, suffix };
  });
  const first = parts.findIndex((p) => p.n > 0);
  if (first === -1) return "0c";
  const text = parts
    .slice(first, first + 2)
    .filter((p) => p.n > 0)
    .map((p) => `${p.n}${p.suffix}`)
    .join(" ");
  return copper < 0 ? `-${text}` : text;
}

/** A fraction as a whole percent with sign: 0.184 -> "+18%", -0.07 -> "-7%". */
export function formatPct(pct: number): string {
  const n = Math.round(pct * 100);
  if (n === 0) return "0%";
  return `${n > 0 ? "+" : ""}${n}%`;
}

/** A quantity as a whole number with thousands separators: 28842 -> "28,842". */
export function formatQty(qty: number): string {
  return Math.round(qty).toLocaleString("en-GB");
}
