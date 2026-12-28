const HOUR_MS = 3600_000;

/**
 * True when `price` sits with the moved price rather than with the norm: on the moved side of their geometric midpoint
 * (a 3s norm and a 23s price split at about 8s).
 */
export function atMovedPrice(price: number, norm: number, current: number): boolean {
  const mid = Math.sqrt(norm * current);
  return current >= norm ? price >= mid : price <= mid;
}

/**
 * How long the newest price has held: walks back from the newest priced hour while each priced hour is still at the
 * moved price. Hours without a price (not listed, not observed) neither end the run nor extend it.
 * `points` ascend in time. Null when there is no priced hour or the newest one is not at the moved price.
 */
export function moveHeld(points: { t: number; market: number | null }[], norm: number, current: number): { since: number; hours: number } | null {
  let latest: number | null = null;
  let since: number | null = null;
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]!;
    if (p.market === null) continue;
    if (!atMovedPrice(p.market, norm, current)) break;
    latest ??= p.t;
    since = p.t;
  }
  if (latest === null || since === null) return null;
  return { since, hours: Math.round((latest - since) / HOUR_MS) };
}
