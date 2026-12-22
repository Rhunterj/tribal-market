import { blockAverages } from "@tribal-market/core";
import { heatCells, heatColor } from "@/lib/heat";
import styles from "./RhythmHeatmap.module.css";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = ["00", "03", "06", "09", "12", "15", "18", "21"];

/**
 * Weekday x 3-hour-block grid of the average price against the item's norm. Blank (hatched) where a block has too little data,
 * and entirely blank when `muted` (not enough weeks of history to show a pattern at all).
 */
export default function RhythmHeatmap({ rhythm, muted, note }: { rhythm: { ratioSum: number[]; n: number[] } | null; muted: boolean; note: string | null }) {
  const averages = rhythm && !muted ? blockAverages(rhythm.ratioSum, rhythm.n) : Array<number | null>(56).fill(null);
  const cells = heatCells(averages);
  const anyColour = cells.some((row) => row.some((c) => c.color));
  return (
    <figure className={styles.figure}>
      <figcaption className={styles.caption}>Typical price by weekday and hour (vs the item&apos;s norm)</figcaption>
      {note && <p className="muted">{note}</p>}
      <table className={styles.grid}>
        <caption className={styles.sr}>
          {anyColour ? "Average price against the item's norm for each 3-hour block of the week." : "No weekday and hour pattern to show yet."}
        </caption>
        <thead>
          <tr>
            <td />
            {HOURS.map((h) => (
              <th key={h} scope="col" className={styles.head}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cells.map((row, d) => (
            <tr key={DAYS[d]}>
              <th scope="row" className={styles.head}>
                {DAYS[d]}
              </th>
              {row.map((cell) => (
                <td
                  key={cell.label}
                  title={cell.title}
                  aria-label={cell.title}
                  className={cell.color ? styles.cell : `${styles.cell} ${styles.blank}`}
                  style={cell.color ? { background: cell.color } : undefined}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className={styles.legend} aria-hidden="true">
        <span>below norm</span>
        <span className={styles.swatch} style={{ background: heatColor(0.75)! }} />
        <span className={styles.swatch} style={{ background: heatColor(1)! }} />
        <span className={styles.swatch} style={{ background: heatColor(1.25)! }} />
        <span>above norm</span>
        <span className={`${styles.swatch} ${styles.blank}`} />
        <span>not enough data</span>
      </div>
    </figure>
  );
}
