import { afterEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/blizzard.js";

const env = { clientId: "id", clientSecret: "secret", region: "eu", rulesetId: 1 };
const LAST_MODIFIED = "Tue, 22 Dec 2026 10:07:03 GMT";

type Call = { url: string; init: RequestInit | undefined };

function stub(responses: (() => Response)[]) {
  const calls: Call[] = [];
  const queue = [...responses];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith("https://oauth.battle.net/token")) {
      return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
    }
    const next = queue.shift();
    if (!next) throw new Error("unexpected extra request");
    return next();
  }) as typeof fetch;
  return { fetchImpl, calls, apiCalls: () => calls.filter((c) => !c.url.includes("oauth.battle.net")) };
}

const ok = (body: unknown = { auctions: [] }, lastModified: string | null = LAST_MODIFIED) =>
  () => new Response(JSON.stringify(body), { status: 200, headers: lastModified ? { "Last-Modified": lastModified } : {} });
const status = (code: number) => () => new Response(null, { status: code });

afterEach(() => vi.useRealTimers());

describe("createApi", () => {
  it("requests a token with basic auth and client_credentials", async () => {
    const s = stub([ok()]);
    const api = await createApi(env, s.fetchImpl);
    await api.fetchSnapshot(113, "items", null);
    const token = s.calls[0]!;
    expect(token.url).toBe("https://oauth.battle.net/token");
    expect(token.init?.method).toBe("POST");
    const headers = token.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("id:secret").toString("base64")}`);
    expect(String(token.init?.body)).toBe("grant_type=client_credentials");
  });

  it("fetches the items and commodities snapshot paths with the dynamic namespace and a bearer token", async () => {
    const s = stub([ok(), ok()]);
    const api = await createApi(env, s.fetchImpl);
    await api.fetchSnapshot(113, "items", null);
    await api.fetchSnapshot(113, "commodities", null);
    const [items, commodities] = s.apiCalls();
    expect(items!.url).toBe("https://eu.api.blizzard.com/data/wow/ruleset/1/auctions/113?namespace=dynamic-forever-eu&locale=en_GB");
    expect(commodities!.url).toBe(
      "https://eu.api.blizzard.com/data/wow/ruleset/1/auctions/113/commodities?namespace=dynamic-forever-eu&locale=en_GB",
    );
    expect((items!.init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("parses Last-Modified and returns the body", async () => {
    const s = stub([ok({ auctions: [{ id: 1 }] })]);
    const api = await createApi(env, s.fetchImpl);
    const result = await api.fetchSnapshot(113, "items", null);
    expect(result).toEqual({ status: "ok", lastModified: new Date(LAST_MODIFIED), body: { auctions: [{ id: 1 }] } });
  });

  it("throws when Last-Modified is missing or unparseable", async () => {
    const s = stub([ok({}, null), ok({}, "not a date")]);
    const api = await createApi(env, s.fetchImpl);
    await expect(api.fetchSnapshot(113, "items", null)).rejects.toThrow(/Last-Modified/);
    await expect(api.fetchSnapshot(113, "items", null)).rejects.toThrow(/Last-Modified/);
  });

  it("sends If-Modified-Since and maps 304 to unchanged", async () => {
    const s = stub([status(304)]);
    const api = await createApi(env, s.fetchImpl);
    const result = await api.fetchSnapshot(113, "items", new Date(LAST_MODIFIED));
    expect(result).toEqual({ status: "unchanged" });
    expect((s.apiCalls()[0]!.init?.headers as Record<string, string>)["If-Modified-Since"]).toBe(LAST_MODIFIED);
  });

  it("omits If-Modified-Since when there is no mark", async () => {
    const s = stub([ok()]);
    const api = await createApi(env, s.fetchImpl);
    await api.fetchSnapshot(113, "items", null);
    expect(s.apiCalls()[0]!.init?.headers).not.toHaveProperty("If-Modified-Since");
  });

  it("retries 503 twice and succeeds on the third attempt", async () => {
    vi.useFakeTimers();
    const s = stub([status(503), status(503), ok()]);
    const api = await createApi(env, s.fetchImpl);
    const pending = api.fetchSnapshot(113, "items", null);
    await vi.advanceTimersByTimeAsync(2000 + 4000);
    expect((await pending).status).toBe("ok");
    expect(s.apiCalls()).toHaveLength(3);
  });

  it("retries 429 and gives up after the third retry", async () => {
    vi.useFakeTimers();
    const s = stub([status(429), status(503), status(503), status(503)]);
    const api = await createApi(env, s.fetchImpl);
    const pending = api.fetchSnapshot(113, "items", null);
    const assertion = expect(pending).rejects.toThrow(/503/);
    await vi.advanceTimersByTimeAsync(2000 + 4000 + 8000);
    await assertion;
    expect(s.apiCalls()).toHaveLength(4);
  });

  it("does not retry other failures", async () => {
    const s = stub([status(403)]);
    const api = await createApi(env, s.fetchImpl);
    await expect(api.fetchSnapshot(113, "items", null)).rejects.toThrow(/403/);
    expect(s.apiCalls()).toHaveLength(1);
  });

  it("retries a network failure or timeout", async () => {
    vi.useFakeTimers();
    let first = true;
    const calls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      calls.push(String(url));
      if (String(url).includes("oauth.battle.net")) return new Response(JSON.stringify({ access_token: "tok" }));
      if (first) {
        first = false;
        throw new DOMException("timed out", "TimeoutError");
      }
      return ok()();
    }) as typeof fetch;
    const api = await createApi(env, fetchImpl);
    const pending = api.fetchSnapshot(113, "items", null);
    await vi.advanceTimersByTimeAsync(2000);
    expect((await pending).status).toBe("ok");
  });

  it("retries the token request on 503", async () => {
    vi.useFakeTimers();
    let tokenCalls = 0;
    const fetchImpl = (async () => (++tokenCalls === 1 ? new Response(null, { status: 503 }) : new Response(JSON.stringify({ access_token: "tok" })))) as typeof fetch;
    const pending = createApi(env, fetchImpl);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toBeDefined();
    expect(tokenCalls).toBe(2);
  });

  it("cancels the unread body before retrying", async () => {
    vi.useFakeTimers();
    const cancelled = vi.fn();
    const body = new ReadableStream({ cancel: cancelled });
    const s = stub([() => new Response(body, { status: 503 }), ok()]);
    const api = await createApi(env, s.fetchImpl);
    const pending = api.fetchSnapshot(113, "items", null);
    await vi.advanceTimersByTimeAsync(2000);
    await pending;
    expect(cancelled).toHaveBeenCalled();
  });

  it("fails when the token request fails, without leaking the secret", async () => {
    const fetchImpl = (async () => new Response("denied", { status: 401 })) as typeof fetch;
    const error = await createApi(env, fetchImpl).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/401/);
    expect((error as Error).message).not.toContain("secret");
  });
});

describe("fetchItem", () => {
  const item = (quality: string) => ok({ id: 7, name: "Thing", quality: { type: quality } }, null);

  it("fetches from the static namespace and maps quality", async () => {
    const s = stub([item("EPIC")]);
    const api = await createApi(env, s.fetchImpl);
    expect(await api.fetchItem(7)).toEqual({ id: 7, name: "Thing", quality: 4, icon: null });
    expect(s.apiCalls()[0]!.url).toBe("https://eu.api.blizzard.com/data/wow/item/7?namespace=static-forever-eu&locale=en_GB");
  });

  it.each([
    ["POOR", 0],
    ["COMMON", 1],
    ["UNCOMMON", 2],
    ["RARE", 3],
    ["EPIC", 4],
    ["LEGENDARY", 5],
    ["ARTIFACT", 1],
  ])("maps %s to %i", async (type, expected) => {
    const api = await createApi(env, stub([item(type)]).fetchImpl);
    expect((await api.fetchItem(7))?.quality).toBe(expected);
  });

  it("falls back to classic1x when forever has no record", async () => {
    const s = stub([status(404), ok({ id: 7, name: "Destiny", quality: { type: "EPIC" } }, null)]);
    const api = await createApi(env, s.fetchImpl);
    expect(await api.fetchItem(7)).toEqual({ id: 7, name: "Destiny", quality: 4, icon: null });
    expect(s.apiCalls()[1]!.url).toBe("https://eu.api.blizzard.com/data/wow/item/7?namespace=static-classic1x-eu&locale=en_GB");
  });

  it("falls back to classic1x when forever answers without a name", async () => {
    const s = stub([ok({ id: 7 }, null), ok({ id: 7, name: "Old", quality: { type: "RARE" } }, null)]);
    const api = await createApi(env, s.fetchImpl);
    expect((await api.fetchItem(7))?.name).toBe("Old");
  });

  it("never asks classic1x when forever has a name", async () => {
    const s = stub([item("COMMON")]);
    const api = await createApi(env, s.fetchImpl);
    await api.fetchItem(7);
    expect(s.apiCalls()).toHaveLength(1);
  });

  it("returns null when both namespaces miss", async () => {
    const s = stub([status(404), status(404), ok({ id: 7, name: "" }, null), status(404)]);
    const api = await createApi(env, s.fetchImpl);
    expect(await api.fetchItem(7)).toBeNull();
    expect(await api.fetchItem(7)).toBeNull();
  });

  it("throws after retries are exhausted", async () => {
    vi.useFakeTimers();
    const s = stub([status(500), status(500), status(500), status(500)]);
    const api = await createApi(env, s.fetchImpl);
    const assertion = expect(api.fetchItem(7)).rejects.toThrow(/500/);
    await vi.advanceTimersByTimeAsync(14000);
    await assertion;
  });
});
