#!/usr/bin/env python3
"""
Did a higher Stock Analysis score come before higher returns?

  python3 scripts/eval/score_study.py rows.json [--min-liq 1]

rows.json comes from src/analysis/eval/score-backtest.test.ts (one row per
stock per month-end, scores rebuilt point-in-time with the app's own code).

Measures, per month, across the stocks scored that month:
  IC        Spearman rank correlation of score with the next 1m / 3m return.
            Mean IC 0.02-0.05 with a steady sign is what useful equity
            factors typically show; 0 is no information.
  Q5-Q1     average return of the top fifth minus the bottom fifth.
  hit       share of months the IC was positive.
Then t-stats over months (3-month returns overlap, so their t is divided by
sqrt(3) as a rough correction).

Composite = (30 F + 15 T + 10 R) / sum of present weights: the app's own
weights, restricted to the layers that have history.
"""
import json, math, statistics as st, sys
from collections import defaultdict

W = {"F": 30, "T": 15, "R": 10}


def ranks(xs):
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    r = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        for k in range(i, j + 1):
            r[order[k]] = (i + j) / 2
        i = j + 1
    return r


def spearman(a, b):
    if len(a) < 20:
        return None
    ra, rb = ranks(a), ranks(b)
    ma, mb = st.mean(ra), st.mean(rb)
    num = sum((x - ma) * (y - mb) for x, y in zip(ra, rb))
    den = math.sqrt(sum((x - ma) ** 2 for x in ra) * sum((y - mb) ** 2 for y in rb))
    return num / den if den else None


def tstat(xs, overlap=1):
    if len(xs) < 3:
        return float("nan")
    sd = st.stdev(xs)
    return (st.mean(xs) / (sd / math.sqrt(len(xs)))) / math.sqrt(overlap) if sd else float("nan")


def sector_neutral(rows, key):
    """Replace a score by its percentile within its industry that month."""
    by = defaultdict(list)
    for r in rows:
        if r.get(key) is not None and r.get("ind"):
            by[(r["d"], r["ind"])].append(r)
    for grp in by.values():
        if len(grp) < 5:
            for r in grp:
                r[key + "_sn"] = None
            continue
        rk = ranks([r[key] for r in grp])
        for r, x in zip(grp, rk):
            r[key + "_sn"] = 100 * x / (len(grp) - 1)


def study(rows, key):
    by = defaultdict(list)
    for r in rows:
        v = r.get(key) if not key.startswith("fd:") else r["fd"].get(key[3:])
        if v is not None:
            by[r["d"]].append((v, r["r1"], r["r3"]))
    ic1, ic3, spread1 = [], [], []
    for d in sorted(by):
        xs = by[d]
        if len(xs) < 30:
            continue
        a = [x[0] for x in xs]
        c1 = spearman(a, [x[1] for x in xs]); c3 = spearman(a, [x[2] for x in xs])
        if c1 is None:
            continue
        ic1.append(c1); ic3.append(c3)
        s = sorted(xs, key=lambda x: x[0]); q = len(s) // 5
        spread1.append(st.mean(x[1] for x in s[-q:]) - st.mean(x[1] for x in s[:q]))
    if not ic1:
        return None
    return {"months": len(ic1), "n_avg": round(st.mean(len(v) for v in by.values())),
            "ic1": st.mean(ic1), "t1": tstat(ic1), "hit1": sum(x > 0 for x in ic1) / len(ic1),
            "ic3": st.mean(ic3), "t3": tstat(ic3, 3),
            "q5q1_1m": st.mean(spread1), "q5q1_t": tstat(spread1)}


def main(path, min_liq=1.0):
    rows = [r for r in json.load(open(path)) if (r.get("liq") or 0) >= min_liq]
    for r in rows:
        num = sum(W[k] * r[k] for k in W if r.get(k) is not None)
        den = sum(W[k] for k in W if r.get(k) is not None)
        r["C"] = num / den if den else None
        r["C_FTR"] = r["C"] if all(r.get(k) is not None for k in W) else None
    for k in ("F", "T", "R", "C"):
        sector_neutral(rows, k)

    months = sorted({r["d"] for r in rows})
    print(f"stock-months {len(rows)} (liquidity >= Rs {min_liq} cr/day), {months[0]} .. {months[-1]}, "
          f"{len({r['s'] for r in rows})} stocks")
    print(f"\n{'signal':28s} {'months':>6s} {'stocks':>6s}  {'IC 1m':>7s} {'t':>6s} {'hit':>5s}  {'IC 3m':>7s} {'t':>6s}  {'Q5-Q1 1m':>9s} {'t':>6s}")
    keys = [("C", "Composite (app weights)"), ("C_FTR", "Composite, all 3 layers"), ("F", "Fundamental"),
            ("T", "Technical"), ("R", "Risk"), ("C_sn", "Composite, within sector"), ("F_sn", "Fundamental, within sector"),
            ("T_sn", "Technical, within sector"), ("R_sn", "Risk, within sector")]
    subs = sorted({k for r in rows for k in r["fd"]})
    keys += [("fd:" + s, "  F: " + s) for s in subs]
    out = {}
    for k, label in keys:
        s = study(rows, k)
        if not s:
            continue
        out[k] = s
        print(f"{label:28s} {s['months']:6d} {s['n_avg']:6d}  {s['ic1']:+7.3f} {s['t1']:+6.2f} {s['hit1']:5.0%}  "
              f"{s['ic3']:+7.3f} {s['t3']:+6.2f}  {100*s['q5q1_1m']:+8.2f}% {s['q5q1_t']:+6.2f}")

    # The labels the app shows
    print("\nApp signal band (composite)  -> avg next-1m and 3m return, minus that month's average")
    mean1 = {d: st.mean(r["r1"] for r in rows if r["d"] == d) for d in months}
    mean3 = {d: st.mean(r["r3"] for r in rows if r["d"] == d) for d in months}
    edges = [(75, 101, "Strong Buy"), (60, 75, "Buy"), (40, 60, "Hold"), (25, 40, "Sell"), (-1, 25, "Strong Sell")]
    for lo, hi, name in edges:
        sel = [r for r in rows if r["C"] is not None and lo <= r["C"] < hi]
        if sel:
            x1 = [r["r1"] - mean1[r["d"]] for r in sel]; x3 = [r["r3"] - mean3[r["d"]] for r in sel]
            print(f"  {name:12s} n={len(sel):6d}  1m {100*st.mean(x1):+6.2f}%   3m {100*st.mean(x3):+6.2f}%")

    print("\nComposite IC by year (1m)")
    for y in sorted({m[:4] for m in months}):
        s = study([r for r in rows if r["d"].startswith(y)], "C")
        if s:
            print(f"  {y}: IC {s['ic1']:+.3f} (t {s['t1']:+.2f}, {s['months']} months)   Q5-Q1 {100*s['q5q1_1m']:+.2f}%/month")
    return out


if __name__ == "__main__":
    liq = float(sys.argv[sys.argv.index("--min-liq") + 1]) if "--min-liq" in sys.argv else 1.0
    main(sys.argv[1], liq)
