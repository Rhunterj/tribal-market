import type { Db } from "./db/db.js";

/** In-memory Postgres for tests. */
export async function pgliteDb(): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = new PGlite();
  type Q = { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> };
  const wrap = (q: Q, inTx: boolean): Db => ({
    query: async (sql, params) => ({ rows: (await q.query(sql, params as any[])).rows }),
    tx: (fn) => (inTx ? fn(wrap(q, true)) : lite.transaction((t) => fn(wrap(t as unknown as Q, true)))),
  });
  return wrap(lite as unknown as Q, false);
}
