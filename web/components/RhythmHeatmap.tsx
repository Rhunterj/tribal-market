import { blockAverages } from "@wowah/core";
import { heatCells, heatColor } from "@/lib/heat";
import styles from "./RhythmHeatmap.module.css";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = ["00", "03", "06", "09", "12", "15", "18", "21"];

/** Weekday x 3-hour-block grid of the average price against the item's norm. Blank (hatched) where a block has too little data. */
export default function RhythmHeatmap({ rhythm }: { rhythm: { ratioSum: number[]; n: number[] } | null }) {
  const cells = heatCells(rhythm ? blockAverages(rhythm.ratioSum, rhythm.n) : Array(56).fill(null));
  return (
    <figure className={styles.figure}>
      <figcaption className={styles.caption}>Typical price by weekday and hour (vs the item&apos;s norm)</figcaption>
      <div className={styles.grid} role="table" aria-label="Weekday by hour price heatmap">
        <span />
        {HOURS.map((h) => (
          <span key={h} className={styles.head}>
            {h}
          </span>
        ))}
        {cells.map((row, d) => (
          <div key={DAYS[d]} className={styles.rowGroup} role="row">
            <span className={styles.head}>{DAYS[d]}</span>
            {row.map((cell) => (
              <span
                key={cell.label}
                role="cell"
                title={cell.title}
                aria-label={cell.title}
                className={cell.color ? styles.cell : `${styles.cell} ${styles.blank}`}
                style={cell.color ? { background: cell.color } : undefined}
              />
            ))}
          </div>
        ))}
      </div>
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
