import { describe, expect, it } from "vitest";
import { isAuthorized } from "./revalidate";

describe("isAuthorized", () => {
  it("accepts the exact bearer secret", () => expect(isAuthorized("Bearer s3cret", "s3cret")).toBe(true));
  it("rejects a wrong, bare or missing header", () => {
    expect(isAuthorized("Bearer other", "s3cret")).toBe(false);
    expect(isAuthorized("s3cret", "s3cret")).toBe(false);
    expect(isAuthorized("Bearer s3cret ", "s3cret")).toBe(false);
    expect(isAuthorized(null, "s3cret")).toBe(false);
  });
  it("never matches when no secret is configured", () => {
    expect(isAuthorized("Bearer ", "")).toBe(false);
    expect(isAuthorized("Bearer undefined", undefined)).toBe(false);
  });
});
