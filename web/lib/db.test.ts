import { afterEach, describe, expect, it, vi } from "vitest";
import { faction } from "./db";

describe("faction", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults to Horde", () => {
    vi.stubEnv("FACTION", undefined);
    expect(faction()).toBe("Horde");
    vi.stubEnv("FACTION", "");
    expect(faction()).toBe("Horde");
  });

  it("takes the configured faction", () => {
    vi.stubEnv("FACTION", "Alliance");
    expect(faction()).toBe("Alliance");
  });

  it("refuses anything but a faction the game names", () => {
    vi.stubEnv("FACTION", "horde");
    expect(() => faction()).toThrow(/FACTION/);
    vi.stubEnv("FACTION", 'Horde" os.exit() --');
    expect(() => faction()).toThrow(/FACTION/);
  });
});
