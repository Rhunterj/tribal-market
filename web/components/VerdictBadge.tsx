import type { NowVerdict } from "@tribal-market/core";
import { VERDICT_BADGE } from "@/lib/text";
import styles from "./VerdictBadge.module.css";

/** The text carries the verdict; colour only reinforces it. A stale house gets no badge at all. */
export default function VerdictBadge({ verdict }: { verdict: NowVerdict }) {
  if (verdict === "stale") return null;
  return <span className={`${styles.badge} ${styles[verdict]}`}>{VERDICT_BADGE[verdict]}</span>;
}
