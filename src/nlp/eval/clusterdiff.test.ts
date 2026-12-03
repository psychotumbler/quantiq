/**
 * Story-clustering check on a timed archive (a dev tool, like harness.test.ts):
 *   CLUSTER_IN=archive.json EVAL_UNIVERSE=universe.json CLUSTER_OUT=out.json npx vitest run src/nlp/eval/clusterdiff
 * Writes every multi-article story (lead title + member titles). Skipped unless CLUSTER_IN is set.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { ALIASES_FOR_NLP, type NamedCompany } from "@/analysis/themes";
import { buildIndex } from "@/nlp/entities";
import { buildPeerMap } from "@/nlp/pipeline";
import { understand } from "@/nlp/understand";
import { clusterStories } from "@/nlp/cluster";

const IN = process.env.CLUSTER_IN;

describe.skipIf(!IN)("cluster diff", () => {
  it("clusters the archive", () => {
    const rows: { title: string; body?: string; source: string; url: string; publishedAt?: string | null; sector?: string; trust?: number }[] =
      JSON.parse(readFileSync(IN!, "utf8"));
    const uni: [string, string, string, string, number][] = JSON.parse(readFileSync(process.env.EVAL_UNIVERSE!, "utf8"));
    const universe: NamedCompany[] = uni.map(([symbol, name, industry, market, core]) => ({ symbol, name, industry, market: market as "IN" | "US", core: !!core }));
    const ctx = { index: buildIndex(universe, ALIASES_FOR_NLP), peers: buildPeerMap(universe) };
    const arts = rows.map((r, i) => understand({ id: String(i), title: r.title, body: r.body ?? "", source: r.source, url: r.url,
      publishedAt: r.publishedAt ?? null, sector: r.sector, trust: r.trust }, ctx));
    arts.sort((a, b) => b.materiality.score - a.materiality.score);
    const { stories } = clusterStories(arts);
    const out = stories.filter((s) => s.coverage).map((s) => ({
      lead: s.title, noCompany: !s.primary.length, members: [s.title, ...(s.coverage?.others ?? []).map((o) => o.title)], count: s.coverage!.count }));
    writeFileSync(process.env.CLUSTER_OUT!, JSON.stringify({ stories: stories.length, articles: arts.length, multi: out }, null, 1));
    expect(stories.length).toBeGreaterThan(0);
  });
});
