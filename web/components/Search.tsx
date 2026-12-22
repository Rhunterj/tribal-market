"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { highlightParts, isSearchable, MIN_SEARCH_CHARS } from "@/lib/highlight";
import type { ItemRow } from "@/lib/rows";
import { itemName, priceText, qualityColor } from "@/lib/text";
import styles from "./Search.module.css";

const DEBOUNCE_MS = 200;

/** Search box with suggestions from the third character; the typed characters are highlighted in each name. */
export default function Search() {
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<ItemRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const term = q.trim();
  const searchable = isSearchable(q);

  useEffect(() => {
    setActive(-1);
    if (!searchable) {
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
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, searchable]);

  const showList = open && searchable && rows !== null && rows.length > 0 && !failed;

  function go(row: ItemRow) {
    setOpen(false);
    router.push(`/item/${row.id}`);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!rows || rows.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % rows.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i <= 0 ? rows.length - 1 : i - 1));
    } else if (e.key === "Enter" && showList) {
      const row = rows[active === -1 ? 0 : active];
      if (row) go(row);
    }
  }

  return (
    <section className={styles.wrap}>
      <input
        className={styles.input}
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        placeholder="Search items by name"
        aria-label="Search items by name"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {showList && (
        <ul id={listId} role="listbox" aria-label="Matching items" className={styles.list}>
          {rows.map((row, i) => (
            <li
              key={row.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? `${styles.option} ${styles.active}` : styles.option}
              // mousedown, not click: the input's blur would close the list before a click lands.
              onMouseDown={(e) => {
                e.preventDefault();
                go(row);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className={styles.name} style={{ color: qualityColor(row.quality) }}>
                {highlightParts(itemName(row), term).map((part, n) =>
                  part.match ? (
                    <mark key={n} className={styles.mark}>
                      {part.text}
                    </mark>
                  ) : (
                    <span key={n}>{part.text}</span>
                  ),
                )}
              </span>
              <span className={styles.price}>{priceText(row)}</span>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className={styles.note}>Search failed. Try again.</p>}
      {term !== "" && !searchable && <p className={styles.note}>Type {MIN_SEARCH_CHARS} or more characters to see suggestions.</p>}
      {searchable && rows && rows.length === 0 && !failed && <p className={styles.note}>No tracked item matches “{term}”.</p>}
    </section>
  );
}
