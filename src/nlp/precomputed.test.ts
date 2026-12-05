import { describe, it, expect } from "vitest";
import { usablePrecomputed, loadPrecomputed, liveOrFallback } from "@/nlp/precomputed";

const now = Date.parse("2026-12-04T12:00:00Z");
const good = { generatedAt: "2026-12-04T11:30:00Z", sampleData: false, stats: { uniqueHeadlines: 900 }, articles: [{}] };

describe("precomputed intel sweep", () => {
  it("accepts a recent, non-empty sweep", () => expect(usablePrecomputed(good, now)).toBe(true));
  it("rejects old, empty, sample or malformed copies", () => {
    expect(usablePrecomputed({ ...good, generatedAt: "2026-12-04T09:00:00Z" }, now)).toBe(false);
    expect(usablePrecomputed({ ...good, articles: [] }, now)).toBe(false);
    expect(usablePrecomputed({ ...good, stats: { uniqueHeadlines: 0 } }, now)).toBe(false);
    expect(usablePrecomputed({ ...good, sampleData: true }, now)).toBe(false);
    expect(usablePrecomputed({ ...good, generatedAt: "nonsense" }, now)).toBe(false);
    expect(usablePrecomputed(null, now)).toBe(false);
  });
  it("never throws: a failed fetch is null", async () => {
    const boom = (async () => { throw new Error("down"); }) as unknown as typeof fetch;
    expect(await loadPrecomputed(boom)).toBeNull();
    const notFound = (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    expect(await loadPrecomputed(notFound)).toBeNull();
  });
});

describe("live sweep with an older copy as fallback", () => {
  const live = { ...good, generatedAt: "live" };
  const old = { ...good, generatedAt: "old" };
  const never = () => new Promise<typeof good>(() => {});

  it("uses the live sweep when it works", async () => {
    const r = await liveOrFallback(async () => live, async () => old, 100);
    expect(r).toEqual({ data: live, fallback: false });
  });
  it("uses the older copy when the sweep is too slow, fails or is empty", async () => {
    expect((await liveOrFallback(never, async () => old, 20)).data).toBe(old);
    expect((await liveOrFallback(async () => { throw new Error("x"); }, async () => old, 100)).fallback).toBe(true);
    const empty = { ...good, stats: { uniqueHeadlines: 0 } };
    expect((await liveOrFallback(async () => empty, async () => old, 100)).data).toBe(old);
  });
  it("returns an empty sweep, or throws, only when there is no copy", async () => {
    const empty = { ...good, stats: { uniqueHeadlines: 0 } };
    expect((await liveOrFallback(async () => empty, async () => null, 100)).data).toBe(empty);
    await expect(liveOrFallback(never, async () => null, 20)).rejects.toThrow("did not finish in time");
  });
  it("accepts a day-old copy only when asked to", () => {
    const dayOld = { ...good, generatedAt: "2026-12-03T14:00:00Z" };
    expect(usablePrecomputed(dayOld, now)).toBe(false);
    expect(usablePrecomputed(dayOld, now, 24 * 60 * 60 * 1000)).toBe(true);
  });
});
