import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALIASES_FOR_NLP, type NamedCompany } from "@/analysis/themes";
import { buildIndex } from "@/nlp/entities";
import { buildPeerMap } from "@/nlp/pipeline";
import { understand } from "@/nlp/understand";
import { clusterStories, sameStory } from "@/nlp/cluster";

const rows: [string, string, string, string, number][] =
  JSON.parse(readFileSync(join(__dirname, "eval", "fixtures", "universe.json"), "utf8"));
const uni: NamedCompany[] = rows.map(([symbol, name, industry, market, core]) => ({
  symbol, name, industry, market: market as "IN" | "US", core: !!core }));
const ctx = { index: buildIndex(uni, ALIASES_FOR_NLP), peers: buildPeerMap(uni) };
let n = 0;
const u = (title: string, source = "X", publishedAt = "2026-11-28T06:00:00Z") =>
  understand({ id: `t${n++}`, title, body: "", source, url: "", publishedAt, trust: 0.6 }, ctx);

describe("story clustering", () => {
  it("merges one order reported six ways", () => {
    const kec = [
      u("KEC International wins New Orders of Rs. 1,407 crores", "NSE"),
      u("KEC International bags new orders worth Rs 1,407 cr", "ET"),
      u("KEC International Secures ₹1,407 Crore Orders in Transmission, Rail and Cables", "BS"),
      u("KEC International bags ₹1,407 crore orders across T&D, railways and cables businesses", "Mint"),
      u("Kec International wins Rs 1407 crore composite order from multiple clients", "MC"),
      u("KEC International Secures New Orders Valued at ₹1,407 Crore", "Fin"),
    ];
    const { stories, merged } = clusterStories(kec);
    expect(stories).toHaveLength(1);
    expect(merged).toBe(5);
    expect(stories[0].coverage?.sources).toHaveLength(6);
    expect(stories[0].materiality.drivers.some((d) => d.startsWith("Reported by 6"))).toBe(true);
  });

  it("keeps different orders, different events and old news apart", () => {
    expect(sameStory(u("KEC International wins Rs 1,407 crore orders"), u("KEC International wins Rs 650 crore order"))).toBe(false);
    expect(sameStory(u("KEC International wins Rs 1,407 crore orders"), u("KEC International Q2 profit rises 20%"))).toBe(false);
    expect(sameStory(u("KEC International wins Rs 1,407 crore orders"),
      u("KEC International wins Rs 1,407 crore orders", "Y", "2026-11-20T06:00:00Z"))).toBe(false);
    expect(sameStory(u("KEC International wins Rs 1,407 crore orders"), u("Kalpataru Projects wins Rs 1,407 crore orders"))).toBe(false);
  });
});

describe("deal stories", () => {
  it("a partly scrapped deal is a revised deal, and the story says so", () => {
    const a = u("Tata Steel scraps ₹28,000-cr APL Apollo asset sale after stakeholder pushback", "ET", "2026-12-01T13:00:00Z");
    const b = u("Tata Steel scraps ₹28,000-crore asset sale to APL Apollo, cuts stake purchase", "Mint", "2026-12-01T12:30:00Z");
    const c = u("Tata Steel, APL Apollo boards to weigh investor concerns over $3.47 billion deal", "Reuters", "2026-11-29T17:01:00Z");
    expect(a.event?.type).toBe("deal-off");
    expect(b.event?.label).toBe("Deal revised"); // "...cuts stake purchase"
    const d = u("APL Apollo share price jumps 5%, Tata Steel down 1% as deal revised", "Mint", "2026-12-02T05:00:00Z");
    expect(d.event?.label).toBe("Deal revised");
    const { stories } = clusterStories([a, b, c, d].sort((x, y) => y.materiality.score - x.materiality.score));
    expect(stories).toHaveLength(1);
    expect(stories[0].coverage?.count).toBe(4);
    expect(stories[0].event?.label).toBe("Deal revised");
    expect(stories[0].summary).toMatch(/has been revised/);
    // the redrawn deal's new, smaller figure is the same story
    expect(sameStory(a, u("Shareholder pressure forces Tata Steel to redraw APL Apollo deal worth ₹6,000 crore", "BS", "2026-12-02T08:00:00Z"))).toBe(true);
  });

  it("still keeps two different deals of the same companies apart when amounts clash", () => {
    expect(sameStory(u("Tata Steel to buy 10% of APL Apollo for ₹2,000 crore"), u("Tata Steel sells ₹28,000-crore unit to APL Apollo"))).toBe(false);
  });

  it("a deal that is simply called off stays called off, and never says 'An unnamed company'", () => {
    expect(u("Infosys calls off acquisition of US firm").event?.type).toBe("deal-off");
    expect(u("Board terminates merger with Acme").summary).toBe("A deal has been called off.");
  });
});

describe("opinion pieces (T4, 3 Dec 2026)", () => {
  it("'should you buy?' pieces name their subjects and join the deal story without leading it", () => {
    const news = u("Tata Steel scraps ₹28,000 crore APL Apollo deal after stakeholder feedback, scales down share purchase", "Mint", "2026-12-01T13:00:00Z");
    const op1 = u("Tata Steel shares: Jefferies, CLSA, Nuvama, Morgan Stanley see up to 50% rise; should you buy after new APL Apollo offer", "ET", "2026-12-02T04:00:00Z");
    const op2 = u("APL Apollo share price jumps 5%, Tata Steel down 1% as deal revised: Should you buy the stocks to buy after the U-turn?", "Mint", "2026-12-02T05:00:00Z");
    expect(op1.isRoundup).toBe(false);
    expect(op1.primary.map((p) => p.symbol).sort()).toEqual(["APLAPOLLO.NS", "TATASTEEL.NS"]); // Nuvama is the broker
    expect(op2.isRoundup).toBe(false);
    expect(op1.isOpinion && op2.isOpinion).toBe(true);
    // even if an opinion piece scores higher, the news report leads
    const { stories } = clusterStories([op1, op2, news]);
    expect(stories).toHaveLength(1);
    expect(stories[0].title).toBe(news.title);
    expect(stories[0].coverage?.count).toBe(3);
  });

  it("a single-stock 'stock to buy' piece is not a round-up; 'Stocks to Watch' still is", () => {
    expect(u("Multibagger stock to buy: SG Mart shares rise 4% despite 5800% rally in 5 years | Buy, sell or hold?").isRoundup).toBe(false);
    expect(u("Stocks to Watch Today, Nov 19: Mahanadi IPO Opens; Bharat Forge, NALCO in Focus").isRoundup).toBe(true);
  });
});


describe("stories with no listed company (4 Dec 2026)", () => {
  it("merges one unlisted deal reported many ways", () => {
    const b = [
      u("UAE moves closer to $800 million deal for India's BrahMos supersonic missiles", "A"),
      u("India nears $800 million BrahMos missile deal with UAE, its biggest export order yet", "B"),
      u("UAE in Talks to Buy 5 BrahMos Missile Systems From India in $800 Million Deal", "C"),
    ];
    expect(b.every((a) => !a.primary.length)).toBe(true);
    expect(clusterStories(b).stories).toHaveLength(1);
  });
  it("keeps apart same-amount stories about different firms", () => {
    const s = [u("Sharp India wins Rs 9.84 crore order from Swarna Bharat Services"), u("Smaart Tech Services Wins ₹9.84 Crore Domestic Supply Order")];
    expect(clusterStories(s).stories).toHaveLength(2);
    const t = [u("Kapiva Expands Omnichannel Presence, Targets Rs 1,000 Cr Revenue"), u("Technosport targets ₹1,000 crore revenue in FY27, plans 130 exclusive stores")];
    expect(clusterStories(t).stories).toHaveLength(2);
  });
  it("keeps apart template headlines about different IPOs", () => {
    const i = [u("Airpro Technology IPO Date, Price Band, Issue Size"), u("Monomark Engineering IPO Date, Price Band, Issue Size")];
    expect(clusterStories(i).stories).toHaveLength(2);
  });
});
