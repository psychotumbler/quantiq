import { describe, it, expect } from "vitest";
import { displayName } from "@/nlp/understand";
import { extractCounterparty } from "@/nlp/events";

describe("summary text (4 Dec 2026)", () => {
  it("title-cases all-caps names but keeps acronyms", () => {
    expect(displayName("SKY GOLD AND DIAMONDS LIMITED")).toBe("Sky Gold and Diamonds Limited");
    expect(displayName("Larsen & Toubro Ltd.")).toBe("Larsen & Toubro Ltd.");
    expect(displayName("NCC Ltd.")).toBe("NCC Ltd.");
  });
  it("an adjective is not a counterparty", () => {
    const t = "Abha Power And Steel wins Rs 1.28 crore order from Reputed railway-sector manufacturer";
    expect(extractCounterparty(t, "wins Rs 1.28 crore order")).toBeNull();
    const c = "Cyient arm wins $145 million-plus contract from European telecom firm";
    expect(extractCounterparty(c, "wins $145 million-plus contract")).toBeNull();
    expect(extractCounterparty("Tata Power wins Rs 384 crore work order from SJVN", "wins Rs 384 crore work order")).toBe("SJVN");
  });
});

describe("small amounts (4 Dec 2026)", () => {
  it("shows lakh and $k instead of ₹0.29 cr (≈$0m)", async () => {
    const { understand } = await import("@/nlp/understand");
    const { buildIndex } = await import("@/nlp/entities");
    const a = understand({ id: "x", title: "Acme wins Rs 29.25 lakh order", source: "s", url: "u" }, { index: buildIndex([]) });
    expect(a.summary).not.toMatch(/\$0m/);
  });
});

describe("amount ranges (4 Dec 2026)", () => {
  it("a range stays a range in the summary", async () => {
    const { understand } = await import("@/nlp/understand");
    const { buildIndex } = await import("@/nlp/entities");
    const a = understand({ id: "r", title: "L&T bags ₹5,000-10,000 crore order for Bengaluru airport’s Terminal-2 expansion", source: "s", url: "u" }, { index: buildIndex([]) });
    expect(a.summary).toMatch(/₹5,000–10,000 cr/);
    const b = understand({ id: "r2", title: "Acme wins Rs 1,407 crore order", source: "s", url: "u" }, { index: buildIndex([]) });
    expect(b.summary).toMatch(/₹1,407 cr \(≈\$160m\)/);
  });
});

describe("not a range (4 Dec 2026)", () => {
  it("a year before a rupee figure is not the low end", async () => {
    const { extractAmount } = await import("@/nlp/events");
    expect(extractAmount("Coal India FY21-₹13,000 crore capex plan")?.lowUsdMillion).toBeUndefined();
    expect(extractAmount("Coal India to spend 2021-13,000 crore")?.lowUsdMillion).toBeUndefined();
    expect(extractAmount("L&T bags ₹5,000-10,000 crore order")?.lowUsdMillion).toBeGreaterThan(500);
  });
});

describe("ticker-cased names (4 Dec 2026)", () => {
  it("uses the ticker's capitals and lowercases joining words", () => {
    expect(displayName("Kec International Ltd.", "KEC.NS")).toBe("KEC International Ltd.");
    expect(displayName("Bcpl Railway Infrastructure Limited", "BCPL.NS")).toBe("BCPL Railway Infrastructure Limited");
    expect(displayName("Railtel Corporation Of India Ltd.", "RAILTEL.NS")).toBe("Railtel Corporation of India Ltd.");
    expect(displayName("Larsen & Toubro Ltd.", "LT.NS")).toBe("Larsen & Toubro Ltd.");
    expect(displayName("The Ramco Cements Ltd.", "RAMCOCEM.NS")).toBe("The Ramco Cements Ltd.");
  });
});

describe("ordinary names keep their case (4 Dec 2026)", () => {
  it("does not shout real words", () => {
    expect(displayName("Cipla Ltd.", "CIPLA.NS")).toBe("Cipla Ltd.");
    expect(displayName("Atul Ltd.", "ATUL.NS")).toBe("Atul Ltd.");
    expect(displayName("Titan Company Ltd.", "TITAN.NS")).toBe("Titan Company Ltd.");
  });
});
describe("short real words stay (4 Dec 2026)", () => {
  it("Oil India is not OIL India", () => expect(displayName("Oil India Ltd.", "OIL.NS")).toBe("Oil India Ltd."));
});
