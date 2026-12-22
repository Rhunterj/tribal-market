import Link from "next/link";
import { formatMoney, formatPct } from "@/lib/format";
import type { ItemRow } from "@/lib/rows";
import { itemName, qualityColor } from "@/lib/text";
import VerdictBadge from "./VerdictBadge";
import styles from "./ItemTable.module.css";

/** Item rows: name, listed-at price, percentage against the norm (only with a verdict), badge. Used server- and client-side. */
export default function ItemTable({ rows }: { rows: ItemRow[] }) {
  return (
    <ul className={styles.list}>
      {rows.map((row) => (
        <li key={row.id} className={styles.row}>
          <Link href={`/item/${row.id}`} className={styles.name} style={{ color: qualityColor(row.quality) }}>
            {itemName(row)}
          </Link>
          <span className={styles.price}>{row.latestMarket === null ? "not listed" : `listed at ${formatMoney(row.latestMarket)}`}</span>
          <span className={styles.pct}>{row.pct === null ? "" : `${formatPct(row.pct)} vs norm`}</span>
          <VerdictBadge verdict={row.verdict} />
        </li>
      ))}
    </ul>
  );
}
