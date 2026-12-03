/**
 * Story clustering: one event, many headlines.
 *
 * A single order win gets rewritten by six outlets ("KEC bags ₹1,407 cr
 * orders", "KEC International Secures New Orders Valued at ₹1,407 Crore", ...).
 * Exact-title dedup can't see that. Here two articles are the same story when
 * they are about the same company, the same kind of event, within three days,
 * and - if both carry one - the same amount. Without an event or an amount to
 * compare, the headlines' wording must overlap instead.
 *
 * The best-scored article stays as the story; the rest become its coverage.
 * Independent outlets reporting the same thing is itself evidence, so the
 * story gets a small corroboration bump.
 */
import type { ArticleUnderstanding } from "@/nlp/understand";

export interface CoverageItem {
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
}

export interface Coverage {
  /** Articles in the story, this one included. */
  count: number;
  /** Distinct outlets. */
  sources: string[];
  firstSeen: string | null;
  others: CoverageItem[];
}

const WINDOW_MS = 72 * 3_600_000;
const STOP = new Set(("the a an of to in on for and with from by at as its is are was be has have " +
  "shares stock stocks share price ltd limited company india indian rs inr crore cr worth new " +
  "says said report reports today news update").split(" "));

function words(title: string): Set<string> {
  return new Set(title.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter += 1;
  return inter / (a.size + b.size - inter);
}

function time(a: ArticleUnderstanding): number | null {
  const t = a.publishedAt ? Date.parse(a.publishedAt) : NaN;
  return Number.isFinite(t) ? t : null;
}

function amountOf(a: ArticleUnderstanding): number | null {
  return a.amount && !a.amount.isValuation ? a.amount.usdMillion : null;
}

/** Are these two articles the same story? Exported for tests. */
export function sameStory(a: ArticleUnderstanding, b: ArticleUnderstanding): boolean {
  if (a.isRoundup || b.isRoundup || !a.primary.length || !b.primary.length) return false;
  const sa = new Set(a.primary.map((p) => p.symbol));
  if (!b.primary.some((p) => sa.has(p.symbol))) return false;

  const ta = time(a), tb = time(b);
  if (ta !== null && tb !== null && Math.abs(ta - tb) > WINDOW_MS) return false;

  const sim = jaccard(words(a.title), words(b.title));
  const xa = amountOf(a), xb = amountOf(b);
  const amountsClash = xa !== null && xb !== null && (xa / xb < 0.8 || xa / xb > 1.25);

  // A deal between two named companies is one story however each outlet
  // words it ("scraps asset sale", "cuts stake purchase", "boards weigh
  // concerns over the deal"): same pair of companies, same window, and no
  // clash in the amount.
  const sb = new Set(b.primary.map((p) => p.symbol));
  const shared = a.primary.filter((p) => sb.has(p.symbol)).length;
  // A revised or called-off deal is reported with both the old and the new
  // figure (₹28,000 cr scrapped, ₹6,000 cr stake kept), so between two named
  // companies the figures may differ.
  const reworked = (x: ArticleUnderstanding) => x.event?.type === "deal-off" || x.event?.label === "Deal revised";
  if (shared >= 2 && (reworked(a) || reworked(b))) return true;
  if (amountsClash) return false;
  if (shared >= 2) return true;

  const ea = a.event?.type ?? null, eb = b.event?.type ?? null;
  const DEAL = new Set(["m&a", "stake-change", "deal-off"]);
  if (ea && eb && ea !== eb && !(DEAL.has(ea) && DEAL.has(eb))) return false;
  if (!ea || !eb) return sim >= 0.4;

  if (xa !== null && xb !== null) return !amountsClash;
  // Same company and event type but no amount to compare: two different
  // orders in one week are common, so ask for some shared wording.
  return sim >= 0.2;
}

/**
 * Merge same-story articles. Input should already be sorted best-first; the
 * first article of each story is kept as its representative.
 */
export function clusterStories(articles: ArticleUnderstanding[]): {
  stories: ArticleUnderstanding[];
  merged: number;
} {
  const stories: ArticleUnderstanding[] = [];
  const members = new Map<ArticleUnderstanding, ArticleUnderstanding[]>();
  // symbol -> every article already placed, with the story it sits in. An
  // article joins a story if it matches ANY member, so "parent launches $251m
  // block deal" and "LG plans to sell 2% stake" meet through a third headline.
  const bySymbol = new Map<string, { m: ArticleUnderstanding; home: ArticleUnderstanding }[]>();

  // Opinion pieces ("should you buy?") join a story but never lead it.
  const ordered = [...articles.filter((a) => !a.isOpinion), ...articles.filter((a) => a.isOpinion)];
  for (const a of ordered) {
    let home: ArticleUnderstanding | undefined;
    if (!a.isRoundup) {
      outer: for (const p of a.primary) {
        for (const c of bySymbol.get(p.symbol) ?? []) {
          if (sameStory(c.m, a)) { home = c.home; break outer; }
        }
      }
    }
    if (home) members.get(home)!.push(a);
    else { home = a; stories.push(a); members.set(a, [a]); }
    for (const p of a.primary) {
      const list = bySymbol.get(p.symbol) ?? [];
      list.push({ m: a, home });
      bySymbol.set(p.symbol, list);
    }
  }

  for (const s of stories) {
    const group = members.get(s)!;
    if (group.length < 2) continue;
    const times = group.map(time).filter((t): t is number => t !== null);
    s.coverage = {
      count: group.length,
      sources: [...new Set(group.map((g) => g.source).filter(Boolean))],
      firstSeen: times.length ? new Date(Math.min(...times)).toISOString() : null,
      others: group.slice(1, 9).map((g) => ({ title: g.title, url: g.url, source: g.source, publishedAt: g.publishedAt })),
    };
    // One outlet says the deal is off, another (often later) that it was
    // revised: the revision is the more precise account of what happened.
    const revised = group.find((g) => g.event?.label === "Deal revised");
    if (s.event?.type === "deal-off" && revised) {
      s.event = revised.event;
      s.summary = revised.summary;
    }
    applyCoverage(s);
  }
  return { stories, merged: articles.length - stories.length };
}

/**
 * Corroboration bump: +3 per extra independent outlet, at most +10. Call
 * again after anything recomputes materiality (the market-cap rescore).
 */
export function applyCoverage(a: ArticleUnderstanding): void {
  const n = a.coverage?.sources.length ?? 0;
  if (n < 2 || a.materiality.drivers.some((d) => d.startsWith("Reported by"))) return;
  const bump = Math.min(10, 3 * (n - 1));
  const score = Math.min(100, a.materiality.score + bump);
  a.materiality = {
    ...a.materiality,
    score,
    band: score >= 65 ? "high" : score >= 35 ? "medium" : "low",
    drivers: [...a.materiality.drivers, `Reported by ${n} independent sources (+${bump})`],
  };
}
