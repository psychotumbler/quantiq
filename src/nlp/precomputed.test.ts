import { describe, it, expect } from "vitest";
import { usablePrecomputed, loadPrecomputed } from "@/nlp/precomputed";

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
