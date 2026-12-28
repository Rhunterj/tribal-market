import Link from "next/link";
import { formatPct } from "@/lib/format";
import type { ItemRow } from "@/lib/rows";
import { itemName, priceText, qualityColor } from "@/lib/text";
import { listedThinLabel } from "@/lib/thin";
import VerdictBadge from "./VerdictBadge";
import styles from "./ItemTable.module.css";

/** Item rows: name, price ("listed at" only when listed now), percentage against the norm (only with a verdict), badge; movers also say how long the move has held. Used server- and client-side. */
export default function ItemTable({ rows }: { rows: ItemRow[] }) {
  return (
    <ul className={styles.list}>
      {rows.map((row) => {
        const thin = listedThinLabel(row);
        return (
          <li key={row.id} className={styles.row}>
            <span>
              <Link href={`/item/${row.id}`} className={styles.name} style={{ color: qualityColor(row.quality) }}>
                {itemName(row)}
              </Link>
              {thin && (
                <span className={`muted ${styles.tag}`} title={thin.title}>
                  {thin.text}
                </span>
              )}
              {row.note && (
                <span className={`muted ${styles.note}`}>
                  {row.note.held}
                  {row.note.sale && (
                    <>
                      {" · "}
                      <span className={styles[row.note.sale.tone]} title={row.note.sale.title}>
                        {row.note.sale.text}
                      </span>
                    </>
                  )}
                </span>
              )}
            </span>
            <span className={styles.price}>{priceText(row)}</span>
            <span className={styles.pct}>{row.pct === null ? "" : `${formatPct(row.pct)} vs norm`}</span>
            {row.verdict === "stale" ? <span /> /* keeps the grid cell */ : <VerdictBadge verdict={row.verdict} />}
          </li>
        );
      })}
    </ul>
  );
}
