"use client";

import { useEffect, useState } from "react";
import type { ItemRow } from "@/lib/rows";
import ItemTable from "./ItemTable";
import styles from "./Search.module.css";

const DEBOUNCE_MS = 250;

export default function Search() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<ItemRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term === "") {
      setRows(null);
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/items?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        if (!res.ok) throw new Error(String(res.status));
        setRows((await res.json()) as ItemRow[]);
        setFailed(false);
      } catch (err) {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q]);

  return (
    <section>
      <input
        className={styles.input}
        type="search"
        placeholder="Search items by name"
        aria-label="Search items by name"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {failed && <p className={styles.note}>Search failed. Try again.</p>}
      {rows && rows.length === 0 && !failed && <p className={styles.note}>No tracked item matches “{q.trim()}”.</p>}
      {rows && rows.length > 0 && <ItemTable rows={rows} />}
    </section>
  );
}
