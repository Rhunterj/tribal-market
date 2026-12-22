import { describe, expect, it } from "vitest";
import { describeError } from "../src/errors.js";

describe("describeError", () => {
  it("includes the stack and every cause in the chain", () => {
    const root = new Error("connect ETIMEDOUT");
    const middle = new Error("fetch failed", { cause: root });
    const top = new Error("Blizzard items snapshot request failed", { cause: middle });
    const text = describeError(top);
    expect(text).toContain("Error: Blizzard items snapshot request failed\n    at ");
    expect(text).toContain("Caused by: Error: fetch failed\n    at ");
    expect(text).toContain("Caused by: Error: connect ETIMEDOUT");
    expect(text.indexOf("fetch failed")).toBeLessThan(text.indexOf("ETIMEDOUT"));
  });

  it("describes non-Error values and causes", () => {
    expect(describeError("plain")).toBe("plain");
    expect(describeError(new Error("top", { cause: { code: 42 } }))).toContain('Caused by: {"code":42}');
  });

  it("stops on a cause cycle", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    a.cause = b;
    const text = describeError(a);
    expect(text.match(/Caused by/g)).toHaveLength(1);
    expect(text).toContain("(cause cycle)");
  });
});
