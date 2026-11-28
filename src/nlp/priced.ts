/**
 * "Has the market already reacted?" - for each story's subject company, how
 * far the stock has moved against its market since the last close before the
 * story, measured in its own typical daily moves.
 *
 * Why this exists: the six-month backtest (scripts/eval/event_study.py, 2,680
 * events, NSE prices) found that on the news day order wins beat the market by
 * about 1.35%, and over the next five sessions gave back about 0.7% against
 * peers on the same dates. The move happens fast and slightly overshoots. A
 * reader who sees a big positive story on a stock that has already jumped is
 * looking at the end of the move, not the start - this check says which.
 */
import type { PriceData } from "@/types/stock";
import type { Direction } from "@/nlp/events";

export type MoveVerdict = "not-yet" | "partly" | "already" | "against" | "no-trading-yet";

export interface PriceCheck {
  symbol: string;
  /** Date of the close the move is measured from (last close before the story). */
  baseDate: string;
  /** Trading sessions since that close. */
  sessions: number;
  movePct: number;
  marketPct: number;
  /** Stock minus market. */
  abnormalPct: number;
  /** A normal move for this stock over that many sessions, in %. */
  typicalPct: number;
  verdict: MoveVerdict;
  /** One sentence for a human. */
  note: string;
}

const IST_OFFSET_MS = 330 * 60_000;

function istDateAndMinutes(t: number): { date: string; minutes: number } {
  const d = new Date(t + IST_OFFSET_MS);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

function closes(bars: PriceData[]): { date: string; c: number }[] {
  const out: { date: string; c: number }[] = [];
  for (const b of bars) {
    const c = b.adjClose ?? b.close;
    if (c && c > 0) {
      if (out.length && out[out.length - 1].date === b.date) out[out.length - 1].c = c;
      else out.push({ date: b.date, c });
    }
  }
  return out;
}

const pct = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(1)}%`;

/**
 * @param bars       daily bars for the stock, oldest first, last bar may be today's live bar
 * @param benchmark  daily bars for its market index (Nifty 50 / S&P 500)
 * @param publishedAt ISO time of the story
 * @param direction  what the story implies for the stock
 * @param indian     NSE session times apply (close 15:30 IST)
 */
export function assessMove(
  symbol: string,
  bars: PriceData[],
  benchmark: PriceData[],
  publishedAt: string | null,
  direction: Direction,
  indian = true,
): PriceCheck | null {
  const t = publishedAt ? Date.parse(publishedAt) : NaN;
  if (!Number.isFinite(t)) return null;
  const s = closes(bars);
  const m = closes(benchmark);
  if (s.length < 25 || m.length < 25) return null;

  // Last close we are sure came before the story. A story after the 15:30
  // close counts from that day's close; otherwise from the previous one.
  const { date, minutes } = indian
    ? istDateAndMinutes(t)
    : { date: new Date(t - 5 * 3_600_000).toISOString().slice(0, 10), minutes: 0 };
  const afterClose = indian ? minutes >= 15 * 60 + 30 : false;
  let base = -1;
  for (let i = s.length - 1; i >= 0; i--) {
    if (afterClose ? s[i].date <= date : s[i].date < date) { base = i; break; }
  }
  if (base < 20) return null;
  const sessions = s.length - 1 - base;

  const mBase = m.findIndex((x) => x.date === s[base].date);
  if (mBase < 0) return null;

  // Typical daily move: standard deviation of the 40 returns before the base.
  const rets: number[] = [];
  for (let i = Math.max(1, base - 40); i <= base; i++) rets.push(s[i].c / s[i - 1].c - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));

  const movePct = 100 * (s[s.length - 1].c / s[base].c - 1);
  const marketPct = 100 * (m[m.length - 1].c / m[mBase].c - 1);
  const abnormalPct = movePct - marketPct;
  const typicalPct = 100 * sd * Math.sqrt(Math.max(1, sessions));

  const common = { symbol, baseDate: s[base].date, sessions, movePct, marketPct, abnormalPct, typicalPct };
  if (sessions === 0) {
    return { ...common, verdict: "no-trading-yet",
      note: "No trading since the story - the market hasn't had its say yet." };
  }

  const z = typicalPct > 0 ? abnormalPct / typicalPct : 0;
  const sign = direction === "positive" ? 1 : direction === "negative" ? -1 : 0;
  const since = `since the last close before the story (${sessions} session${sessions === 1 ? "" : "s"})`;
  const vs = `${pct(abnormalPct)} vs the market ${since}`;

  if (Math.abs(z) < 1) {
    return { ...common, verdict: "not-yet", note: `Within a normal range: ${vs}. Little sign the news is priced in yet.` };
  }
  if (sign === 0) {
    return { ...common, verdict: Math.abs(z) >= 2 ? "already" : "partly",
      note: `Already moved ${vs}, about ${Math.abs(z).toFixed(1)}× a normal move.` };
  }
  const signed = z * sign;
  if (signed >= 2 && Math.abs(abnormalPct) >= 2) {
    return { ...common, verdict: "already",
      note: `Already ${abnormalPct > 0 ? "up" : "down"} ${vs} - about ${signed.toFixed(1)}× a normal move. ` +
        "In our backtest, stocks that reacted on the day tended to give a little back over the next week, not keep going." };
  }
  if (signed >= 1) {
    return { ...common, verdict: "partly", note: `Partly priced in: ${vs}.` };
  }
  if (signed <= -1.5) {
    return { ...common, verdict: "against",
      note: `Moved the opposite way to the news: ${vs}. The market may be reading it differently, or something else is driving the stock.` };
  }
  return { ...common, verdict: "not-yet", note: `Little reaction so far: ${vs}.` };
}

/** Index to measure a stock against. */
export function benchmarkFor(symbol: string): string {
  return /\.(NS|BO)$/.test(symbol) ? "^NSEI" : "^GSPC";
}

interface Checkable {
  publishedAt: string | null;
  isRoundup: boolean;
  implications: { symbol: string; direction: Direction; relation: "subject" | "sector-peer" }[];
  priced?: PriceCheck[];
}

/**
 * Adds `priced` to the top stories' subject companies. Fetches at most
 * `maxSymbols` price histories, in small parallel batches; any failure just
 * leaves that story without a check.
 */
export async function attachPriceChecks<T extends Checkable>(
  articles: T[],
  fetchHistory: (symbol: string) => Promise<PriceData[]>,
  opts: { top?: number; maxSymbols?: number; batch?: number } = {},
): Promise<number> {
  const top = articles.slice(0, opts.top ?? 80).filter((a) => !a.isRoundup);
  const wanted: string[] = [];
  for (const a of top)
    for (const i of a.implications)
      if (i.relation === "subject" && !wanted.includes(i.symbol)) wanted.push(i.symbol);
  const symbols = wanted.slice(0, opts.maxSymbols ?? 50);
  const all = [...symbols, ...new Set(symbols.map(benchmarkFor))];

  const hist = new Map<string, PriceData[]>();
  const size = opts.batch ?? 10;
  for (let i = 0; i < all.length; i += size) {
    await Promise.all(all.slice(i, i + size).map(async (s) => {
      hist.set(s, await fetchHistory(s).catch(() => []));
    }));
  }

  let n = 0;
  for (const a of top) {
    const checks: PriceCheck[] = [];
    for (const i of a.implications) {
      if (i.relation !== "subject" || !hist.get(i.symbol)?.length) continue;
      const c = assessMove(i.symbol, hist.get(i.symbol)!, hist.get(benchmarkFor(i.symbol)) ?? [],
        a.publishedAt, i.direction, /\.(NS|BO)$/.test(i.symbol));
      if (c) checks.push(c);
    }
    if (checks.length) { a.priced = checks; n++; }
  }
  return n;
}
