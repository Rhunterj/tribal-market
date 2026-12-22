"use client";

import { useEffect, useState } from "react";
import { addToWatchlist, readWatchlist, removeFromWatchlist, writeWatchlist } from "@/lib/watchlist";
import styles from "./WatchButton.module.css";

export default function WatchButton({ id }: { id: number }) {
  const [watched, setWatched] = useState<boolean | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    setWatched(readWatchlist().includes(id));
  }, [id]);

  function toggle() {
    const current = readWatchlist();
    const next = current.includes(id) ? removeFromWatchlist(current, id) : addToWatchlist(current, id);
    const saved = writeWatchlist(next);
    setSaveFailed(!saved);
    if (saved) setWatched(next.includes(id));
  }

  return (
    <span>
      <button type="button" className={styles.button} onClick={toggle} disabled={watched === null} aria-pressed={watched === true}>
        {watched ? "Remove from watchlist" : "Add to watchlist"}
      </button>
      {saveFailed && <span className="muted" role="alert"> Could not save: browser storage is unavailable.</span>}
    </span>
  );
}
