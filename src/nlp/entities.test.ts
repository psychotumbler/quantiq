import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALIASES_FOR_NLP, type NamedCompany } from "@/analysis/themes";
import { buildIndex, resolveEntities } from "@/nlp/entities";

const rows: [string, string, string, string, number][] = JSON.parse(readFileSync(join(__dirname, "eval", "fixtures", "universe.json"), "utf8"));
const index = buildIndex(rows.map(([symbol, name, industry, market, core]) => ({ symbol, name, industry, market: market as "IN" | "US", core: !!core })) as NamedCompany[], ALIASES_FOR_NLP);
const primary = (t: string) => resolveEntities(t, "", index).filter((e) => e.role === "primary").map((e) => e.symbol);

describe("entity fixes from heldout3 (3 Dec 2026)", () => {
  it.each([
    ["Today’s Gold Rate in India December 3: Gold prices up in Delhi, Mumbai, Kolkata, Chennai, Bengaluru", []],
    ["Why is the Stock Market Up Today? BSE Sensex Soars Over 750 Points; Nifty 50 Above 25,800", []],
    ["Who is Rohit Bhagat? Flipkart names new CEO to succeed Kalyan Krishnamurthy", []],
    ["ACC launches drive over allegations of irregularities in Tk 4,300cr ASSET project", []],
  ])("no false company: %s", (t, want) => expect(primary(t)).toEqual(want));
  it.each([
    ["Reliance and Jio to invest Rs 10 lakh crore over seven years for India’s AI transformation", "RELIANCE.NS"],
    ["Mukesh Ambani's Jio, Accenture launch $480 million AI venture", "RELIANCE.NS"],
    ["DEE Fabricom India wins Rs 74 crore wind tower supply order", "DEEDEV.NS"],
    ["Zydus’ saroglitazar US application hit with complete response letter", "ZYDUSLIFE.NS"],
    ["Quality Power closes QIP with Rs 570 crore share allocation", "QPOWER.NS"],
    ["KCP Receives Approval for Gati Shakti Cargo Terminal at Muktyala Cement Plant", "KCP.NS"],
    ["BSE shares rise 3% after SEBI approval for MSCI India Index derivatives", "BSE.NS"],
    ["Mahanadi Coalfields IPO Listing: Coal India Subsidiary Makes Disappointing Debut On NSE, BSE", "COALINDIA.NS"],
  ])("finds the company: %s", (t, sym) => expect(primary(t)).toContain(sym));
  it("keeps sibling companies apart", () => {
    expect(primary("Reliance Power shares jump 5% on new order")).not.toContain("RELIANCE.NS");
    expect(primary("Jio Financial Services Q2 profit rises")).toEqual(["JIOFIN.NS"]);
    expect(primary("Zydus Wellness Q2 results: profit up 10%")).not.toContain("ZYDUSLIFE.NS");
    expect(primary("Mahanadi Coalfields listing on NSE, BSE")).not.toContain("BSE.NS");
  });
});

describe("SME listings (T12)", () => {
  const smeIndex = buildIndex([
    { symbol: "SIMCA.NS", name: "Simca Advertising Limited", industry: "", market: "IN", core: false, sme: true },
    { symbol: "REMUS.NS", name: "Remus Pharmaceuticals Limited", industry: "", market: "IN", core: false, sme: true },
  ] as NamedCompany[], {});
  const p = (t: string) => resolveEntities(t, "", smeIndex).filter((e) => e.role === "primary").map((e) => e.symbol);
  it("matches an SME company by its name", () => expect(p("Simca Advertising wins Rs 41.30 crore Central Railway contract")).toEqual(["SIMCA.NS"]));
  it("matches an SME ticker only as NSE:XXX", () => {
    expect(p("Britain signs £142m contract for REMUS 620 underwater drones")).toEqual([]);
    expect(p("Remus Pharma (NSE:REMUS) Q2 results")).toContain("REMUS.NS");
  });
});

describe("live-feed misreads (4 Dec 2026)", () => {
  it("the foreign parent is not the listed Indian arm", () =>
    expect(primary("Hyundai Motor opens $2 billion EV factory in South Korea")).not.toContain("HYUNDAI.NS"));
  it("a longer company name is another company", () =>
    expect(primary("Trident Techlabs Limited bags new supply orders")).not.toContain("TRIDENT.NS"));
  it("a group's own arm still points at the listed parent", () =>
    expect(primary("NLC India Renewables Limited targets 16.2 GW portfolio by 2032")).toContain("NLCINDIA.NS"));
});

describe("live-feed misses, stories 80-200 (4 Dec 2026)", () => {
  it("finds Max Healthcare without 'Institute'", () =>
    expect(primary("Max Healthcare plans Rs 12,682 cr expansion, targets 14,094 beds by FY32")).toContain("MAXHEALTH.NS"));
});

describe("customer after 'for' (4 Dec 2026)", () => {
  it("the company the order is for is the customer", () =>
    expect(primary("KSB secures Rs 1.17 billion boiler feed pump order for JSW Energy project")).toEqual(["KSB.NS"]));
});

describe("heldout2 misses (4 Dec 2026)", () => {
  it.each([
    ["Foodlink F&B Holdings (India) IPO Allotment Status: Check Online on MUFG Intime, NSE,BSE for Live Updates", "BSE.NS"],
    ["Mahanadi Coalfields IPO allotment today: How to check status on KFin Technologies, BSE, NSE", "KFINTECH.NS"],
    ["AI spending slowdown could hit memory companies as Goldman Sachs flags 2028 risks", "GS"],
    ["Stock market outlook today,30 Nov:Sensex, Nifty prediction-DJIA, S&P, NASDAQ, GIFT Nifty, Kospi, Nikkei, Taiwan cues", "TSM"],
  ])("not the subject: %s", (t, sym) => expect(primary(t)).not.toContain(sym));
  it.each([
    ["Royal Enfield to invest ₹1,000 crore in Tamil Nadu: 7-year pact to boost EV business", "EICHERMOT.NS"],
    ["S&P downgrades Tata Motors PV on JLRs weak performance", "TMPV.NS"],
    ["JPMorgan Chase says temporary software bug is affecting consumer banking", "JPM"],
  ])("finds the company: %s", (t, sym) => expect(primary(t)).toContain(sym));
});

describe("heldout4 misses (5 Dec 2026)", () => {
  it.each([
    ["Anthropic to join Nasdaq 100: Artificial intelligence company goes elite along with tech giants like Apple, Nvidia", "AAPL"],
    ["Halliburton (HAL) Stock Slides as Market Rises: Facts to Know Before You Trade", "HAL.NS"],
    ["Former Delhivery CFO Ajith Pai joins Modern Kitchens as CEO; firm raises $5 million", "DELHIVERY.NS"],
    ["Why Does Constellation Brands Stock Look So Cheap?", "CEG"],
    ["Anupam Mittal, Goldman Sachs-backed Travelstack Tech IPO opens for subscription today: Should you apply?", "GS"],
    ["IDBI Trusteeship sells 3.38% stake in Steel Exchange after default", "IDBI.NS"],
  ])("not the subject: %s", (t, sym) => expect(primary(t)).not.toContain(sym));
  it.each([
    ["SAIL (Steel Authority of India) Q4 Results 2026", "SAIL.NS"],
    ["Palantir Technologies (PLTR) Signed A Poland Defense Software Agreement", "PLTR"],
    ["LG Electronics Inc to divest 2% stake in Indian subsidiary", "LGEINDIA.NS"],
    ["Swan Defence and Garden Reach sign pact to pursue commercial ship orders", "GRSE.NS"],
    ["Interarch completes Rs 175 crore QIP at 4.82% discount", "INTERARCH.NS"],
    ["Zetwerk to acquire OGOEnergy India for Rs 8 crore", "ZETWERK.NS"],
  ])("finds the company: %s", (t, sym) => expect(primary(t)).toContain(sym));
});

// On 5 Dec 2026 one ALL-CAPS headline made the "-backed" pattern backtrack
// exponentially and every live sweep ran past Vercel's 60 s limit.
describe("ALL-CAPS text stays fast", () => {
  it.each([
    "EMS LIMITED RECEIVES LETTER OF INTENT FOR CONSTRUCTION OF ROADS IN MAHARASHTRA STATE HIGHWAY PROJECT WORTH RS 450 CRORE",
    "TATA MOTORS AND RELIANCE INDUSTRIES AND INFOSYS AND WIPRO AND HDFC BANK SIGN MOU WITH NHAI FOR EV CHARGING ON NATIONAL HIGHWAYS",
    "GOLDMAN SACHS, TIGER GLOBAL AND SEQUOIA BACKED STARTUP ACQUIRES STAKE IN LISTED COMPANY FROM PROMOTERS AT PREMIUM",
  ])("%s", (t) => {
    const started = performance.now();
    resolveEntities(t, `${t}. ${t}`, index);
    expect(performance.now() - started).toBeLessThan(250);
  });
  it("still reads the backers as context", () => {
    expect(primary("Tiger Global and Goldman Sachs-backed startup raises funds")).not.toContain("GS");
  });
});

// heldout5 (7 Dec 2026) misses, now fixed.
describe("heldout5 fixes", () => {
  it("'Self-Reliance' is not Reliance Industries", () => {
    expect(primary("India's Defence Strength Powering National Security through Self-Reliance")).not.toContain("RELIANCE.NS");
  });
  it("a company after a colon is the subject when a verb follows it", () => {
    expect(primary("Nagpur Metro gears up for 55km expansion: RITES awarded DPR contract")).toContain("RITES.NS");
  });
  it("a bank pushing up its lending rates is not an analyst view", () => {
    expect(primary("RBI's 50 bps hike: Bank of India, IOB push repo-linked lending rates to 8.85%")).toContain("IOB.NS");
  });
  it("a rating agency flagging something is the source", () => {
    expect(primary("SpiceJet Faces Fund Utilisation Delays, CARE Ratings Flags ₹101.56 Crore In Unused Proceeds")).not.toContain("CARERATING.NS");
  });
});
