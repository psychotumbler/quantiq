import { describe, it, expect } from "vitest";
import { detectEvents, extractAmount } from "@/nlp/events";

describe("phrasings added 3 Dec 2026", () => {
  const top = (t: string) => detectEvents(t)[0]?.type ?? null;
  it.each([
    ["RailTel Corporation of India Ltd Gets ₹145.75 Crore Order", "order-win"],
    ["Ashoka Buildcon Named Lowest Bidder For ₹2,758.31 Cr Jaipur Metro Projects", "order-win"],
    ["Bharat Forge Wins ₹425 Crore MoD Deal to Supply 12 Marine GTGs to Indian Navy", "order-win"],
    ["Govt Signs ₹1,476 Crore Deal with BEL for Advanced Electronic Systems for Army", "order-win"],
    ["CESC: Awarding of order(s)/contract(s)", "order-win"],
    ["Ratnaveer Precision Targets ₹3,914 Crore Revenue And ₹775 Crore EBITDA By FY29", "guidance"],
    ["Steel Strips Wheels FY27 EBITDA guided at INR 650 crores", "guidance"],
    ["Neogen Chemicals raises FY27 revenue guidance to ₹950-1,050 crore", "guidance"],
    ["Shukra Medtech proposes Rs 648-cr capital raise from promoters to boost expansion", "fundraise"],
    ["IOB Plans ₹5,000 Crore QIP to Cut Government Stake to About 86%", "fundraise"],
    ["Amber Enterprises Signs ₹500 Crore Tamil Nadu PCB MoU", "expansion"],
    ["Ambuja Cements firms up its next growth phase with ~30 MTPA expansion", "expansion"],
    ["Royal Enfield to invest ₹1,000 crore in Tamil Nadu: 7-year pact to boost EV business", "expansion"],
    ["LG Electronics to sell up to 2% stake in Indian arm to meet MPS norms", "stake-change"],
    ["Schaeffler India Shares Rise 4% After ₹3,543 Crore Block Deal", "stake-change"],
    ["India approves $1.2 billion incentive plan for critical building equipment", "policy"],
    ["Cabinet approves Rs 4,288 crore second container terminal at Kamarajar Port", "policy"],
    ["Karnataka Announces Rs 700 Crore Investment in Skill Centres", "policy"],
    ["Gujarat Fluorochemicals: Acquisition", "m&a"],
    ["APL Apollo Tubes Q4FY26: Profit Up 20.9%; FY27 Guidance Intact", "earnings"],
  ])("%s -> %s", (t, want) => expect(top(t)).toBe(want));
  it.each([
    "FPI Inflows Hit Record High in November 2026 as Foreign Investors Buy Indian Shares Worth over ₹1.22 Lakh Crore",
    "Tech outages are piling up, and AI is raising the stakes. Could this be the new normal?",
    "Private Investment Surges 58.5% to Rs 26.6 Lakh Cr in H1 FY27: CII",
  ])("no company event: %s", (t) => expect(["policy", null]).toContain(top(t)));
});

describe("phrasings added in T2b (3 Dec 2026)", () => {
  const top = (t: string) => detectEvents(t)[0]?.type ?? null;
  it.each([
    ["UAE turns to India for $800 million BrahMos missiles deal", "order-win"],
    ["Poland Acquires Palantir's Maven AI System in $300 Million Deal", "order-win"],
    ["Poland signs Palantir Maven AI contract", "order-win"],
    ["Siemens Energy India commits Rs 3,000 crore for capacity", "expansion"],
    ["Manaksia Coated Metals Signs Rs 800 Crore Export MoUs with Global OEMs", "expansion"],
    ["Granules India turns debt-free in Q1FY27", "debt"],
    ["IIFCL accepts $300 million bids for debut five-year US dollar bond", "debt"],
    ["Apnar Pharma receives USFDA EIR for Vadodara facility", "approval"],
    ["Annvrridhhi Ventures Ltd Approves September 2026 Unaudited Results", "earnings"],
    ["Titagarh Rail Systems targets 200 metro cars in FY27", "guidance"],
    ["Dialling India from abroad could cost more as Trai raises cap on call charges", "policy"],
    ["India’s Marico Invests $12M to Boost Majority Stake in Plant Protein Player Cosmix", "stake-change"],
    ["IKEA India FY26 revenue rises 14% to €190.3 million; targets profitability by FY29", "earnings"],
    ["LG Electronics India Block Deal: Promoter to sell 2% stake for Rs 2,320 crore", "stake-change"],
  ])("%s -> %s", (t, want) => expect(top(t)).toBe(want));
  it.each([
    ["Larsen & Toubro shares: Elara Capital raises its target on a Rs 2.8 trillion energy order book", ["fundraise"]],
    ["Ford to halt production at $2 billion EV plant in Germany", ["expansion"]],
    ["SC Agrotech's digital wellness platform to go live", ["legal"]],
    ["Stock market outlook today, 27 Nov: Sensex, Nifty prediction-DJIA, S&P, NASDAQ", ["debt"]],
    ["APL Apollo tanks 22% on Tata Steel deal", ["order-win"]],
  ])("not %s", (t, not) => expect(not).not.toContain(top(t)));
});

describe("amounts (T20, 3 Dec 2026)", () => {
  const usd = (t: string) => extractAmount(t)?.usdMillion ?? null;
  it("counts are not money", () => {
    expect(usd("Shree Cement targets 100-million-tonne capacity")).toBeNull();
    expect(usd("AI could displace 24 million knowledge-worker jobs")).toBeNull();
    expect(usd("Accel sells 70 lakh Swiggy shares, cuts stake to 2.23%")).toBeNull();
  });
  it("reads lakh cr, B rupees ranges, won, CHF and currency-before-range", () => {
    expect(usd("Adani plans ₹2.5 lakh cr nuclear investment")).toBeCloseTo(2.5e5 * 10 / 88, 0);
    expect(usd("L&T Secures Contract Worth 100B to 150B Rupees")).toBeCloseTo(15000 * 10 / 88, 0);
    expect(usd("Hyundai Mobis secures 1 trillion won in orders")).toBeCloseTo(1e6 / 1400, 0);
    expect(usd("Zydus to acquire Sintetica for CHF 190 million")).toBeCloseTo(212.8, 0);
    expect(usd("capacity expansion to require USD 350-400 billion investment")).toBe(400000);
  });
});

describe("live-feed misreads (4 Dec 2026)", () => {
  const top = (t: string) => detectEvents(t)[0]?.type ?? null;
  it("a government contract mid-headline is the company's order", () =>
    expect(top("Indian Army To Get Indigenously Developed Self-Propelled Mine Buriers As Defence Ministry Signs Rs 767 Crore Deal With BEML")).toBe("order-win"));
  it("an ECB or loan facility is debt, not capex", () => {
    expect(top("IREDA signs USD 100 million undrawn five-year ECB facility")).toBe("debt");
    expect(top("Power Grid Board to consider up to $600 million loan facility")).toBe("debt");
  });
  it("an order book is not the order", () =>
    expect(extractAmount("Skipper Limited Wins ₹1,143 Crore Orders, Book Tops ₹11,000 Crore")?.raw).toMatch(/1,143/));
});

describe("live-feed misreads, stories 80-200 (4 Dec 2026)", () => {
  const top = (t: string) => detectEvents(t)[0]?.type ?? null;
  it.each([
    ["Honeywell Automation India (NSE:HONAUT) Receives Customs Duty Order Worth Rs 29.25 Lakh", "enforcement"],
    ["Bajaj Consumer Care (NSE:BAJAJCON) Receives GST Demand Order on 20 November 2026", "enforcement"],
    ["Waaree Transpower secures inverter duty transformer order worth over INR 100 crore for NTPC", "order-win"],
    ["NTPC receives green clearance for Gadarwara project", "approval"],
    ["Aurobindo Pharma Unit Receives US FDA EIR Confirming Inspection Closure With 2 Observations", "approval"],
    ["UAE eyes $800 million deal for BrahMos missiles", "order-win"],
    ["Indian Army to get desi self-propelled mine buriers in Rs 767-cr deal", "order-win"],
  ])("%s", (t, want) => expect(top(t)).toBe(want));
});

describe("a state or scheme as the subject is policy (4 Dec 2026)", () => {
  const top = (t: string) => detectEvents(t)[0]?.type ?? null;
  it.each([
    ["MP gets Rs 53,000 crore investment proposals during CM Yadav’s UAE visit", "policy"],
    ["PLI schemes attract over Rs 2.40 lakh crore investment, generate more than 14.15 lakh jobs: Government", "policy"],
    ["TN inks Rs 58,214 crore new investment deals", "policy"],
    ["India signs ₹2,312 crore deal with HAL for eight Dornier aircraft for Coast Guard", "order-win"],
    ["CtrlS to invest ₹10,000 cr to set up 150 MW data centre in Bihar", "expansion"],
  ])("%s", (t, want) => expect(top(t)).toBe(want));
});
