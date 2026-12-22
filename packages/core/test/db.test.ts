import { afterEach, describe, expect, it, vi } from "vitest";
import { pgDb } from "../src/db/db.js";

// No server needed: pg.Pool connects lazily, and these tests never query.
describe("pgDb pool", () => {
  const dbs: ReturnType<typeof pgDb>[] = [];
  const make = () => {
    const db = pgDb("postgres://user:pass@127.0.0.1:1/none");
    dbs.push(db);
    return db;
  };
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(dbs.splice(0).map((db) => db.end()));
  });

  it("logs an idle client's error instead of crashing the process", () => {
    const db = make();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    // With no listener, EventEmitter throws an emitted "error" (an uncaught exception in a server).
    expect(() => db.pool.emit("error", new Error("terminating connection due to administrator command"))).not.toThrow();
    expect(logged).toHaveBeenCalledOnce();
    expect(String(logged.mock.calls[0]![0])).toContain("terminating connection");
  });

  it("gives up connecting after 10 s, drops idle clients after 10 s and keeps max 3", () => {
    const { options } = make().pool as unknown as { options: Record<string, unknown> };
    expect(options).toMatchObject({ connectionTimeoutMillis: 10_000, idleTimeoutMillis: 10_000, max: 3 });
  });
});
