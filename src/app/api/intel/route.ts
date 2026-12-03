/**
 * GET /api/intel - the news intelligence sweep.
 *
 * Reads every source, understands each article, and returns what matters
 * ranked by materiality rather than by recency. Recency ordering is why most
 * news feeds are useless for decisions: the biggest story of the day is
 * whatever happened most recently, which is not the same thing.
 *
 * The sweep is cached. It is expensive (around 85 feeds) and the underlying
 * news does not change minute to minute, so repeated page loads must not
 * repeatedly hammer publishers.
 */

import { after, connection } from "next/server";
import { cacheLife } from "next/cache";
import type { APIResponse } from "@/types/stock";
import { getProvider, isSampleData } from "@/services";
import { getMarketCapsUsdMillions, getPriceHistory } from "@/services/yahooFinance";
import { attachPriceChecks } from "@/nlp/priced";
import { ALIASES_FOR_NLP } from "@/analysis/themes";
import { gatherInputs } from "@/nlp/inputs";
import { sweep, rollupByCompany, rollupBySector, type SweepStats } from "@/nlp/pipeline";
import { CORE_FEEDS, SECTOR_FEEDS, feedStats } from "@/nlp/sources";
import type { ArticleUnderstanding } from "@/nlp/understand";

// A full sweep needs more than the default serverless budget.
export const maxDuration = 60;

export interface IntelRouteData {
  articles: ArticleUnderstanding[];
  companies: ReturnType<typeof rollupByCompany>;
  sectors: ReturnType<typeof rollupBySector>;
  stats: SweepStats;
  feeds: ReturnType<typeof feedStats>;
  generatedAt: string;
  sampleData: boolean;
}

const TTL_MS = 10 * 60 * 1000;
let cached: { at: number; depth: string; value: Promise<IntelRouteData> } | null = null;
/** The last sweep that returned headlines: served while a refresh runs. */
let lastGood: { at: number; depth: string; data: IntelRouteData } | null = null;
let refreshing = false;
const STALE_MS = 60 * 60 * 1000;
/** Let Vercel's CDN answer repeat requests, so a cold instance rarely pays for a sweep. */
// The CDN answers every visitor at once (even after a quiet night) and refreshes behind them;
// the Intel header shows the sweep's age, so an older sweep is never passed off as live.
// (The remote "use cache" layer misses silently on Vercel: measured 3 Dec, x-intel-source.)
const CDN_CACHE = { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400" };
function headersFor(source: string, cdn: boolean): Record<string, string> {
  const h: Record<string, string> = { "x-intel-source": `${source}; sweeps-here=${sweepsHere}${lastCacheError ? `; cache-error=${lastCacheError.replace(/[^\x20-\x7e]/g, "?")}` : ""}` };
  return cdn ? { ...h, ...CDN_CACHE } : h;
}

/** Diagnostics for the x-intel-source header: did this instance sweep, and did the shared cache fail? */
let sweepsHere = 0;
let lastCacheError = "";

async function run(depth: "core" | "full"): Promise<IntelRouteData> {
  sweepsHere += 1;
  const feeds = depth === "core" ? CORE_FEEDS : [...CORE_FEEDS, ...SECTOR_FEEDS];

  const { universe, extra } = await gatherInputs();

  const result = await sweep({
    feeds,
    universe,
    aliases: ALIASES_FOR_NLP,
    extra,
    fetchMarketCaps: (symbols) => getMarketCapsUsdMillions(symbols),
    rescoreTop: 40,
  });

  // Has the market already reacted? Only for the stories people will read;
  // a failure here must never cost the sweep.
  const articles = result.articles.slice(0, 300);
  const priced = await attachPriceChecks(articles, (s) => getPriceHistory(s, "3mo"), { top: 80, maxSymbols: 50 })
    .catch(() => 0);

  return {
    articles,
    companies: rollupByCompany(result.articles),
    sectors: rollupBySector(result.articles),
    stats: { ...result.stats, pricedChecked: priced },
    feeds: feedStats(),
    generatedAt: result.generatedAt,
    sampleData: false,
  };
}

/**
 * The sweep, kept in the platform's shared cache so a cold serverless instance
 * does not pay ~10-17 s for it. Refreshed in the background after 10 min;
 * a caller only waits for a new sweep after 24 h with no requests (a quiet night still answers at once, with the last sweep, while a fresh one runs).
 * An empty sweep throws, so a failed download is never cached.
 */
async function sharedSweep(depth: "core" | "full"): Promise<IntelRouteData> {
  "use cache: remote";
  cacheLife({ stale: 300, revalidate: 600, expire: 86400 });
  const data = await run(depth);
  if (data.stats.uniqueHeadlines === 0) throw new EmptySweep(data);
  return data;
}

class EmptySweep extends Error {
  constructor(readonly data: IntelRouteData) { super("Empty sweep (feeds unreachable)."); }
}

/** Shared cache first; an empty sweep is returned as-is (not cached), and a cache failure falls back to a direct sweep. */
function sweepVia(depth: "core" | "full"): Promise<IntelRouteData> {
  return sharedSweep(depth).catch((e) => {
    if (e instanceof EmptySweep) return e.data;
    lastCacheError = (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 160);
    return run(depth);
  });
}

export async function GET(request: Request): Promise<Response> {
  await connection();
  const timestamp = new Date().toISOString();
  const url = new URL(request.url);
  const depth = url.searchParams.get("depth") === "core" ? "core" : "full";
  const fresh = url.searchParams.get("fresh") === "1";

  try {
    if (isSampleData(getProvider().id)) {
      const body: APIResponse<IntelRouteData> = {
        success: true,
        data: {
          articles: [], companies: [], sectors: [],
          stats: { feedsTried: 0, feedsOk: 0, feedsFailed: 0, rawHeadlines: 0,
                   uniqueHeadlines: 0, understood: 0, withEvent: 0, withCompany: 0,
                   highMateriality: 0, staleDropped: 0, rescoredWithMarketCap: 0, elapsedMs: 0, failures: [] },
          feeds: feedStats(), generatedAt: timestamp, sampleData: true,
        },
        timestamp,
      };
      return Response.json(body);
    }

    const expired = !cached || cached.depth !== depth || Date.now() - cached.at > TTL_MS;
    // Expired but a recent good sweep exists: answer with it now, refresh after
    // the response is sent (a sweep of ~85 feeds takes ~8 s).
    if (!fresh && expired && lastGood && lastGood.depth === depth && Date.now() - lastGood.at < STALE_MS) {
      if (!refreshing) {
        refreshing = true;
        const next = { at: Date.now(), depth, value: sweepVia(depth) };
        cached = next;
        after(async () => {
          try {
            const d = await next.value;
            if (d.stats.uniqueHeadlines > 0) lastGood = { at: Date.now(), depth, data: d };
            else if (cached === next) cached = null;
          } catch {
            if (cached === next) cached = null;
          } finally {
            refreshing = false;
          }
        });
      }
      return Response.json({ success: true, data: lastGood.data, timestamp } satisfies APIResponse<IntelRouteData>,
        { headers: headersFor("memory-stale", true) });
    }

    const source = fresh ? "fresh" : expired ? "shared-or-sweep" : "memory";
    if (fresh || expired) {
      // Normal calls go through the shared cache; ?fresh=1 forces a new sweep.
      const value = fresh ? run(depth) : sweepVia(depth);
      cached = { at: Date.now(), depth, value };
    }

    const data = await cached!.value;
    // An empty sweep is a failed download, not a quiet news day: retry next call.
    if (data.stats.uniqueHeadlines === 0) cached = null;
    else lastGood = { at: Date.now(), depth, data };

    return Response.json({ success: true, data, timestamp } satisfies APIResponse<IntelRouteData>,
      { headers: headersFor(source, !(fresh || data.stats.uniqueHeadlines === 0)) });
  } catch (error) {
    cached = null;
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    console.error("[api/intel] unhandled:", message);
    return Response.json({ success: false, error: message, timestamp }, { status: 500 });
  }
}
