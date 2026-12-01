/**
 * Point-in-time replay of the Stock Analysis score.
 *
 * For every month-end, for every stock with history, rebuild the layers the
 * app would have shown THEN, using the app's own code:
 *   Fundamental  buildCompany() on statements filed >= LAG_DAYS before the date
 *   Technical    interpretTechnicals() on the trailing 252 sessions
 *   Risk         computeRiskMetrics() on the trailing 252 sessions
 * and record the forward 1- and 3-month returns. scripts/eval/score_study.py
 * then asks whether higher scores came before higher returns.
 *
 * Left out, because their history does not exist for free:
 *   Sentiment (past analyst ratings), Institutional (past promoter filings).
 * Macro is the same for every stock on a date, so it cannot change a ranking.
 *
 *   SB_IN=dir/of/*.json.gz SB_OUT=rows.json npx vitest run src/analysis/eval/score-backtest
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import type { PriceData } from "@/types/stock";
import { buildCompany, VALUATION_TS, type TypeSeries } from "@/services/yahooFinance";
import { scoreFundamentals, scoreTechnicals, scoreRisk } from "@/analysis/composite";
import { interpretTechnicals } from "@/analysis/signals";
import { computeTechnicalIndicators } from "@/analysis/technicals";
import { computeRiskMetrics } from "@/analysis/risk";

const IN = process.env.SB_IN;
/** Indian listed companies must publish annual results within 60 days of year-end; 90 is a safe margin. */
const LAG_DAYS = 90;
const RF = 0.068;
const SHARES: Record<string, number> = process.env.SB_SHARES
  ? JSON.parse(readFileSync(process.env.SB_SHARES, "utf8")) : {};
const DAY = 86_400_000;

type Bar = [string, number | null, number | null, number | null, number | null, number | null];
interface Hist { bars: Bar[]; series: Record<string, [string, number][]> | null; currencies: Record<string, string> | null }

function monthEnds(dates: string[], today = new Date().toISOString().slice(0, 10)): number[] {
  const out: number[] = [];
  for (let i = 0; i < dates.length - 1; i++) if (dates[i].slice(0, 7) !== dates[i + 1].slice(0, 7)) out.push(i);
  // The last bar closes its month too once that month is over: without this a
  // stock counted as at the 30 Nov month-end only if Yahoo already had its
  // 1 Dec bar, and on 1 Dec 2026 a run ranked 609 stocks instead of ~890.
  // Only for the month that just ended, and only a bar in its last week, so a
  // delisted stock's final day never becomes a stray "month-end" of its own.
  const last = dates.length - 1;
  const t = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  t.setUTCDate(0);
  const prevMonth = t.toISOString().slice(0, 7);
  if (last >= 0 && dates[last].slice(0, 7) === prevMonth && Number(dates[last].slice(8, 10)) >= t.getUTCDate() - 6
      && out[out.length - 1] !== last) out.push(last);
  return out;
}

describe.skipIf(!IN)("score backtest replay", () => {
  it("rebuilds monthly scores", () => {
    const universe: [string, string, string, string, number][] =
      JSON.parse(readFileSync(join(__dirname, "..", "..", "nlp", "eval", "fixtures", "universe.json"), "utf8"));
    const industry = new Map(universe.map((r) => [r[0], r[2]]));
    // NSE's own classification (data/portfolio/industries.json) fills the ~2,100
    // stocks outside the Nifty 500, whose list file is the only other source.
    // Sector level, the same level the Nifty 500 file uses.
    if (process.env.SB_INDUSTRY) {
      const nse = JSON.parse(readFileSync(process.env.SB_INDUSTRY, "utf8")).symbols as Record<string, string[]>;
      for (const [sym, levels] of Object.entries(nse)) if (!industry.get(sym) && levels[1]) industry.set(sym, levels[1]);
    }
    const rows: Record<string, unknown>[] = [];
    let stocks = 0;

    for (const f of readdirSync(IN!).filter((x) => x.endsWith(".json.gz"))) {
      const symbol = f.replace(/\.json\.gz$/, "");
      const h: Hist = JSON.parse(gunzipSync(readFileSync(join(IN!, f))).toString("utf8"));
      const bars: PriceData[] = h.bars
        .filter((b) => b[1] !== null && (b[1] as number) > 0)
        .map(([date, close, adj, volume, high, low]) => ({
          date, open: close, high: high ?? close, low: low ?? close, close, volume, adjClose: adj ?? close,
        }));
      if (bars.length < 300) continue;
      stocks++;
      const dates = bars.map((b) => b.date);
      const adj = bars.map((b) => b.adjClose as number);

      // Market-cap readings, re-based onto any date by the price ratio.
      const capReadings = (h.series?.[VALUATION_TS.marketCap] ?? [])
        .map(([d, v]) => ({ t: Date.parse(d), v, i: dates.findIndex((x) => x >= d) }))
        .filter((r) => r.i >= 0 && r.v > 0);
      const statementCurrency = h.currencies?.annualTotalRevenue ?? null;
      // When Yahoo's market-cap series is empty (it was for every stock on
      // 1 Dec 2026), market value = shares outstanding x price. Shares: the
      // latest NSE filing (SB_SHARES), else Yahoo's basic average shares.
      // The price series is split-adjusted to today's share basis, so the
      // latest share count is the consistent one to multiply it by.
      const yahooShares = (h.series?.annualBasicAverageShares ?? []).slice().sort()[(h.series?.annualBasicAverageShares ?? []).length - 1]?.[1] ?? null;
      const shares: number | null = SHARES[symbol] ?? yahooShares;

      for (const i of monthEnds(dates)) {
        // SB_ALL=1 also keeps recent months with no forward return yet: they
        // are what the app's percentile reference is built from.
        if (i < 252 || (i + 63 >= bars.length && !process.env.SB_ALL)) continue;
        const asOf = dates[i];
        const t = Date.parse(asOf);
        const window = bars.slice(i - 251, i + 1);

        // --- Fundamentals as they were knowable on asOf
        let F: ReturnType<typeof scoreFundamentals> = null;
        let fDetail: Record<string, number> = {};
        let raw: Record<string, number | null> = {};
        if (h.series && statementCurrency === "INR") {
          const series = new Map<string, TypeSeries>();
          for (const [name, pts] of Object.entries(h.series)) {
            if (!name.startsWith("annual")) continue;
            const known = pts.filter(([d]) => Date.parse(d) + LAG_DAYS * DAY <= t);
            if (known.length) series.set(name, new Map(known));
          }
          if (series.size) {
            // Nearest market-cap reading (earlier preferred), moved to asOf by price.
            const before = capReadings.filter((r) => r.t <= t);
            const ref = before.length ? before[before.length - 1] : capReadings[0];
            const mcap = ref ? ref.v * (adj[i] / adj[ref.i])
              : shares && bars[i].close ? shares * (bars[i].close as number) : null;
            const ni = [...(series.get("annualNetIncome") ?? new Map()).entries()].sort().pop()?.[1] ?? null;
            if (mcap) {
              series.set(VALUATION_TS.marketCap, new Map([[asOf, mcap]]));
              if (ni !== null && ni !== 0) series.set(VALUATION_TS.pe, new Map([[asOf, mcap / ni]]));
            }
            const company = buildCompany(series, new Map([["annualTotalRevenue", "INR"], [VALUATION_TS.marketCap, "INR"]]), "IN", new Date(t));
            let fundamentals = company.fundamentals;
            const latest = company.financials[0];
            // Same bank/insurer rule as the stock route.
            if (latest && latest.revenue !== null && latest.grossProfit === null && latest.operatingIncome === null) {
              fundamentals = { ...fundamentals, fcfYield: null, fcfPerShare: null };
            }
            raw = {
              pe: fundamentals.peRatio, fcfy: fundamentals.fcfYield, nm: fundamentals.netMargin,
              roe: fundamentals.roe, roic: fundamentals.roic, de: fundamentals.debtToEquity,
              cr: fundamentals.currentRatio, ic: fundamentals.interestCoverage, z: fundamentals.altmanZScore,
              pb: fundamentals.priceToBook, mcap: company.marketCap,
            };
            const ni2 = [...(series.get("annualNetIncome") ?? new Map()).entries()].sort();
            raw.eg = ni2.length >= 2 && ni2[ni2.length - 2][1] > 0 ? ni2[ni2.length - 1][1] / ni2[ni2.length - 2][1] - 1 : null;
            F = scoreFundamentals(fundamentals);
            fDetail = Object.fromEntries((F?.signals ?? []).map((s) => [s.indicator, s.strength]));
          }
        }

        // --- Technicals and risk from the trailing year
        const T = scoreTechnicals(interpretTechnicals(window, computeTechnicalIndicators(window)));
        const risk = computeRiskMetrics(window, { riskFreeRate: RF });
        const R = scoreRisk(risk);
        raw.vol = risk.volatility; raw.dd = risk.maxDrawdown; raw.sharpe = risk.sharpeRatio;
        raw.mom12 = adj[i - 21] / adj[i - 252] - 1;   // 12-1 month momentum
        raw.mom6 = adj[i - 21] / adj[i - 126] - 1;
        raw.rev1 = adj[i] / adj[i - 21] - 1;          // last month (short-term reversal)

        // Liquidity: median daily traded value over the last 63 sessions, in crore.
        const tv = window.slice(-63).map((b) => ((b.close ?? 0) * (b.volume ?? 0)) / 1e7).sort((a, b) => a - b);

        rows.push({
          d: asOf, s: symbol, ind: industry.get(symbol) ?? null,
          liq: tv[Math.floor(tv.length / 2)],
          F: F?.score ?? null, T: T?.score ?? null, R: R?.score ?? null,
          fd: fDetail, x: raw,
          r1: i + 21 < adj.length ? adj[i + 21] / adj[i] - 1 : null,
          r3: i + 63 < adj.length ? adj[i + 63] / adj[i] - 1 : null,
        });
      }
    }
    writeFileSync(process.env.SB_OUT!, JSON.stringify(rows));
    console.log(`score backtest: ${stocks} stocks, ${rows.length} stock-months`);
    expect(rows.length).toBeGreaterThan(0);
  }, 3_600_000);
});
