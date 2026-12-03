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
