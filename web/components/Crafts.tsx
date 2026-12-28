"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import type { Craft } from "@tribal-market/core";
import { craftTag, groupByProfession, LISTING_NOTE, profitText, reasonText, salePriceNote, timingText, visibleCrafts } from "@/lib/crafts";
import { formatMoney, formatPct } from "@/lib/format";
import { applyRecipeCode, knownSet, parseRecipeCode, readKnown, readProfessions, toggleKnown, writeKnown, writeProfessions, type Known } from "@/lib/known";
import { itemName, qualityColor } from "@/lib/text";
import styles from "./Crafts.module.css";
import badge from "./VerdictBadge.module.css";

const tagClass = { good: `${badge.badge} ${badge.good}`, warn: `${badge.badge} ${badge.bad}`, muted: `muted ${styles.tag}` };

type Profession = { id: number; name: string };

const money = (v: number | null) => (v === null ? "—" : formatMoney(v));

/** Profit tables per chosen profession, with the recipes the player already knows. Everything the player chose lives in their browser. */
export default function Crafts({ professions }: { professions: Profession[] }) {
  const boxId = useId();
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [known, setKnown] = useState<Known>({});
  const [onlyKnown, setOnlyKnown] = useState(false);
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState("");
  const [importResult, setImportResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());

  useEffect(() => {
    setSelected(readProfessions().filter((id) => professions.some((p) => p.id === id)));
    setKnown(readKnown());
    setReady(true);
  }, [professions]);

  const selectionKey = selected.join(",");
  useEffect(() => {
    if (!ready) return;
    setFailed(false);
    if (selectionKey === "") {
      setCrafts([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    fetch(`/api/crafts?professions=${selectionKey}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<{ crafts: Craft[] }>;
      })
      .then((data) => {
        setCrafts(data.crafts);
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
        setLoading(false);
      });
    return () => controller.abort();
  }, [ready, selectionKey]);

  const select = (ids: number[]) => {
    setSelected(ids);
    writeProfessions(ids);
  };
  const toggleProfession = (id: number) => select(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  const setProductKnown = (productId: number, on: boolean) => {
    const next = toggleKnown(known, productId, on);
    setKnown(next);
    writeKnown(next);
  };

  const runImport = () => {
    const parsed = parseRecipeCode(code);
    if (!parsed.ok) {
      setImportResult({ ok: false, text: parsed.error });
      return;
    }
    const applied = applyRecipeCode(known, parsed.groups, professions);
    setKnown(applied.known);
    writeKnown(applied.known);
    select([...selected, ...applied.professionIds.filter((id) => !selected.includes(id))]);
    setImportResult({ ok: true, text: `Imported ${applied.count} recipes.` });
    setCode("");
  };

  const toggleOpen = (recipeId: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(recipeId)) next.add(recipeId);
      return next;
    });

  const knownIds = knownSet(known);
  const groups = groupByProfession(crafts, professions, selected);

  return (
    <div className="stack">
      <section aria-label="Professions">
        <div className={styles.toggles}>
          {professions.map((p) => (
            <button key={p.id} type="button" className={styles.toggle} aria-pressed={selected.includes(p.id)} onClick={() => toggleProfession(p.id)}>
              {p.name}
            </button>
          ))}
        </div>
        <label className={styles.check}>
          <input type="checkbox" checked={onlyKnown} onChange={(e) => setOnlyKnown(e.target.checked)} />
          Only recipes I know
        </label>
      </section>

      <section className={styles.import}>
        <label htmlFor={boxId}>Paste the code from /tm recipes</label>
        <textarea id={boxId} value={code} onChange={(e) => setCode(e.target.value)} rows={2} spellCheck={false} />
        <div className={styles.importRow}>
          <button type="button" className={styles.button} onClick={runImport}>
            Import
          </button>
          {importResult && (
            <p role="status" className={importResult.ok ? "muted" : styles.error}>
              {importResult.text}
            </p>
          )}
        </div>
      </section>

      {ready && selected.length === 0 && <p className="muted">Pick a profession above to see what is worth crafting.</p>}
      {failed && (
        <p className={styles.error} role="alert">
          Could not load crafts. Try again.
        </p>
      )}
      {loading && !failed && <p className="muted">Loading…</p>}

      {!failed && groups.length > 0 && <p className={`muted ${styles.listingNote}`}>{LISTING_NOTE}</p>}

      {!failed &&
        groups.map(({ profession, crafts: all }) => {
          const rows = visibleCrafts(all, knownIds, onlyKnown);
          return (
            <section key={profession.id}>
              <h2>{profession.name}</h2>
              {rows.length === 0 ? (
                loading ? null : <p className="muted">{onlyKnown ? "You do not know any of these recipes yet." : "No recipes yet."}</p>
              ) : (
                <div className={styles.scroll} role="region" aria-label={`${profession.name} recipes`} tabIndex={0}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">Recipe</th>
                        <th scope="col" className={styles.num}>Cost</th>
                        <th scope="col" className={styles.num}>Sale value</th>
                        <th scope="col" className={styles.num}>Profit</th>
                        <th scope="col" className={styles.num}>Margin</th>
                        <th scope="col">Buy</th>
                        <th scope="col">Sell</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((c) => (
                        <RecipeRows key={c.recipeId} craft={c} known={knownIds.has(c.productId)} dim={knownIds.size > 0} expanded={open.has(c.recipeId)} onExpand={() => toggleOpen(c.recipeId)} onKnown={(on) => setProductKnown(c.productId, on)} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}
    </div>
  );
}

function RecipeRows({ craft: c, known, dim, expanded, onExpand, onKnown }: { craft: Craft; known: boolean; dim: boolean; expanded: boolean; onExpand: () => void; onKnown: (on: boolean) => void }) {
  const loss = c.profit !== null && c.profit < 0;
  const name = c.name;
  const tag = craftTag(c);
  const note = salePriceNote(c);
  const detailId = `recipe-${c.recipeId}-ingredients`;
  return (
    <>
      <tr className={dim && !known ? styles.unknown : undefined}>
        <td>
          <div className={styles.recipe}>
            <button type="button" className={styles.expander} aria-expanded={expanded} aria-controls={expanded ? detailId : undefined} aria-label={`Ingredients for ${name}`} onClick={onExpand}>
              {expanded ? "−" : "+"}
            </button>
            <Link href={`/item/${c.productId}`} className={styles.name} style={{ color: qualityColor(c.productQuality) }}>
              {name}
              {c.craftedQuantity > 1 ? ` ×${c.craftedQuantity}` : ""}
            </Link>
            {tag && (
              <span className={tagClass[tag.tone]} title={tag.title}>
                {tag.text}
              </span>
            )}
            <button type="button" className={styles.known} aria-pressed={known} onClick={() => onKnown(!known)}>
              {known ? "Known" : "Mark as known"}
            </button>
          </div>
        </td>
        {c.reason ? (
          <td colSpan={4} className={styles.reason}>
            {reasonText(c.reason)}
          </td>
        ) : (
          <>
            <td className={styles.num}>{money(c.cost)}</td>
            <td className={styles.num}>
              {money(c.saleValue)}
              {note && (
                <span className={`muted ${styles.priceNote}`} title={note.title}>
                  {note.text}
                </span>
              )}
            </td>
            <td className={`${styles.num} ${loss ? styles.loss : ""}`}>{profitText(c) || "—"}</td>
            <td className={`${styles.num} ${loss ? styles.loss : ""}`}>{c.marginPct === null ? "—" : formatPct(c.marginPct / 100)}</td>
          </>
        )}
        <td>{timingText(c.buy)}</td>
        <td>{timingText(c.sell)}</td>
      </tr>
      {expanded && (
        <tr id={detailId} className={dim && !known ? styles.unknown : undefined}>
          <td colSpan={7} className={styles.detail}>
            <ul className={styles.ingredients}>
              {c.ingredients.map((i) => (
                <li key={i.itemId}>
                  <Link href={`/item/${i.itemId}`} className={styles.name} style={{ color: qualityColor(i.quality) }}>
                    {itemName({ id: i.itemId, name: i.name })}
                  </Link>
                  <span>{i.quantity}×</span>
                  <span>{i.unitPrice === null ? "no price" : `${formatMoney(i.unitPrice)} each`}</span>
                  <span>{i.source ?? "—"}</span>
                  <span>{timingText(i.buy)}</span>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
