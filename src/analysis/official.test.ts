import { describe, it, expect } from "vitest";
import { applyOfficial, type OfficialRecord } from "@/analysis/official";
import type { FundamentalMetrics } from "@/types/stock";

const base = { peRatio: 20, roe: 0.086, netMargin: 0.1, priceToBook: 1.6, fcfYield: null, debtToEquity: 1, roa: 0.01,
  altmanZScore: null, currentRatio: null } as unknown as FundamentalMetrics;

// HDFC Bank, FY26 filing (Rs; crore x 1e7)
const hdfc: OfficialRecord = {
  fiscalYearEnd: "2026-03-31", filedAt: "2026-04-18T19:30:49+05:30", consolidated: true, bank: true,
  values: { netIncome: 76026e7, equity: 581514e7, revenue: 495463e7, totalAssets: 4908041e7, debt: 588485e7, cfo: 113506e7, capex: 0 },
  sources: { netIncome: "nse", equity: "nse" }, flags: ["Equity: filing 581,514 vs Yahoo 816,740"],
  ttm: { netIncome: 80102e7, revenue: null, throughQuarter: "2026-09-30", filedAt: null },
};

describe("official fundamentals", () => {
  it("fixes HDFC Bank's ROE and uses trailing earnings for P/E", () => {
    const { fundamentals: f, provenance } = applyOfficial(base, hdfc, 1262168e7);
    expect(f.roe).toBeCloseTo(0.1307, 3);
    expect(f.peRatio).toBeCloseTo(1262168 / 80102, 2);
    expect(f.priceToBook).toBeCloseTo(1262168 / 581514, 2);
    // banks: leverage and FCF stay as they were
    expect(f.debtToEquity).toBe(1);
    expect(f.fcfYield).toBeNull();
    expect(provenance.source).toBe("NSE filings");
    expect(provenance.flags).toHaveLength(1);
  });

  it("leaves Yahoo untouched when there is no filing", () => {
    expect(applyOfficial(base, undefined, 1e12).fundamentals).toBe(base);
  });
});
