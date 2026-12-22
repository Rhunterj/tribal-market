"use client";

import { useEffect, useState } from "react";
import { parseWatchlist, WATCHLIST_KEY } from "@/lib/watchlist";
import type { ItemRow } from "@/lib/rows";
import ItemTable from "./ItemTable";

export default function Watchlist() {
  const [rows, setRows] = useState<ItemRow[] | null>(null);
  const [ids, setIds] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const saved = parseWatchlist(localStorage.getItem(WATCHLIST_KEY));
    setIds(saved);
    if (saved.length === 0) return;
    fetch(`/api/items?ids=${saved.join(",")}`)
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<ItemRow[]>;
      })
      .then((data) => setRows(data))
      .catch(() => setFailed(true));
  }, []);

  if (ids === null) return null;
  if (ids.length === 0) return <p className="muted">Your watchlist is empty. Open an item and press “Add to watchlist”.</p>;
  if (failed) return <p className="muted">Could not load your watchlist. Try again later.</p>;
  if (rows === null) return <p className="muted">Loading…</p>;
  if (rows.length === 0) return <p className="muted">None of your watched items are tracked in this house.</p>;
  return <ItemTable rows={rows} />;
}
