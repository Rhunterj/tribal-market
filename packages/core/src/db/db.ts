import pg from "pg";
import { SCHEMA_STATEMENTS } from "./schema.js";

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/**
 * Node-postgres adapter (Neon etc.; SSL comes from the connection string). Queries are not covered by tests: needs a server.
 * Serverless-safe: an idle client closed by the server (Neon autosuspend, a frozen function) emits "error" on the pool,
 * which is logged rather than left to crash the process; the pool hands out a fresh client next time. Connecting gives
 * up after 10 s (a cold start must not hang to the function limit) and idle clients are dropped after 10 s.
 */
export function pgDb(connectionString: string): Db & { end(): Promise<void>; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString, max: 3, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 10_000 });
  pool.on("error", (err) => console.error(`Postgres idle client error (client dropped): ${err.message}`));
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
  return { ...wrap(pool, false), end: () => pool.end(), pool };
}

export async function applySchema(db: Db): Promise<void> {
  for (const statement of SCHEMA_STATEMENTS) await db.query(statement);
}
