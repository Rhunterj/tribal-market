"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatMoney, formatQty } from "@/lib/format";
import { bandPaths, linePaths, tickCount, tickIndexes, xAt, yDomain } from "@/lib/series";
import { chartSummary } from "@/lib/text";
import styles from "./PriceChart.module.css";

export type ChartPoint = {
  /** Short x-axis label. */
  tick: string;
  /** Full time label for the hover readout. */
  label: string;
  /** Main line: market price (hourly) or typical price (daily). */
  line: number | null;
  /** Lowest buyout (hourly) or the day's low. */
  lower: number | null;
  /** The day's high; daily charts only. Drawn with `lower` as a band. */
  upper: number | null;
  qty: number | null;
};

const DEFAULT_WIDTH = 720;
const LEFT = 64;
const RIGHT_PAD = 10;
const PRICE_TOP = 8;
const PRICE_BOTTOM = 190;
const QTY_TOP = 204;
const QTY_BOTTOM = 246;
const H = 268;
const Y_TICKS = 3;

/** Price line (gaps are breaks), optional low/high band, quantity bars, and a hover readout. */
export default function PriceChart({ points, kind, caption }: { points: ChartPoint[]; kind: "hourly" | "daily"; caption: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const box = useRef<HTMLDivElement>(null);
  const descId = useId();

  // Draw at the container's real pixel width so axis text keeps its CSS size on phones.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(240, Math.round(el.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const W = width;
  const RIGHT = W - RIGHT_PAD;
  const n = points.length;
  const x = xAt(n, LEFT, RIGHT);
  const prices = points.flatMap((p) => [p.line, p.lower, p.upper].filter((v): v is number => v !== null));
  const [lo, hi] = yDomain(prices);
  const y = (v: number) => PRICE_BOTTOM - ((v - lo) / (hi - lo)) * (PRICE_BOTTOM - PRICE_TOP);
  const maxQty = Math.max(1, ...points.map((p) => p.qty ?? 0));
  const barW = Math.max(1, Math.min(8, ((RIGHT - LEFT) / Math.max(n, 1)) * 0.8));

  const line = linePaths(points.map((p) => p.line), x, y);
  const lower = kind === "hourly" ? linePaths(points.map((p) => p.lower), x, y) : [];
  const bands = kind === "daily" ? bandPaths(points.map((p) => p.lower), points.map((p) => p.upper), x, y) : [];

  function onMove(e: React.MouseEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const i = n > 1 ? Math.round(((px - LEFT) / (RIGHT - LEFT)) * (n - 1)) : 0;
    setHover(Math.max(0, Math.min(n - 1, i)));
  }

  const p = hover === null ? null : points[hover];
  const mainName = kind === "hourly" ? "Listed at" : "Typical";

  return (
    <figure className={styles.figure}>
      <figcaption className={styles.caption}>{caption}</figcaption>
      <div ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className={styles.svg} role="img" aria-label={caption} aria-describedby={descId} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {Array.from({ length: Y_TICKS }, (_, i) => {
          const v = lo + ((hi - lo) * i) / (Y_TICKS - 1);
          return (
            <g key={i}>
              <line x1={LEFT} x2={RIGHT} y1={y(v)} y2={y(v)} className={styles.grid} />
              <text x={LEFT - 6} y={y(v) + 4} className={styles.axis} textAnchor="end">
                {formatMoney(v)}
              </text>
            </g>
          );
        })}
        {bands.map((d, i) => (
          <path key={i} d={d} className={styles.band} />
        ))}
        {lower.map((s, i) => (s.lone ? null : <path key={i} d={s.d} className={styles.low} />))}
        {line.map((s, i) => (s.lone ? null : <path key={i} d={s.d} className={styles.line} />))}
        {[...line, ...lower].filter((s) => s.lone).map((s, i) => {
          const [cx, cy] = s.d.slice(1).split(" ");
          return <circle key={i} cx={cx} cy={cy} r={3} className={line.includes(s) ? styles.dot : styles.lowDot} />;
        })}
        {points.map((pt, i) =>
          pt.qty === null ? null : (
            <rect key={i} x={x(i) - barW / 2} width={barW} y={QTY_BOTTOM - (pt.qty / maxQty) * (QTY_BOTTOM - QTY_TOP)} height={(pt.qty / maxQty) * (QTY_BOTTOM - QTY_TOP)} className={styles.qty} />
          ),
        )}
        <text x={LEFT - 6} y={QTY_TOP + 8} className={styles.axis} textAnchor="end">
          qty {formatQty(maxQty)}
        </text>
        {tickIndexes(n, tickCount(W)).map((i) => (
          <text key={i} x={x(i)} y={H - 6} className={styles.axis} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>
            {points[i]!.tick}
          </text>
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PRICE_TOP} y2={QTY_BOTTOM} className={styles.guide} />}
      </svg>
      </div>
      <p id={descId} className={styles.sr}>
        {chartSummary(points.map((pt) => pt.line), mainName)}
      </p>
      <p className={styles.readout} aria-live="polite">
        {p
          ? `${p.label}: ${p.line === null ? "not listed" : `${mainName} ${formatMoney(p.line)}`}${
              kind === "daily" && p.lower !== null && p.upper !== null ? ` (low ${formatMoney(p.lower)}, high ${formatMoney(p.upper)})` : ""
            }${kind === "hourly" && p.lower !== null ? `, lowest buyout ${formatMoney(p.lower)}` : ""}${p.qty === null ? "" : `, quantity ${formatQty(p.qty)}`}`
          : "Hover the chart for details."}
      </p>
    </figure>
  );
}
