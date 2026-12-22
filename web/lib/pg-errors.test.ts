import { describe, expect, it } from "vitest";
import { isMissingTable } from "./pg-errors";

describe("isMissingTable", () => {
  it("is true only for Postgres code 42P01", () => {
    expect(isMissingTable(Object.assign(new Error("relation does not exist"), { code: "42P01" }))).toBe(true);
    expect(isMissingTable({ code: "42P01" })).toBe(true);
    expect(isMissingTable({ code: "23505" })).toBe(false);
    expect(isMissingTable({})).toBe(false);
    expect(isMissingTable("42P01")).toBe(false);
    expect(isMissingTable(null)).toBe(false);
    expect(isMissingTable(undefined)).toBe(false);
  });
});
