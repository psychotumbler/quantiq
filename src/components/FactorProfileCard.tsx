"use client";

/**
 * Factor profile: four backtested percentile ranks with their records, and
 * red flags kept apart. Replaces the old single QuantIQ score, whose weights
 * a point-in-time backtest did not support (docs/score-redesign-plan.md).
 */
import { useState } from "react";
import type { EvidenceLevel, FactorProfile, FactorReading } from "@/analysis/factors";

const LEVEL: Record<EvidenceLevel, { label: string; cls: string; meaning: string }> = {
  "held up": { label: "held up in testing", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    meaning: "Higher ranks were followed by higher returns in both the design period and the separate test period." },
  mixed: { label: "mixed evidence", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    meaning: "Pointed the right way in both periods, but was only statistically clear in one." },
  weak: { label: "weak evidence", cls: "border-gray-600/50 bg-gray-700/30 text-gray-400",
    meaning: "Slightly positive, but not distinguishable from chance in either period. Shown for context." },
  none: { label: "no evidence", cls: "border-rose-500/40 bg-rose-500/10 text-rose-300",
    meaning: "Did not point the right way in at least one period." },
};

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function tone(p: number): string {
  return p >= 70 ? "bg-emerald-500" : p <= 30 ? "bg-rose-500" : "bg-amber-400";
}

function Row({ f, periods }: { f: FactorReading; periods: FactorProfile["periods"] }) {
  const [open, setOpen] = useState(false);
  const lv = LEVEL[f.evidence.level];
  const rec = (r: typeof f.evidence.test) =>
    `rank correlation with next-month return ${r.ic1 >= 0 ? "+" : ""}${r.ic1.toFixed(3)} (t ${r.t1.toFixed(1)}, positive in ${Math.round(r.hit * 100)}% of ${r.months} months); top fifth vs average ${r.top >= 0 ? "+" : ""}${(r.top * 100).toFixed(2)}%/month`;
  return (
    <div className="rounded-lg border border-gray-800 bg-gray-950/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-gray-100">{f.label}</span>
        <button type="button" onClick={() => setOpen(!open)} title={lv.meaning}
          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${lv.cls}`}>{lv.label}</button>
      </div>
      {f.percentile === null ? (
        <p className="mt-2 text-xs text-gray-500">Not enough data to rank.</p>
      ) : (
        <>
          <div className="mt-2 flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-800">
              <div className={`h-full rounded-full ${tone(f.percentile)}`} style={{ width: `${Math.max(2, f.percentile)}%` }} />
            </div>
            <span className="w-24 text-right font-mono text-sm text-gray-200">{ordinal(f.percentile)} pct</span>
          </div>
        </>
      )}
      <p className="mt-1.5 text-xs text-gray-400">{f.basis}</p>
      <p className="text-[11px] text-gray-600">Ranked against {f.rankedAgainst}</p>
      {open && (
        <div className="mt-2 space-y-1 border-t border-gray-800 pt-2 text-[11px] text-gray-400">
          <p>{lv.meaning}</p>
          <p><span className="text-gray-500">Design {periods.design[0].slice(0, 7)} to {periods.design[1].slice(0, 7)}:</span> {rec(f.evidence.design)}</p>
          <p><span className="text-gray-500">Test {periods.test[0].slice(0, 7)} to {periods.test[1].slice(0, 7)}:</span> {rec(f.evidence.test)}</p>
        </div>
      )}
    </div>
  );
}

export function FactorProfileCard({ profile, sourceNote }: { profile: FactorProfile | null | undefined; sourceNote?: string }) {
  if (!profile) return null;
  return (
    <section className="rounded-xl border border-gray-800 bg-gray-900 p-5">
      <div className="mb-4">
        <h2 className="text-base font-semibold text-white">Factor profile</h2>
        <p className="mt-0.5 text-xs text-gray-500">
          Where this stock ranks on the four factors we could test against NSE data from 2022 to 2026, each with its
          own track record. 100th percentile = best in the comparison group. Not a buy or sell call.
        </p>
      </div>
      {!profile.available ? (
        <p className="text-sm text-gray-400">{profile.reason}</p>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {profile.factors.map((f) => <Row key={f.key} f={f} periods={profile.periods} />)}
          </div>
          <div className="mt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Red flags</h3>
            {profile.redFlags.length === 0 ? (
              <p className="mt-1 text-xs text-gray-500">None of the balance-sheet warnings apply.</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {profile.redFlags.map((r) => (
                  <li key={r.label} className="text-xs text-amber-200/90">
                    <span className="font-medium text-amber-300">⚠ {r.label}.</span> <span className="text-gray-400">{r.detail}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-[11px] text-gray-600">
              Warnings, not scores: in the backtest these measures did not help rank future returns, but they flag real risks.
            </p>
          </div>
          <p className="mt-4 text-[11px] leading-relaxed text-gray-600">
            Why no single score: the old weighted score was replayed month by month on 2,130 NSE stocks, and most of its
            weight sat on measures with no link to later returns. This profile was chosen using 2022–24 data and then
            tested once on 2025–26. Even the best factor is a modest tilt, not a forecast. Ranks are against the
            universe as of {profile.referenceDate}.
          </p>
          {sourceNote && <p className="mt-1 text-[11px] text-gray-500">{sourceNote}</p>}
        </>
      )}
    </section>
  );
}
