/**
 * Factor portfolio bot: holds the published top-20 NSE picks (value within
 * sector + momentum) and rebalances when each new month's picks come out.
 *
 * The picks are produced once a month by .github/workflows/monthly-factors.yml
 * with the rules fixed in docs/score-redesign-plan.md, and published with a
 * timestamp. This engine only ever trades at the first close AFTER that
 * timestamp, so the record is a genuine forward test: nothing it does could
 * have used information from after the decision.
 *
 * Rebalance rule: sell names that dropped out, buy new names with an equal
 * share of current equity (capped by cash). Names that stay are left alone,
 * so trading - and cost - happens only on turnover. Each fill pays costBps.
 * Benchmark: Nifty 500, scaled to the same starting capital at the first trade.
 */
import type { PriceData } from "@/types/stock";
import type { BotConfig, BotResult, EquityPoint, OpenPosition, PaperTrade } from "@/algo/engine";

export interface ScheduleEntry {
  asOf: string;
  published: string;
  eligible: number;
  picks: { s: string; score: number; value: number; momentum: number; ind: string | null }[];
}

export interface ReplayEntry { asOf: string; picks: string[]; ret: number; bench: number; turnover: number }

export interface Schedule {
  strategy: string;
  rules: Record<string, unknown>;
  forwardStart: string;
  generatedAt: string;
  replay: ReplayEntry[];
  forward: ScheduleEntry[];
  /** Newest month-end's ranking, traded or not. A preview. */
  latestRanking?: { asOf: string; eligible: number; picks: ScheduleEntry["picks"] };
  /** Published months replaced before their first trade, with the reason. */
  revisions?: { asOf: string; replacedAt: string; reason: string; previous: ScheduleEntry }[];
}

export interface PortfolioInfo {
  forwardStart: string;
  /** Months published since the forward test began. */
  forwardMonths: number;
  latest: ScheduleEntry | null;
  /** The newest ranking (may not be traded yet), for a preview. */
  previewPicks: ScheduleEntry["picks"];
  previewAsOf: string | null;
  replay: { months: number; total: number; bench: number; designTotal: number; designBench: number;
            testTotal: number; testBench: number; from: string; to: string } | null;
  nextRebalance: string | null;
  /** Corrections to published months (kept on record, shown to users). */
  revisions: { asOf: string; replacedAt: string; reason: string; previousPicks: string[]; previousEligible: number }[];
}

const SPLIT = "2024-12-31";

function compound(xs: number[]): number {
  return xs.reduce((v, x) => v * (1 + x), 1) - 1;
}

export function summariseReplay(replay: ReplayEntry[]): PortfolioInfo["replay"] {
  if (!replay.length) return null;
  const d = replay.filter((m) => m.asOf <= SPLIT), t = replay.filter((m) => m.asOf > SPLIT);
  return {
    months: replay.length, from: replay[0].asOf, to: replay[replay.length - 1].asOf,
    total: compound(replay.map((m) => m.ret)), bench: compound(replay.map((m) => m.bench)),
    designTotal: compound(d.map((m) => m.ret)), designBench: compound(d.map((m) => m.bench)),
    testTotal: compound(t.map((m) => m.ret)), testBench: compound(t.map((m) => m.bench)),
  };
}

function clean(bars: PriceData[]): { dates: string[]; closes: number[]; by: Map<string, number> } {
  const dates: string[] = [], closes: number[] = [], by = new Map<string, number>();
  for (const b of bars) {
    const c = b.adjClose ?? b.close;
    if (c && c > 0 && b.date && !by.has(b.date)) { dates.push(b.date); closes.push(c); by.set(b.date, c); }
  }
  return { dates, closes, by };
}

function closeAsOf(s: ReturnType<typeof clean>, date: string): number | null {
  let lo = 0, hi = s.dates.length - 1, best: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s.dates[mid] <= date) { best = s.closes[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

/**
 * First NSE session whose close (15:30 IST) comes after the publish time.
 * Published before 15:30 IST trades that day's close; after it, the next
 * session's. (The old rule always skipped to the next day, so a list published
 * at 00:42 IST on 2 Dec waited for 3 Dec.)
 */
function firstCloseAfter(iso: string, calendar: string[]): string | null {
  const ist = new Date(Date.parse(iso) + 330 * 60_000).toISOString();
  const day = ist.slice(0, 10);
  const beforeClose = ist.slice(11, 16) < "15:30";
  return calendar.find((d) => (beforeClose ? d >= day : d > day)) ?? null;
}

export function runPortfolioBot(
  config: BotConfig,
  schedule: Schedule,
  barsBySymbol: Record<string, PriceData[]>,
  benchmarkBars: PriceData[],
): BotResult & { portfolio: PortfolioInfo } {
  const cost = (config.costBps ?? 20) / 10_000;
  const bench = clean(benchmarkBars);
  const series = new Map(Object.entries(barsBySymbol).map(([s, b]) => [s, clean(b)]));

  // Calendar: benchmark trading days.
  const calendar = bench.dates;
  const entryDate = (published: string) => firstCloseAfter(published, calendar);

  const months = schedule.forward
    .map((m) => ({ ...m, entry: entryDate(m.published) }))
    .filter((m) => m.entry !== null && m.entry! >= config.startDate);

  const last = schedule.forward[schedule.forward.length - 1] ?? null;
  const lastReplay = schedule.replay[schedule.replay.length - 1] ?? null;
  const portfolio: PortfolioInfo = {
    forwardStart: schedule.forwardStart,
    forwardMonths: schedule.forward.length,
    latest: last,
    previewPicks: schedule.latestRanking?.picks
      ?? (lastReplay?.picks ?? []).map((s) => ({ s, score: 0, value: 0, momentum: 0, ind: null })),
    previewAsOf: schedule.latestRanking?.asOf ?? lastReplay?.asOf ?? null,
    replay: summariseReplay(schedule.replay),
    nextRebalance: null,
    revisions: (schedule.revisions ?? []).map((r) => ({
      asOf: r.asOf, replacedAt: r.replacedAt, reason: r.reason,
      previousPicks: (r.previous?.picks ?? []).map((p) => p.s), previousEligible: r.previous?.eligible ?? 0,
    })),
  };

  const empty: BotResult & { portfolio: PortfolioInfo } = {
    config, from: config.startDate, to: config.startDate, cash: config.startingCapital, equity: config.startingCapital,
    totalReturn: 0, dayChange: 0, positions: [], trades: [], equityCurve: [],
    stats: { totalReturn: 0, cagr: 0, maxDrawdown: 0, sharpe: null, exposure: 0, tradeCount: 0, winRate: null },
    benchmarkReturn: 0, skipped: [], currency: "INR", portfolio,
  };
  if (!months.length) return empty;

  let cash = config.startingCapital;
  const holdings = new Map<string, { shares: number; avgEntry: number; since: string }>();
  const trades: PaperTrade[] = [];
  const curve: EquityPoint[] = [];
  const skipped = new Set<string>();
  let investedDays = 0;
  let mi = 0;
  const start = months[0].entry!;
  const benchStart = closeAsOf(bench, start);

  const mark = (date: string) => {
    let held = 0;
    for (const [s, p] of holdings) {
      const px = closeAsOf(series.get(s)!, date);
      if (px !== null) held += p.shares * px;
    }
    return held;
  };

  for (const date of calendar.filter((d) => d >= start)) {
    while (mi < months.length && months[mi].entry === date) {
      const target = months[mi].picks.map((p) => p.s);
      mi++;
      // Sell drop-outs.
      for (const [s, p] of [...holdings]) {
        if (target.includes(s)) continue;
        const px = closeAsOf(series.get(s)!, date);
        if (px === null) continue;
        const value = p.shares * px, fees = value * cost;
        cash += value - fees;
        trades.push({ date, symbol: s, side: "SELL", shares: p.shares, price: px, value, fees, realised: value - fees - p.shares * p.avgEntry });
        holdings.delete(s);
      }
      // Buy newcomers with an equal share of equity.
      const equity = cash + mark(date);
      const slot = equity / target.length;
      for (const s of target) {
        if (holdings.has(s)) continue;
        const ser = series.get(s);
        const px = ser ? ser.by.get(date) ?? null : null;
        if (px === null) { skipped.add(s); continue; }
        const shares = Math.floor(Math.min(slot, cash / (1 + cost)) / px);
        if (shares <= 0) continue;
        const value = shares * px, fees = value * cost;
        cash -= value + fees;
        holdings.set(s, { shares, avgEntry: px, since: date });
        trades.push({ date, symbol: s, side: "BUY", shares, price: px, value, fees, realised: null });
      }
    }
    const held = mark(date);
    if (held > 0) investedDays++;
    const b = closeAsOf(bench, date);
    curve.push({ date, equity: cash + held, invested: cash + held > 0 ? held / (cash + held) : 0,
      benchmark: benchStart && b ? config.startingCapital * (b / benchStart) : config.startingCapital });
  }
  if (!curve.length) return empty;

  const lastDate = curve[curve.length - 1].date;
  const positions: OpenPosition[] = [...holdings].map(([s, p]) => {
    const lastClose = closeAsOf(series.get(s)!, lastDate) ?? p.avgEntry;
    const value = p.shares * lastClose, basis = p.shares * p.avgEntry;
    return { symbol: s, shares: p.shares, avgEntry: p.avgEntry, lastClose, value,
      unrealisedPnl: value - basis, unrealisedPct: basis > 0 ? value / basis - 1 : 0, since: p.since };
  });

  const eq = curve.map((p) => p.equity);
  const rets = eq.slice(1).map((v, i) => v / eq[i] - 1);
  const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const sd = rets.length > 1 ? Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)) : 0;
  let peak = -Infinity, mdd = 0;
  for (const v of eq) { peak = Math.max(peak, v); mdd = Math.max(mdd, 1 - v / peak); }
  const total = eq[eq.length - 1] / config.startingCapital - 1;
  const sells = trades.filter((t) => t.side === "SELL");
  const years = rets.length / 252;

  return {
    config: { ...config, symbols: [...new Set(months.flatMap((m) => m.picks.map((p) => p.s)))] },
    from: curve[0].date, to: lastDate, cash, equity: eq[eq.length - 1], totalReturn: total,
    dayChange: eq.length > 1 ? eq[eq.length - 1] / eq[eq.length - 2] - 1 : 0,
    positions: positions.sort((a, b) => b.value - a.value),
    trades: trades.sort((a, b) => b.date.localeCompare(a.date)),
    equityCurve: curve,
    stats: { totalReturn: total, cagr: years > 0 ? (1 + total) ** (1 / years) - 1 : 0, maxDrawdown: mdd,
      sharpe: sd > 0 ? (mean / sd) * Math.sqrt(252) : null, exposure: investedDays / curve.length,
      tradeCount: sells.length, winRate: sells.length ? sells.filter((t) => (t.realised ?? 0) > 0).length / sells.length : null },
    benchmarkReturn: curve[curve.length - 1].benchmark / config.startingCapital - 1,
    skipped: [...skipped], currency: "INR", portfolio,
  };
}
