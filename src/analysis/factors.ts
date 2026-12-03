/**
 * Factor profile: where a stock ranks on the four things the backtest could
 * test, each with its own track record, instead of one Buy/Sell number.
 *
 * Why it replaced the composite score: a point-in-time replay of the old
 * score (2,130 NSE stocks, Dec 2022 - Jul 2026) found its weights were not
 * supported. Most of the Fundamental layer (Altman Z, current ratio,
 * debt/equity) had no relationship with later returns. The redesign was
 * chosen on 2022-24 data and tested once on 2025-26; see
 * docs/score-redesign-plan.md.
 *
 * Ranks are percentiles against `factor-reference.json`: the NSE universe
 * (stocks trading at least Rs 1 cr a day) at its latest month-end. Value is
 * ranked within the stock's industry, which is what held up out of sample.
 * The rest are ranked across the market.
 *
 * Balance-sheet measures are kept as red flags. They are worth knowing as
 * warnings, but they did not rank returns, so they are not scored.
 */
import reference from "@/analysis/factor-reference.json";
import type { FundamentalMetrics } from "@/types/stock";

export type FactorKey = "value" | "momentum" | "lowRisk" | "quality";
export type EvidenceLevel = "held up" | "mixed" | "weak" | "none";

export interface PeriodRecord { months: number; ic1: number; t1: number; hit: number; top: number; top_t: number }

export interface FactorReading {
  key: FactorKey;
  label: string;
  /** 0-100; higher is better on this factor. Null when inputs are missing. */
  percentile: number | null;
  /** Plain description of the inputs and how this stock measured. */
  basis: string;
  rankedAgainst: string;
  evidence: { level: EvidenceLevel; design: PeriodRecord; test: PeriodRecord };
}

export interface RedFlag { label: string; detail: string }

export interface FactorProfile {
  available: boolean;
  /** Why not, when unavailable. */
  reason?: string;
  referenceDate: string;
  factors: FactorReading[];
  redFlags: RedFlag[];
  periods: { design: [string, string]; test: [string, string] };
}

type Ref = typeof reference & {
  industry: Record<string, { n: number; ey: number[] | null; fcfy: number[] | null }>;
  symbolIndustry: Record<string, string>;
  market: Record<string, number[] | null>;
  evidence: Record<FactorKey, { level: EvidenceLevel; design: PeriodRecord; test: PeriodRecord }>;
};
const BUNDLED = reference as unknown as Ref;
export type FactorReference = Ref;

/** Percentile of `x` within breakpoints taken every 5th percentile. */
export function percentileOf(x: number | null, breaks: number[] | null | undefined): number | null {
  if (x === null || !Number.isFinite(x) || !breaks || breaks.length < 2) return null;
  if (x <= breaks[0]) return 0;
  const last = breaks.length - 1;
  if (x >= breaks[last]) return 100;
  for (let i = 1; i <= last; i++) {
    if (x <= breaks[i]) {
      const span = breaks[i] - breaks[i - 1];
      const f = span > 0 ? (x - breaks[i - 1]) / span : 0.5;
      return Math.round((100 * (i - 1 + f)) / last);
    }
  }
  return 100;
}

const mean = (xs: (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
};
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function computeFactorProfile(input: {
  symbol: string;
  fundamentals: FundamentalMetrics | null;
  /** Adjusted closes, oldest first, at least ~260 sessions for momentum. */
  closes: number[];
  /** Annualised volatility over the past year, as the risk panel computes it. */
  volatility: number | null;
  /** Banks and insurers: FCF yield is not meaningful. */
  financialSector: boolean;
  /** The stock's sector when the reference doesn't list it (NSE classification). */
  industry?: string | null;
}, published?: unknown): FactorProfile {
  // The monthly pipeline's fresher copy, when it parses; else the bundled one.
  const pub = published as Partial<Ref> | null | undefined;
  const REF: Ref = pub && pub.market && pub.industry && pub.symbolIndustry && pub.evidence && pub.asOf ? (pub as Ref) : BUNDLED;
  const base = {
    referenceDate: REF.asOf,
    periods: REF.periods as FactorProfile["periods"],
  };
  if (!/\.NS$/.test(input.symbol) && !/\.BO$/.test(input.symbol)) {
    return { ...base, available: false, reason: "The factor profile is built and tested on NSE stocks only so far.", factors: [], redFlags: [] };
  }
  const f = input.fundamentals;
  const ind = REF.symbolIndustry[input.symbol.replace(/\.BO$/, ".NS")] ?? input.industry ?? null;
  const indRef = ind ? REF.industry[ind] : undefined;

  // Value: earnings yield and FCF yield, within the industry.
  const pe = f?.peRatio ?? null;
  const ey = pe === null ? null : pe > 0 ? 1 / pe : -1;
  const fcfy = input.financialSector ? null : f?.fcfYield ?? null;
  const vBreaksEy = indRef?.ey ?? REF.market.ey;
  const vBreaksF = indRef?.fcfy ?? REF.market.fcfy;
  const value = mean([percentileOf(ey, vBreaksEy), percentileOf(fcfy, vBreaksF)]);

  // Momentum: 12 months to 1 month ago.
  const c = input.closes;
  const mom12 = c.length >= 253 ? c[c.length - 22] / c[c.length - 253] - 1 : null;
  const momentum = percentileOf(mom12, REF.market.mom12);

  // Low risk: lower volatility ranks higher.
  const volP = percentileOf(input.volatility, REF.market.vol);
  const lowRisk = volP === null ? null : 100 - volP;

  // Quality: net margin and ROE.
  const quality = mean([percentileOf(f?.netMargin ?? null, REF.market.nm), percentileOf(f?.roe ?? null, REF.market.roe)]);

  const ev = REF.evidence;
  const factors: FactorReading[] = [
    {
      key: "value", label: "Value", percentile: value,
      basis: [pe === null ? "P/E not available" : pe > 0 ? `P/E ${pe.toFixed(1)} (earnings yield ${pct(1 / pe)})` : "loss-making (no earnings yield)",
              input.financialSector ? "FCF yield not used for lenders" : fcfy === null ? "FCF yield not available" : `FCF yield ${pct(fcfy)}`].join(" · "),
      rankedAgainst: indRef ? `${ind} stocks (${indRef.n})` : "all NSE stocks (industry too small to rank within)",
      evidence: ev.value,
    },
    {
      key: "momentum", label: "Momentum", percentile: momentum,
      basis: mom12 === null ? "needs a year of prices" : `${mom12 >= 0 ? "+" : ""}${pct(mom12)} from 12 months ago to 1 month ago`,
      rankedAgainst: "all NSE stocks", evidence: ev.momentum,
    },
    {
      key: "lowRisk", label: "Low risk", percentile: lowRisk,
      basis: input.volatility === null ? "needs a year of prices" : `volatility ${pct(input.volatility)} a year (lower ranks higher)`,
      rankedAgainst: "all NSE stocks", evidence: ev.lowRisk,
    },
    {
      key: "quality", label: "Quality", percentile: quality,
      basis: [f?.netMargin == null ? "net margin n/a" : `net margin ${pct(f.netMargin)}`,
              f?.roe == null ? "ROE n/a" : `ROE ${pct(f.roe)}`].join(" · "),
      rankedAgainst: "all NSE stocks", evidence: ev.quality,
    },
  ];

  const redFlags: RedFlag[] = [];
  if (f) {
    if (!input.financialSector && f.altmanZScore !== null && f.altmanZScore < 1.8)
      redFlags.push({ label: "Altman Z in distress zone", detail: `Z = ${f.altmanZScore.toFixed(2)}; below 1.8 has historically signalled elevated bankruptcy risk.` });
    if (!input.financialSector && f.debtToEquity !== null && f.debtToEquity > 2)
      redFlags.push({ label: "High leverage", detail: `Debt is ${f.debtToEquity.toFixed(1)}× equity.` });
    if (f.interestCoverage !== null && f.interestCoverage < 1.5)
      redFlags.push({ label: "Thin interest cover", detail: `Operating profit covers interest only ${f.interestCoverage.toFixed(1)}×.` });
    if (pe !== null && pe <= 0)
      redFlags.push({ label: "Loss-making", detail: "Trailing earnings are negative." });
    if (!input.financialSector && fcfy !== null && fcfy < 0)
      redFlags.push({ label: "Burning cash", detail: `Free cash flow is negative (${pct(fcfy)} of market value).` });
    if (!input.financialSector && f.currentRatio !== null && f.currentRatio < 0.8)
      redFlags.push({ label: "Tight liquidity", detail: `Current ratio ${f.currentRatio.toFixed(2)}: short-term liabilities exceed short-term assets.` });
  }

  return { ...base, available: true, factors, redFlags };
}
