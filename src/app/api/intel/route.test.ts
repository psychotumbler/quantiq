/**
 * Which copy /api/intel answers with: the precomputed sweep, a live sweep, this
 * instance's memory, or (when a live sweep fails) an older precomputed copy.
 * The route keeps module state, so each test loads a fresh copy of it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  precomputed: null as unknown,
  old: null as unknown,
  sweep: vi.fn(),
};

const sweepResult = (n: number) => ({
  articles: n ? [{ id: "a0" }] : [],
  stats: { feedsTried: 1, feedsOk: 1, feedsFailed: 0, rawHeadlines: n, uniqueHeadlines: n, understood: n,
           withEvent: 0, withCompany: 0, highMateriality: 0, staleDropped: 0, rescoredWithMarketCap: 0, elapsedMs: 5, failures: [] },
  generatedAt: "2026-12-05T06:00:00Z",
});

vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => { void fn(); }, connection: async () => {} }));
vi.mock("@/services", () => ({ getProvider: () => ({ id: "yahoo" }), isSampleData: () => false }));
vi.mock("@/services/yahooFinance", () => ({ getMarketCapsUsdMillions: async () => new Map(), getPriceHistory: async () => [] }));
vi.mock("@/nlp/priced", () => ({ attachPriceChecks: async () => 0 }));
vi.mock("@/nlp/inputs", () => ({ gatherInputs: async () => ({ universe: [], extra: [] }) }));
vi.mock("@/nlp/sources", () => ({ CORE_FEEDS: [], SECTOR_FEEDS: [], feedStats: () => ({ total: 0 }) }));
vi.mock("@/nlp/pipeline", () => ({
  sweep: (...a: unknown[]) => state.sweep(...a),
  rollupByCompany: () => [],
  rollupBySector: () => [],
}));
vi.mock("@/nlp/precomputed", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/nlp/precomputed")>();
  return {
    ...real,
    // The route asks for the recent copy with the default age limit and for the
    // fallback copy with FALLBACK_MAX_AGE_MS.
    loadPrecomputed: async (_f?: unknown, _t?: number, maxAge?: number) =>
      maxAge === real.FALLBACK_MAX_AGE_MS ? (state.old ?? state.precomputed) : state.precomputed,
  };
});

const copy = (generatedAt: string) => ({ ...sweepResult(900), companies: [], sectors: [], feeds: {}, sampleData: false, generatedAt });

async function call(query = "") {
  const { GET } = await import("./route");
  const res = await GET(new Request(`https://x.test/api/intel${query}`));
  const body = await res.json();
  return { res, body, source: res.headers.get("x-intel-source") ?? "", cdn: res.headers.get("cache-control") };
}

beforeEach(() => {
  vi.resetModules();
  state.precomputed = null;
  state.old = null;
  state.sweep = vi.fn(async () => sweepResult(900));
});

describe("/api/intel source selection", () => {
  it("answers with the precomputed copy when it is recent, without sweeping", async () => {
    state.precomputed = copy("2026-12-05T05:59:00Z");
    const r = await call();
    expect(r.source).toMatch(/^precomputed;/);
    expect(r.body.data.generatedAt).toBe("2026-12-05T05:59:00Z");
    expect(state.sweep).not.toHaveBeenCalled();
    expect(r.cdn).toContain("s-maxage");
  });

  it("sweeps live when there is no recent copy, then serves memory", async () => {
    const first = await call();
    expect(first.source).toMatch(/^sweep;/);
    const second = await call();
    expect(second.source).toMatch(/^memory;/);
    expect(state.sweep).toHaveBeenCalledTimes(1);
  });

  it("fresh=1 always sweeps and is never cached by the CDN", async () => {
    state.precomputed = copy("2026-12-05T05:59:00Z");
    const r = await call("?fresh=1");
    expect(r.source).toMatch(/^fresh;/);
    expect(state.sweep).toHaveBeenCalledTimes(1);
    expect(r.cdn).toBeNull();
  });

  it("an empty sweep is not cached: the next call tries again", async () => {
    state.sweep = vi.fn(async () => sweepResult(0));
    const r = await call();
    expect(r.body.data.stats.uniqueHeadlines).toBe(0);
    expect(r.cdn).toBeNull();
    await call();
    expect(state.sweep).toHaveBeenCalledTimes(2);
  });

  it("a failed sweep falls back to an older copy (5 Dec outage)", async () => {
    state.sweep = vi.fn(async () => { throw new Error("feeds down"); });
    state.old = copy("2026-12-05T02:00:00Z");
    const r = await call();
    expect(r.res.status).toBe(200);
    expect(r.source).toMatch(/^precomputed-old;/);
    expect(r.body.data.generatedAt).toBe("2026-12-05T02:00:00Z");
  });

  it("a failed sweep with no copy at all is a 500 with a message", async () => {
    state.sweep = vi.fn(async () => { throw new Error("feeds down"); });
    const r = await call();
    expect(r.res.status).toBe(500);
    expect(r.body.success).toBe(false);
    expect(r.body.error).toBe("feeds down");
  });
});
