"use client";

import { useEffect, useState } from "react";
import { addToWatchlist, parseWatchlist, removeFromWatchlist, WATCHLIST_KEY } from "@/lib/watchlist";
import styles from "./WatchButton.module.css";

export default function WatchButton({ id }: { id: number }) {
  const [watched, setWatched] = useState<boolean | null>(null);

  useEffect(() => {
    setWatched(parseWatchlist(localStorage.getItem(WATCHLIST_KEY)).includes(id));
  }, [id]);

  function toggle() {
    const current = parseWatchlist(localStorage.getItem(WATCHLIST_KEY));
    const next = current.includes(id) ? removeFromWatchlist(current, id) : addToWatchlist(current, id);
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
    setWatched(next.includes(id));
  }

  return (
    <button type="button" className={styles.button} onClick={toggle} disabled={watched === null} aria-pressed={watched === true}>
      {watched ? "Remove from watchlist" : "Add to watchlist"}
    </button>
  );
}
