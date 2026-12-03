import { describe, it, expect } from "vitest";
import { detectEvents } from "@/nlp/events";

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
