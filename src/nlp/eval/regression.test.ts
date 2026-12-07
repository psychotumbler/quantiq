/**
 * Accuracy floor for the NLP engine, against hand-labelled gold sets.
 *
 * fixtures/dev.json       200 articles (seed 20261126), the set the rules were tuned on
 * fixtures/heldout1.json  194 articles (seed 20261127), labelled blind before scoring;
 *                         first measured untouched, then also used for tuning
 * fixtures/heldout2.json  196 articles (seed 20261130), labelled blind; measured
 *                         untouched on 30 Nov 2026 (events 76.5%). On 3 Dec its
 *                         event misses were used to tune the engine, so it is
 *                         now a tuning set like heldout1; heldout3 (written
 *                         after) is the next untouched measurement
 *
 * fixtures/heldout3.json  197 articles (seed 20261203), labelled blind and committed
 *                         before scoring; measured untouched on 3 Dec 2026, after
 *                         the event-phrasing work tuned on heldout2
 *
 * Gold labels were written from the headline/body only, without looking at
 * engine output. If a change drops any
 * metric below its floor, this test fails: fix the regression or explain why
 * the floor should move.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALIASES_FOR_NLP, type NamedCompany } from "@/analysis/themes";
import { buildIndex } from "@/nlp/entities";
import { buildPeerMap } from "@/nlp/pipeline";
import { understand } from "@/nlp/understand";

type Amount = null | "*" | { unit: "cr" | "usd_m"; value: number | [number, number] };
interface Gold { subjects: string[]; event: string | string[] | null; amount: Amount; roundup: boolean }
interface Fixture {
  articles: { sid: string; title: string; body: string | null; source: string; publishedAt: string | null; sector: string | null; trust: number | null }[];
  gold: Record<string, Gold>;
  sym: Record<string, string[] | null>;
}

const DIR = join(__dirname, "fixtures");
const rows: [string, string, string, string, number][] = JSON.parse(readFileSync(join(DIR, "universe.json"), "utf8"));
const universe: NamedCompany[] = rows.map(([symbol, name, industry, market, core]) => ({
  symbol, name, industry, market: market as "IN" | "US", core: !!core,
}));
const ctx = { index: buildIndex(universe, ALIASES_FOR_NLP), peers: buildPeerMap(universe) };

function usdRange(a: Exclude<Amount, null | "*">): [number, number] {
  let [lo, hi] = Array.isArray(a.value) ? a.value : [a.value, a.value];
  if (a.unit === "cr") { lo = (lo * 10) / 88; hi = (hi * 10) / 88; }
  const tol = lo === hi ? 0.1 : 0.05;
  return [lo * (1 - tol), hi * (1 + tol)];
}

function score(f: Fixture) {
  let tp = 0, fp = 0, req = 0, found = 0, evOk = 0, amtOk = 0, amtN = 0, ruTp = 0, ruFp = 0, ruFn = 0;
  for (const a of f.articles) {
    const g = f.gold[a.sid];
    if (!g) continue;
    const u = understand({ id: a.sid, title: a.title, body: a.body ?? "", source: a.source, url: "",
      publishedAt: a.publishedAt, sector: a.sector ?? undefined, trust: a.trust ?? undefined }, ctx);

    const ok = new Set<string>(), required = new Set<string>();
    for (const n of g.subjects) {
      const syms = f.sym[n.replace(/^\?/, "")];
      if (!syms) continue;
      syms.forEach((s) => ok.add(s));
      if (!n.startsWith("?")) required.add(syms[0]);
    }
    const primary = new Set(u.primary.map((p) => p.symbol));
    for (const p of primary) (ok.has(p) ? tp++ : fp++);
    req += required.size;
    for (const r of required) if (primary.has(r)) found++;

    const got = u.event?.type ?? null;
    if (g.event === "*" || (Array.isArray(g.event) ? g.event.includes(got as string) : g.event === got)) evOk++;

    if (g.amount !== "*") {
      amtN++;
      const v = u.amount && !u.amount.isValuation ? u.amount.usdMillion : null;
      if (g.amount === null) { if (v === null) amtOk++; }
      else if (v !== null) { const [lo, hi] = usdRange(g.amount); if (v >= lo && v <= hi) amtOk++; }
    }

    if (u.isRoundup && g.roundup) ruTp++;
    else if (u.isRoundup) ruFp++;
    else if (g.roundup) ruFn++;
  }
  return {
    subjectPrecision: tp / (tp + fp), subjectRecall: found / req,
    eventAccuracy: evOk / f.articles.length, amountAccuracy: amtOk / amtN,
    roundupRecall: ruTp / Math.max(1, ruTp + ruFn), roundupPrecision: ruTp / Math.max(1, ruTp + ruFp),
  };
}

const FLOORS: Record<string, Record<string, number>> = {
  // raised 4 Dec 2026 (T30) to just under the measured 100 / 97.6 / 97.0 / 99.0 / 100 / 100
  dev: { subjectPrecision: 0.98, subjectRecall: 0.96, eventAccuracy: 0.95, amountAccuracy: 0.98, roundupRecall: 0.95, roundupPrecision: 0.95 },
  // raised 4 Dec 2026 (T30) to just under the measured 100 / 95.8 / 97.9 / 99.4 / 100 / 100
  heldout1: { subjectPrecision: 0.98, subjectRecall: 0.94, eventAccuracy: 0.96, amountAccuracy: 0.98, roundupRecall: 0.95, roundupPrecision: 0.95 },
  // measured untouched by this scorer: 89.7 / 92.0 / 76.5 / 93.1 / 90.0 / 81.8 (%)
  // events 95.4% after tuning on its misses (3 Dec), so no longer untouched
  // measured untouched 3 Dec 2026: 92.1 / 87.7 / 81.7 / 97.2 / 84.6 / 91.7 (%)
  // tuned on its misses 3 Dec (T2b): 98.7 / 96.9 / 93.9 - heldout4 is next untouched
  // 4 Dec (T30, after T26-T29): 98.7 / 96.9 / 95.4 / 97.9 / 84.6 / 91.7
  heldout3: { subjectPrecision: 0.97, subjectRecall: 0.95, eventAccuracy: 0.94, amountAccuracy: 0.97, roundupRecall: 0.8, roundupPrecision: 0.9 },
  // 4 Dec (T31): subjects 90.7 / 93.3 -> 97.6 / 96.0 after registrar, broker, Taiwan, Royal Enfield, TMPV fixes
  // heldout4: drawn 5 Dec (seed 20261205), labels committed blind in 799e2e6, measured untouched once:
  // 79.6 / 96.3 / 85.4 / 96.1 / 26.7 / 88.9 (%); after fixing 2 labelling errors (wrap convention,
  // 4 ticker maps; meta.corrections): 89.4 / 94.3 / 83.9 / 96.1 / 50.0 / 33.3. No floors until tuned.
  // tuned 5 Dec (T42): 98.1 / 98.9 / 92.5 / 99.3 / 66.7 / 40.0 (round-ups: only 6 true, too few for a floor)
  heldout4: { subjectPrecision: 0.97, subjectRecall: 0.97, eventAccuracy: 0.91, amountAccuracy: 0.98 },
  // heldout5: drawn 7 Dec (seed 20261207), labels committed blind in ad4a04a, measured untouched once:
  // 96.2 / 87.5 / 80.7 / 89.9 / 66.7 / 100 (%); after fixing 9 amount labels to the convention (meta.corrections):
  // 96.2 / 87.5 / 80.7 / 92.3 / 66.7 / 100.
  // tuned 7 Dec (T49): 100 / 100 / 80.7 / 92.3 / 100 / 100 (short-form aliases, colon-source and
  // rating-agency rules, "Self-Reliance", analyst "rates", round-up phrasings); events not tuned.
  heldout5: { subjectPrecision: 0.98, subjectRecall: 0.98, eventAccuracy: 0.79, amountAccuracy: 0.91, roundupRecall: 0.95, roundupPrecision: 0.95 },
  heldout2: { subjectPrecision: 0.96, subjectRecall: 0.95, eventAccuracy: 0.93, amountAccuracy: 0.94, roundupRecall: 0.85, roundupPrecision: 0.8 },
};

describe("NLP accuracy floors", () => {
  for (const name of ["dev", "heldout1", "heldout2", "heldout3", "heldout4", "heldout5"]) {
    it(`${name} set stays above floor`, () => {
      const f: Fixture = JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8"));
      const m = score(f);
      console.log(name, Object.fromEntries(Object.entries(m).map(([k, v]) => [k, `${(v * 100).toFixed(1)}%`])));
      for (const [k, floor] of Object.entries(FLOORS[name] ?? {})) expect(m[k as keyof typeof m], k).toBeGreaterThanOrEqual(floor);
    });
  }
});
