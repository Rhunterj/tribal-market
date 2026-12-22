import type { NowVerdict } from "@wowah/core";
import { VERDICT_BADGE } from "@/lib/text";
import styles from "./VerdictBadge.module.css";

/** The text carries the verdict; colour only reinforces it. */
export default function VerdictBadge({ verdict }: { verdict: NowVerdict }) {
  return <span className={`${styles.badge} ${styles[verdict]}`}>{VERDICT_BADGE[verdict]}</span>;
}
