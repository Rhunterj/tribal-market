import { describe, expect, it } from "vitest";
import { applyRecipeCode, KNOWN_KEY, knownSet, parseRecipeCode, PROFESSIONS_KEY, readKnown, readProfessions, toggleKnown, writeKnown, writeProfessions } from "./known";

const BAD = "That is not a Tribal Market recipe code.";

describe("parseRecipeCode", () => {
  it("parses one and several groups", () => {
    expect(parseRecipeCode("TM1;Alchemy;2454,2455|TM1;Cooking;")).toEqual({
      ok: true,
      groups: [
        { profession: "Alchemy", itemIds: [2454, 2455] },
        { profession: "Cooking", itemIds: [] },
      ],
    });
  });
  it.each(["", "   "])("asks for a code when blank", (c) => expect(parseRecipeCode(c)).toEqual({ ok: false, error: "Paste a code first." }));
  it.each(["hello", "TM2;Alchemy;1", "TM1;Alchemy", "TM1;Alchemy;1,x", "TM1;Alchemy;0", "TM1;Alchemy;-3", "TM1;Alchemy;1.5", "TM1;Alchemy;99999999999", "TM1;Alchemy;1|", "TM1;;1"])("rejects %s", (c) =>
    expect(parseRecipeCode(c)).toEqual({ ok: false, error: BAD }),
  );
  it("tolerates surrounding whitespace and repeated ids", () =>
    expect(parseRecipeCode(" TM1;Alchemy;5,5,6 \n")).toEqual({ ok: true, groups: [{ profession: "Alchemy", itemIds: [5, 6] }] }));
  it("rejects a code with more than 5,000 recipes", () => {
    const ids = Array.from({ length: 5001 }, (_, i) => i + 1).join(",");
    expect(parseRecipeCode(`TM1;Alchemy;${ids}`)).toEqual({ ok: false, error: "That code has too many recipes." });
  });
  it("accepts exactly 5,000 recipes", () => {
    const ids = Array.from({ length: 5000 }, (_, i) => i + 1).join(",");
    expect(parseRecipeCode(`TM1;Alchemy;${ids}`).ok).toBe(true);
  });
});

describe("applyRecipeCode", () => {
  const professions = [
    { id: 171, name: "Alchemy" },
    { id: 185, name: "Cooking" },
  ];
  it("replaces what was known for the professions in the code and leaves the others", () => {
    const out = applyRecipeCode({ alchemy: [1], cooking: [9], manual: [7] }, [{ profession: "Alchemy", itemIds: [2] }], professions);
    expect(out.known).toEqual({ alchemy: [2], cooking: [9], manual: [7] });
    expect(out.professionIds).toEqual([171]);
    expect(out.count).toBe(1);
  });
  it("stores the ids of an unrecognised profession without switching anything on", () => {
    const out = applyRecipeCode({ manual: [7] }, [{ profession: "Basket Weaving", itemIds: [3, 4] }], professions);
    expect(out.known).toEqual({ manual: [7], "basket weaving": [3, 4] });
    expect(out.professionIds).toEqual([]);
    expect(out.count).toBe(2);
  });
  it("matches profession names case-insensitively and does not mutate its input", () => {
    const known = { alchemy: [1] };
    const out = applyRecipeCode(known, [{ profession: "COOKING", itemIds: [] }], professions);
    expect(out.professionIds).toEqual([185]);
    expect(out.known).toEqual({ alchemy: [1], cooking: [] });
    expect(known).toEqual({ alchemy: [1] });
  });
});

describe("toggleKnown", () => {
  it("toggles by hand: on adds to manual, off removes from every source", () => {
    expect(toggleKnown({ alchemy: [2] }, 5, true)).toEqual({ alchemy: [2], manual: [5] });
    expect(toggleKnown({ alchemy: [2, 5], manual: [5] }, 5, false)).toEqual({ alchemy: [2], manual: [] });
    expect([...knownSet({ alchemy: [2], manual: [5] })].sort()).toEqual([2, 5]);
  });
  it("does not duplicate an id already in manual", () => expect(toggleKnown({ manual: [5] }, 5, true)).toEqual({ manual: [5] }));
});

describe("storage", () => {
  const memory = (initial: string | null = null) => {
    let value = initial;
    return { getItem: () => value, setItem: (_k: string, v: string) => void (value = v) };
  };
  const throwing = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };

  it("uses the agreed keys", () => {
    expect(PROFESSIONS_KEY).toBe("tribal-market.professions");
    expect(KNOWN_KEY).toBe("tribal-market.known");
  });
  it("round-trips professions and known", () => {
    const s = memory();
    expect(writeProfessions([171, 185], s)).toBe(true);
    expect(readProfessions(s)).toEqual([171, 185]);
    expect(writeKnown({ alchemy: [1, 2], manual: [3] }, s)).toBe(true);
    expect(readKnown(s)).toEqual({ alchemy: [1, 2], manual: [3] });
  });
  it.each([[null], ["not json"], ["[1,2]"], ["null"], ['{"a":"x"}']])("reads %s as empty", (raw) => {
    expect(readKnown(memory(raw))).toEqual({});
  });
  it("drops bad ids inside a known list", () => expect(readKnown(memory('{"a":[1,"2",-1,1.5,1,3]}'))).toEqual({ a: [1, 3] }));
  it("reads professions defensively", () => {
    expect(readProfessions(memory("nope"))).toEqual([]);
    expect(readProfessions(memory('{"a":1}'))).toEqual([]);
    expect(readProfessions(memory("[171,\"x\",-2,171]"))).toEqual([171]);
  });
  it("keeps at most 5,000 ids in total", () => {
    const big = JSON.stringify({ a: Array.from({ length: 4000 }, (_, i) => i + 1), b: Array.from({ length: 4000 }, (_, i) => i + 5001) });
    const total = Object.values(readKnown(memory(big))).reduce((n, l) => n + l.length, 0);
    expect(total).toBe(5000);
  });
  it("never throws on blocked or missing storage", () => {
    expect(readKnown(throwing)).toEqual({});
    expect(readProfessions(throwing)).toEqual([]);
    expect(writeKnown({ a: [1] }, throwing)).toBe(false);
    expect(writeProfessions([1], throwing)).toBe(false);
    expect(readKnown(null)).toEqual({});
    expect(writeKnown({}, null)).toBe(false);
  });
});
