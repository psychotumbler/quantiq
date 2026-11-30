/**
 * Official fundamentals: companies' own NSE results filings, reconciled
 * against Yahoo (scripts/eval/publish_fundamentals.py, refreshed weekly).
 *
 * Why: Yahoo is wrong for some companies. HDFC Bank's equity, for one, is
 * about Rs 2.5 lakh crore too high since its merger, which halves its ROE.
 * Across 2,000+ companies Yahoo and the filings agree within 1% on profit
 * about 92% of the time; where they don't, the reconciliation picks the
 * figure consistent with the filing's own EPS x shares, or leaves it out.
 *
 * This replaces the profit-, equity- and cash-flow-based ratios. Ratios that
 * need line items the results filings don't carry (gross margin, current
 * ratio, Altman Z...) stay on Yahoo.
 */
import type { FundamentalMetrics } from "@/types/stock";

export interface OfficialRecord {
  fiscalYearEnd: string;
  filedAt: string | null;
  consolidated: boolean;
  bank: boolean;
  values: Partial<Record<"netIncome" | "equity" | "revenue" | "cfo" | "capex" | "debt" | "cash" | "totalAssets" | "shares", number>>;
  sources: Record<string, "nse" | "yahoo">;
  flags: string[];
  ttm?: { netIncome: number; revenue: number | null; throughQuarter: string; filedAt: string | null };
}

export interface OfficialFile { generated: string; companies: Record<string, OfficialRecord> }

export interface FundamentalsProvenance {
  source: "NSE filings" | "Yahoo";
  fiscalYearEnd?: string;
  filedAt?: string | null;
  consolidated?: boolean;
  ttmThrough?: string | null;
  /** Which source each replaced ratio came from, in words. */
  fields: Record<string, string>;
  /** Where the two sources disagreed. */
  flags: string[];
}

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

export function applyOfficial(
  base: FundamentalMetrics,
  rec: OfficialRecord | undefined,
  marketCap: number | null,
): { fundamentals: FundamentalMetrics; provenance: FundamentalsProvenance } {
  if (!rec) return { fundamentals: base, provenance: { source: "Yahoo", fields: {}, flags: [] } };
  const v = rec.values;
  const s = rec.sources;
  const out: FundamentalMetrics = { ...base };
  const fields: Record<string, string> = {};
  const fy = `FY${rec.fiscalYearEnd.slice(2, 4)}`;
  const label = (k: string) => (s[k] === "yahoo" ? "Yahoo (filing failed checks)" : `NSE filing`);
  const ok = (x: number | undefined): x is number => typeof x === "number" && Number.isFinite(x);

  const ttmNi = rec.ttm?.netIncome;
  const ni = v.netIncome;
  if (marketCap && (ok(ttmNi) || ok(ni))) {
    const earn = ok(ttmNi) ? ttmNi : ni!;
    out.peRatio = earn !== 0 ? marketCap / earn : null;
    fields.peRatio = ok(ttmNi) ? `NSE filings, last 4 quarters to ${rec.ttm!.throughQuarter}` : `${label("netIncome")}, ${fy}`;
  }
  if (ok(ni) && ok(v.equity) && v.equity > 0) {
    out.roe = ni / v.equity;
    fields.roe = `${label("netIncome")} profit / ${label("equity")} equity, ${fy}`;
  }
  if (ok(ni) && ok(v.revenue) && v.revenue > 0) {
    out.netMargin = ni / v.revenue;
    fields.netMargin = `${fy} ${rec.bank ? "profit / total income" : "profit / revenue from operations"}`;
  }
  if (ok(ni) && ok(v.totalAssets) && v.totalAssets > 0) out.roa = ni / v.totalAssets;
  if (marketCap && ok(v.equity) && v.equity > 0) {
    out.priceToBook = marketCap / v.equity;
    fields.priceToBook = `${label("equity")} equity, ${fy}`;
  }
  if (!rec.bank) {
    if (marketCap && ok(v.cfo) && ok(v.capex)) {
      out.fcfYield = (v.cfo - v.capex) / marketCap;
      fields.fcfYield = `${fy} operating cash flow minus capex, ${label("cfo")}`;
    }
    if (ok(v.debt) && ok(v.equity) && v.equity > 0) {
      out.debtToEquity = v.debt / v.equity;
      fields.debtToEquity = `${fy} borrowings / equity, NSE filing`;
    }
  }
  return {
    fundamentals: out,
    provenance: {
      source: "NSE filings", fiscalYearEnd: rec.fiscalYearEnd, filedAt: rec.filedAt, consolidated: rec.consolidated,
      ttmThrough: rec.ttm?.throughQuarter ?? null, fields, flags: rec.flags,
    },
  };
}

export function describeProvenance(p: FundamentalsProvenance): string {
  if (p.source !== "NSE filings") return "Figures from Yahoo Finance.";
  return `Profit, equity and cash flow from the company's own ${p.consolidated ? "consolidated" : "standalone"} results filed with NSE` +
    ` (FY${p.fiscalYearEnd!.slice(2, 4)} filed ${fmtDate(p.filedAt)}${p.ttmThrough ? `; earnings over the 4 quarters to ${p.ttmThrough}` : ""}).`;
}
