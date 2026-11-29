import { describe, it, expect } from "vitest";
import { runPortfolioBot, type Schedule } from "@/algo/portfolio";
import type { PriceData } from "@/types/stock";
import type { BotConfig } from "@/algo/engine";

const days = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2027-01-01", "2027-01-04", "2027-01-05"];
const bars = (start: number, step: number): PriceData[] =>
  days.map((date, i) => { const c = start + i * step; return { date, open: c, high: c, low: c, close: c, volume: 1, adjClose: c }; });
const pick = (s: string) => ({ s, score: 80, value: 80, momentum: 80, ind: null });

const schedule: Schedule = {
  strategy: "value-momentum-top20", rules: {}, forwardStart: "2026-11-30", generatedAt: "",
  replay: [{ asOf: "2024-06-28", picks: ["X.NS"], ret: 0.1, bench: 0.05, turnover: 1 },
           { asOf: "2025-06-30", picks: ["X.NS"], ret: 0.0, bench: 0.02, turnover: 0.2 }],
  forward: [
    // published after the close on 1 Dec IST -> trades at the 2 Dec close
    { asOf: "2026-11-30", published: "2026-12-01T11:45:00Z", eligible: 900, picks: [pick("A.NS"), pick("B.NS")] },
    { asOf: "2026-12-31", published: "2027-01-01T11:45:00Z", eligible: 900, picks: [pick("B.NS"), pick("C.NS")] },
  ],
};
const config: BotConfig = { id: "f", name: "Factor", strategy: "factor-vm", symbols: [], startingCapital: 100000, startDate: "2026-11-01", costBps: 20 };

describe("factor portfolio bot", () => {
  const r = runPortfolioBot(config, schedule,
    { "A.NS": bars(100, 1), "B.NS": bars(50, 1), "C.NS": bars(200, -1) }, bars(1000, 10));

  it("never trades before the first close after publication", () => {
    const first = r.trades[r.trades.length - 1];
    expect(first.date).toBe("2026-12-02");
    expect(r.from).toBe("2026-12-02");
  });

  it("swaps only the names that changed, paying costs on each fill", () => {
    const jan = r.trades.filter((t) => t.date === "2027-01-04");
    expect(jan.map((t) => `${t.side} ${t.symbol}`).sort()).toEqual(["BUY C.NS", "SELL A.NS"]);
    expect(r.trades.every((t) => Math.abs(t.fees - t.value * 0.002) < 1e-6)).toBe(true);
    expect(r.positions.map((p) => p.symbol).sort()).toEqual(["B.NS", "C.NS"]);
  });

  it("reports the replay record and benchmark", () => {
    expect(r.portfolio.replay?.months).toBe(2);
    expect(r.portfolio.replay?.designTotal).toBeCloseTo(0.1);
    expect(r.benchmarkReturn).toBeGreaterThan(0);
  });

  it("is empty but informative before any forward month", () => {
    const e = runPortfolioBot(config, { ...schedule, forward: [] }, {}, bars(1000, 10));
    expect(e.trades).toHaveLength(0);
    expect(e.portfolio.previewPicks.map((p) => p.s)).toEqual(["X.NS"]);
  });
});
