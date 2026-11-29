import { describe, it, expect } from "vitest";
import { percentileOf, computeFactorProfile } from "@/analysis/factors";
import type { FundamentalMetrics } from "@/types/stock";

describe("factor profile", () => {
  it("interpolates percentiles and clamps the ends", () => {
    const b = Array.from({ length: 21 }, (_, i) => i * 10); // 0..200
    expect(percentileOf(-5, b)).toBe(0);
    expect(percentileOf(500, b)).toBe(100);
    expect(percentileOf(100, b)).toBe(50);
    expect(percentileOf(105, b)).toBe(53);
    expect(percentileOf(null, b)).toBeNull();
  });

  it("builds four factors and red flags for an NSE stock", () => {
    const f = { peRatio: 12, fcfYield: -0.02, netMargin: 0.15, roe: 0.2, altmanZScore: 1.2,
      debtToEquity: 3, interestCoverage: 1.1, currentRatio: 1.2 } as unknown as FundamentalMetrics;
    const closes = Array.from({ length: 300 }, (_, i) => 100 + i);
    const p = computeFactorProfile({ symbol: "KEC.NS", fundamentals: f, closes, volatility: 0.3, financialSector: false });
    expect(p.available).toBe(true);
    expect(p.factors.map((x) => x.key)).toEqual(["value", "momentum", "lowRisk", "quality"]);
    expect(p.factors.every((x) => x.percentile === null || (x.percentile >= 0 && x.percentile <= 100))).toBe(true);
    expect(p.factors[0].evidence.level).toBe("held up");
    expect(p.redFlags.map((r) => r.label)).toEqual(expect.arrayContaining(["Altman Z in distress zone", "High leverage", "Thin interest cover", "Burning cash"]));
  });

  it("is unavailable outside India", () => {
    expect(computeFactorProfile({ symbol: "AAPL", fundamentals: null, closes: [], volatility: null, financialSector: false }).available).toBe(false);
  });
});
