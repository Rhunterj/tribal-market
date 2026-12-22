import pg from "pg";
import { SCHEMA_STATEMENTS } from "./schema.js";

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/** Node-postgres adapter (Neon etc.; SSL comes from the connection string). Not covered by tests: needs a server. */
export function pgDb(connectionString: string): Db & { end(): Promise<void> } {
  const pool = new pg.Pool({ connectionString, max: 3 });
  const wrap = (q: { query: pg.Pool["query"] }, inTx: boolean): Db => ({
    query: async (sql, params) => ({ rows: (await q.query(sql, params as any[])).rows }),
    tx: async (fn) => {
      if (inTx) return fn(wrap(q, true)); // already inside a transaction: join it
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(wrap(client, true));
        await client.query("COMMIT");
        return result;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  });
  return { ...wrap(pool, false), end: () => pool.end() };
}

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

export async function applySchema(db: Db): Promise<void> {
  for (const statement of SCHEMA_STATEMENTS) await db.query(statement);
}
