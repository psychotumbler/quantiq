/**
 * Runs the engine over backfilled historical headlines, scoring each one as of
 * its own publish time (no recency penalty for being old), and writes one row
 * per company-event for the event study in scripts/eval/event_study.py.
 *
 *   BT_IN=dir/with/*.jsonl.gz BT_OUT=out.json npx vitest run src/nlp/eval/backtest
 *
 * Skipped unless BT_IN is set.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { ALIASES_FOR_NLP, type NamedCompany } from "@/analysis/themes";
import { buildIndex } from "@/nlp/entities";
import { buildPeerMap, dedupKey } from "@/nlp/pipeline";
import { understand } from "@/nlp/understand";

const IN = process.env.BT_IN;

describe.skipIf(!IN)("backtest harness", () => {
  it("scores historical headlines", () => {
    const rows: [string, string, string, string, number][] =
      JSON.parse(readFileSync(join(__dirname, "fixtures", "universe.json"), "utf8"));
    const universe: NamedCompany[] = rows.map(([symbol, name, industry, market, core]) => ({
      symbol, name, industry, market: market as "IN" | "US", core: !!core,
    }));
    const index = buildIndex(universe, ALIASES_FOR_NLP);
    const peers = buildPeerMap(universe);

    const seen = new Set<string>();
    const out: unknown[] = [];
    let total = 0;
    for (const f of readdirSync(IN!).filter((x) => x.endsWith(".jsonl.gz")).sort()) {
      for (const line of gunzipSync(readFileSync(join(IN!, f))).toString("utf8").split("\n")) {
        if (!line.trim()) continue;
        const r = JSON.parse(line);
        total++;
        const key = dedupKey(r.title);
        if (seen.has(key)) continue;
        seen.add(key);
        const t = Date.parse(r.publishedAt);
        if (!Number.isFinite(t)) continue;
        const u = understand({ id: key, title: r.title, body: "", source: r.source, url: r.url,
          publishedAt: new Date(t).toISOString(), sector: r.sector, trust: 0.55 },
          { index, peers, asOf: t });
        if (u.isRoundup || !u.event || !u.primary.length) continue;
        for (const p of u.primary) {
          out.push({
            symbol: p.symbol, t: new Date(t).toISOString(), title: r.title, source: r.source,
            event: u.event.type, polarity: u.event.polarity, materiality: u.materiality.score,
            amountUsdM: u.amount && !u.amount.isValuation ? u.amount.usdMillion : null,
            nPrimary: u.primary.length,
          });
        }
      }
    }
    writeFileSync(process.env.BT_OUT!, JSON.stringify({ total, unique: seen.size, rows: out }));
    console.log(`backtest: ${total} headlines, ${seen.size} unique, ${out.length} company-events`);
    expect(out.length).toBeGreaterThan(0);
  });
});
