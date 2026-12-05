/**
 * GET /api/stock/:symbol
 *
 * Assembles the full data bundle for one security. The four upstream calls are
 * independent, so they run concurrently; each service function already absorbs
 * its own failures, which means a partial bundle (e.g. financials unavailable
 * for an ETF) still returns 200 with empty sections rather than failing the
 * whole request.
 */

import { applyOfficial, describeProvenance, type FundamentalsProvenance, type OfficialFile } from "@/analysis/official";
import { getPublished } from "@/services/published";
import { getYahooCompany } from "@/services/yahooFinance";
import { altmanZScore } from "@/analysis/fundamentals";
import { computeFactorProfile, type FactorProfile } from "@/analysis/factors";
import type {
  AnalystConsensus,
  APIResponse,
  CompositeScore,
  DCFResult,
  InsiderTransaction,
  SentimentData,
  RiskMetrics,
  FinancialStatement,
  FundamentalMetrics,
  PriceData,
  QuoteData,
  TechnicalIndicators,
  TechnicalSignal,
} from "@/types/stock";
import { getProvider, isSampleData } from "@/services";
import type { ProviderId } from "@/services";
import { computeTechnicalIndicators } from "@/analysis/technicals";
import { interpretTechnicals } from "@/analysis/signals";
import { computeRiskMetrics, computeBeta, DEFAULT_RISK_FREE_RATE } from "@/analysis/risk";
import {
  computeDcf,
  defaultDcfAssumptions,
  type DcfAssumptions,
} from "@/analysis/dcf";
import { getRiskFreeRate } from "@/services/fred";

/**
 * Assumed risk-free rate for INR-denominated analysis. A stated assumption:
 * India's 10-year government bond has yielded roughly 6.5–7.5% in recent
 * years, and no free source for the live figure was found.
 */
const INDIA_RISK_FREE_RATE = 0.068;
import { getNews, sampleNews } from "@/services/news";
import { getChart, getMarketRegime } from "@/services/market";
import { getMacro } from "@/services/fred";
import {
  getCompanyFilings,
  getShareholding,
  type Filing,
  type HoldingQuarter,
} from "@/services/nse";
import { computeComposite } from "@/analysis/composite";

export interface StockRouteData {
  symbol: string;
  quote: QuoteData | null;
  priceHistory: PriceData[];
  financials: FinancialStatement[];
  fundamentals: FundamentalMetrics | null;
  /** Derived locally from `priceHistory`, not fetched. */
  technicals: TechnicalIndicators | null;
  /**
   * Phase 2b interpretation of `technicals`. Only indicators that could
   * actually be computed appear, so a short history yields a short list rather
   * than a full set of fabricated neutrals.
   */
  technicalSignals: TechnicalSignal[];
  /** Layer 6, derived locally from `priceHistory`. `null` without bars. */
  risk: RiskMetrics | null;
  /** Sell-side recommendation counts, when the provider has them. */
  analysts: AnalystConsensus | null;
  /** Recent open-market insider trades, when the provider has them. */
  insiderTransactions: InsiderTransaction[];
  /** Weighted score across the layers that had data. Not investment advice. Superseded in the UI by `factorProfile`. */
  composite: CompositeScore | null;
  /** Percentile ranks on the four backtested factors, with their records and red flags. */
  factorProfile: FactorProfile | null;
  /** Where the fundamentals came from: NSE filings (reconciled) or Yahoo. */
  fundamentalsProvenance: FundamentalsProvenance;
  /** NSE's own industry classification (macro > sector > industry > basic). NSE listings only. */
  classification: { macro: string; sector: string; industry: string; basicIndustry: string } | null;
  /** Recent headlines with word-list tone scores. */
  news: SentimentData | null;
  /** Starting DCF assumptions and the value they imply; `null` without positive FCF. */
  dcf: { assumptions: DcfAssumptions; result: DCFResult } | null;
  /** Annual risk-free rate used for Sharpe/Sortino and the DCF. */
  riskFreeRate: { value: number; source: string };
  /** Promoter and public holding by quarter, newest first. NSE listings only. */
  shareholding: HoldingQuarter[];
  /** The company's latest exchange filings. NSE listings only. */
  filings: Filing[];
  /** Currency the statements are reported in, when known. */
  statementCurrency: string | null;
  /** Plain-language caveats about what could not be computed, and why. */
  notes: string[];
  /**
   * Which source produced this payload.
   *
   * Present so sample data can never be mistaken for live market data in a
   * screenshot or a bug report — `sampleData` is true when the figures are
   * fabricated. The default provider currently *is* sample data (see
   * `DEFAULT_PROVIDER`), which is why this is on the response rather than
   * left to the client to guess.
   */
  provider: {
    id: ProviderId;
    label: string;
    sampleData: boolean;
  };
}

/**
 * No `export const dynamic` here: this project runs with
 * `cacheComponents: true`, which rejects that route segment config. It isn't
 * needed anyway — under Cache Components a GET handler that performs network
 * requests (as this one does) is treated as runtime-rendered automatically,
 * so quotes are never served stale.
 */

function json<T>(body: APIResponse<T>, status: number): Response {
  return Response.json(body, { status });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ symbol: string }> },
): Promise<Response> {
  const timestamp = new Date().toISOString();

  try {
    // In Next.js 16 route params are async and must be awaited.
    const { symbol: rawSymbol } = await params;
    const symbol = decodeURIComponent(rawSymbol ?? "").trim().toUpperCase();

    if (!symbol) {
      return json(
        { success: false, error: "A ticker symbol is required.", timestamp },
        400,
      );
    }

    const provider = getProvider();
    const sample = isSampleData(provider.id);

    const [
      rawQuote,
      longHistory,
      financials,
      rawFundamentals,
      analysts,
      insiderTransactions,
      statementCurrency,
    ] = await Promise.all([
      provider.getQuote(symbol),
      // Two years: momentum needs 12 months back from a month ago. Everything
      // else still uses the last year, as before.
      provider.getPriceHistory(symbol, "2y", "1d"),
      provider.getFinancials(symbol),
      provider.getFundamentalMetrics(symbol),
      provider.getAnalystConsensus?.(symbol) ?? Promise.resolve(null),
      provider.getInsiderTransactions?.(symbol) ?? Promise.resolve([]),
      provider.getStatementCurrency?.(symbol) ?? Promise.resolve(null),
    ]);
    const priceHistory = longHistory.slice(-252);

    // Second wave: needs the company name, and must not delay a 404.
    const found = rawQuote !== null || priceHistory.length > 0;
    const indianListing = /\.(NS|BO)$/i.test(symbol);
    // Yahoo gives no beta for Indian listings: fetch the Nifty 50 to compute one.
    const needBeta = indianListing && found && !sample && (rawQuote?.beta ?? null) === null;
    const [liveRate, news, shareholding, filings, regime, usMacro, niftyBars] =
      found && !sample
        ? await Promise.all([
            getRiskFreeRate(),
            getNews(symbol, rawQuote?.name ?? ""),
            getShareholding(symbol),
            getCompanyFilings(symbol),
            getMarketRegime(indianListing ? "IN" : "US"),
            indianListing ? Promise.resolve([]) : getMacro(),
            needBeta ? getChart("^NSEI", "5y").then((c) => c.bundle?.bars ?? []).catch(() => []) : Promise.resolve([]),
          ])
        : [null, found ? sampleNews(symbol) : null, [], [], null, [], []];

    const macro = regime
      ? {
          vix: regime.vix,
          indexTrend: regime.indexTrend,
          indexName: regime.indexName,
          curveSpread: usMacro.find((series) => series.id === "T10Y2Y")?.value ?? null,
        }
      : null;

    const indian = rawQuote?.currency === "INR";
    const riskFreeRate = indian
      ? // No free, current source for the Indian G-sec yield was found.
        { value: INDIA_RISK_FREE_RATE, source: "assumed India 10-year G-sec yield" }
      : liveRate !== null
        ? { value: liveRate, source: "US 3-month Treasury (FRED)" }
        : { value: DEFAULT_RISK_FREE_RATE, source: "assumed default" };

    const notes: string[] = [];

    // Banks and insurers file no gross profit or operating income: lending is
    // their operating activity, so free cash flow, EV/EBITDA and Altman's Z
    // do not describe them.
    const latest = financials[0];
    const financialSector =
      latest !== undefined &&
      latest.revenue !== null &&
      latest.grossProfit === null &&
      latest.operatingIncome === null;

    // Statements in one currency and a price in another (Infosys: USD
    // statements, INR price) make any per-share valuation meaningless.
    const currencyMismatch =
      statementCurrency !== null &&
      rawQuote !== null &&
      statementCurrency !== rawQuote.currency;

    let fundamentals = rawFundamentals;
    if (financialSector) {
      fundamentals = { ...fundamentals, fcfYield: null, fcfPerShare: null };
      notes.push(
        "This looks like a bank or insurer: free-cash-flow metrics, the DCF and Altman Z are left out because they are not meaningful for lenders.",
      );
    }
    if (currencyMismatch) {
      notes.push(
        `Statements are reported in ${statementCurrency} but the shares trade in ${rawQuote.currency}, so FCF yield, Altman Z and the DCF are left out rather than mixing currencies.`,
      );
    }

    // Indian listings: replace profit-, equity- and cash-flow-based ratios
    // with the company's own NSE filings, reconciled against Yahoo.
    let provenance: FundamentalsProvenance = { source: "Yahoo", fields: {}, flags: [] };
    let officialMarketCap: number | null = null;
    if (indianListing) {
      const official = await getPublished<OfficialFile>("fundamentals.json");
      const rec = official?.companies[symbol.replace(/\.BO$/i, ".NS").toUpperCase()];
      if (rec) {
        // NSE's latest filed share count x price beats Yahoo's annual average.
        const officialCap = rec.values.shares && rawQuote?.price ? rec.values.shares * rawQuote.price : null;
        officialMarketCap = officialCap;
        const applied = applyOfficial(fundamentals, rec, officialCap ?? rawQuote?.marketCap ?? null);
        fundamentals = applied.fundamentals;
        provenance = applied.provenance;
        if (financialSector) fundamentals = { ...fundamentals, fcfYield: null, fcfPerShare: null };
        notes.push(describeProvenance(provenance));
        for (const f of provenance.flags) notes.push(`Sources disagree. ${f}`);
      }
    }
    const officialApplied = provenance.source === "NSE filings";

    // Altman Z needs the market value of equity. Yahoo stopped sending both
    // its market cap (1 Dec 2026) and the annual share count (3 Dec), so for
    // NSE listings use the filed share count x price with Yahoo's statement
    // figures. Banks and NBFCs are skipped: the model doesn't fit lenders.
    if (indianListing && officialMarketCap && fundamentals.altmanZScore === null && !currencyMismatch && !financialSector) {
      const company = await getYahooCompany(symbol).catch(() => null);
      if (company?.inputs) {
        const z = altmanZScore(company.inputs, { market: "IN", marketCap: officialMarketCap, marketsWithoutProvider: [] });
        if (z.status === "ok") fundamentals = { ...fundamentals, altmanZScore: z.value };
      }
    }

    // Some quote sources carry no volume. Fill it from the bars we already
    // have: last session's volume and the three-month (63-session) average.
    let quote = rawQuote && officialMarketCap ? { ...rawQuote, marketCap: officialMarketCap } : rawQuote;
    if (quote && (quote.volume === null || quote.avgVolume === null)) {
      const volumes = priceHistory
        .map((bar) => bar.volume)
        .filter((v): v is number => v !== null && v > 0);
      const recent = volumes.slice(-63);
      quote = {
        ...quote,
        volume: quote.volume ?? volumes[volumes.length - 1] ?? null,
        avgVolume:
          quote.avgVolume ??
          (recent.length > 0
            ? recent.reduce((a, b) => a + b, 0) / recent.length
            : null),
      };
    }

    // A symbol with neither a quote nor any price history does not exist as far
    // as the provider is concerned — or the provider refused every call.
    if (!quote && priceHistory.length === 0) {
      return json(
        {
          success: false,
          error: `No data found for "${symbol}". Check the ticker — Indian listings need an .NS or .BO suffix.`,
          timestamp,
        },
        404,
      );
    }

    // Indicators are pure maths over the bars we already have, so they add
    // no latency and are computed here rather than in the client.
    const technicals =
      priceHistory.length > 0
        ? computeTechnicalIndicators(priceHistory)
        : null;

    // Interpretation reuses those indicators rather than recomputing them.
    const technicalSignals =
      technicals === null
        ? []
        : interpretTechnicals(priceHistory, technicals);

    const computedBeta = needBeta && niftyBars.length ? computeBeta(longHistory, niftyBars) : null;
    if (computedBeta) notes.push(`Beta ${computedBeta.beta.toFixed(2)} is computed here against the Nifty 50 from ${computedBeta.weeks} weekly returns (about 2 years); Yahoo does not publish one for Indian listings.`);
    const beta = quote?.beta ?? computedBeta?.beta ?? null;
    const risk =
      priceHistory.length > 0
        ? computeRiskMetrics(priceHistory, {
            beta,
            riskFreeRate: riskFreeRate.value,
          })
        : null;

    // An earnings yield above ~33% (P/E under 3) almost always means trailing
    // earnings include a one-off gain (a demerger, an asset sale). Show the
    // number, but keep it out of the scores so it cannot fake "deep value".
    const pe = fundamentals.peRatio;
    const oneOffEarnings = pe !== null && pe > 0 && pe < 3;
    if (oneOffEarnings) notes.push(`Trailing P/E is ${pe!.toFixed(1)}, implausibly low: trailing earnings almost certainly include a one-off gain (for example a demerger or an asset sale). It is shown but left out of the scores.`);
    const scored = oneOffEarnings ? { ...fundamentals, peRatio: null } : fundamentals;

    const composite = computeComposite({
      fundamentals: scored,
      technicalSignals,
      risk,
      analysts,
      news,
      macro,
      ownership: shareholding,
      now: timestamp,
    });

    const [factorReference, industries] = indianListing
      ? await Promise.all([getPublished("factor-reference.json"), getPublished<{ symbols?: Record<string, string[]> }>("industries.json")])
      : [null, null];
    const lv = industries?.symbols?.[symbol.replace(/\.BO$/, ".NS")];
    const classification = lv && lv.some(Boolean)
      ? { macro: lv[0] ?? "", sector: lv[1] ?? "", industry: lv[2] ?? "", basicIndustry: lv[3] ?? "" }
      : null;
    const factorProfile = computeFactorProfile({
      symbol,
      fundamentals: currencyMismatch && !officialApplied ? { ...scored, fcfYield: null } : scored,
      closes: longHistory.map((b) => b.adjClose ?? b.close).filter((x): x is number => x !== null && x > 0),
      volatility: risk?.volatility ?? null,
      financialSector,
      industry: classification?.sector ?? null,
    }, factorReference);

    const assumptions = financialSector || currencyMismatch ? null : defaultDcfAssumptions({
      financials,
      marketCap: quote?.marketCap ?? null,
      price: quote?.price ?? null,
      beta,
      riskFreeRate: riskFreeRate.value,
    });
    let dcfResult = assumptions
      ? computeDcf(assumptions, quote?.price ?? null)
      : null;
    // Net debt larger than the value of the projected cash flows gives a zero or
    // negative "intrinsic value": the simple FCF model has broken (heavy capex,
    // or a consolidated lending arm's debt), so say so instead of showing it.
    if (dcfResult && (dcfResult.intrinsicValue ?? 0) <= 0) {
      notes.push("DCF not shown: net debt is larger than the value of the projected free cash flows. The simple model does not fit companies with heavy capex or a consolidated lending arm.");
      dcfResult = null;
    } else if (dcfResult?.upside != null && (dcfResult.upside < -0.75 || dcfResult.upside > 3)) {
      notes.push(`The DCF value is ${dcfResult.upside < 0 ? "far below" : "far above"} the share price (${Math.round(dcfResult.upside * 100)}%). Treat it with caution: five years of trailing free cash flow and consolidated net debt can misstate a company like this. Adjust the assumptions to test it.`);
    }

    return json<StockRouteData>(
      {
        success: true,
        data: {
          symbol,
          quote,
          priceHistory,
          financials,
          fundamentals,
          technicals,
          technicalSignals,
          risk,
          analysts,
          insiderTransactions,
          composite,
          factorProfile,
          fundamentalsProvenance: provenance,
          classification,
          news,
          dcf: assumptions && dcfResult ? { assumptions, result: dcfResult } : null,
          riskFreeRate,
          shareholding,
          filings,
          statementCurrency,
          notes,
          provider: {
            id: provider.id,
            label: provider.label,
            sampleData: sample,
          },
        },
        timestamp,
      },
      200,
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unexpected server error.";
    console.error("[api/stock] unhandled:", message);
    return json({ success: false, error: message, timestamp }, 500);
  }
}
