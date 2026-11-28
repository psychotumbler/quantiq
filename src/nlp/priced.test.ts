import { describe, it, expect } from "vitest";
import { assessMove } from "@/nlp/priced";
import type { PriceData } from "@/types/stock";

/** 60 weekday bars ending on `end`, ~1% daily wiggle, then optional jumps. */
function series(end: string, jumps: Record<string, number> = {}): PriceData[] {
  const days: string[] = [];
  const d = new Date(end + "T00:00:00Z");
  while (days.length < 60) {
    if (d.getUTCDay() % 6 !== 0) days.unshift(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  let p = 100;
  return days.map((date, i) => {
    p *= 1 + (i % 2 ? 0.01 : -0.01) + (jumps[date] ?? 0);
    return { date, open: p, high: p, low: p, close: p, volume: 1, adjClose: p };
  });
}

describe("assessMove", () => {
  const flat = series("2026-11-27");

  it("flags a stock that already jumped on good news", () => {
    const s = series("2026-11-27", { "2026-11-26": 0.08 });
    const c = assessMove("X.NS", s, flat, "2026-11-26T05:00:00Z", "positive")!; // 10:30 IST
    expect(c.baseDate).toBe("2026-11-25");
    expect(c.sessions).toBe(2);
    expect(c.abnormalPct).toBeGreaterThan(6);
    expect(c.verdict).toBe("already");
  });

  it("says not yet when nothing has happened", () => {
    const c = assessMove("X.NS", flat, flat, "2026-11-26T05:00:00Z", "positive")!;
    expect(c.verdict).toBe("not-yet");
  });

  it("flags a move against the news", () => {
    const s = series("2026-11-27", { "2026-11-26": -0.07 });
    expect(assessMove("X.NS", s, flat, "2026-11-26T05:00:00Z", "positive")!.verdict).toBe("against");
  });

  it("counts an after-close story from that day's close", () => {
    const c = assessMove("X.NS", flat, flat, "2026-11-27T11:00:00Z", "positive")!; // 16:30 IST
    expect(c.baseDate).toBe("2026-11-27");
    expect(c.verdict).toBe("no-trading-yet");
  });

  it("returns null without enough history or a date", () => {
    expect(assessMove("X.NS", flat.slice(-10), flat, "2026-11-26T05:00:00Z", "positive")).toBeNull();
    expect(assessMove("X.NS", flat, flat, null, "positive")).toBeNull();
  });
});
