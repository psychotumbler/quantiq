#!/usr/bin/env python3
"""
Top-20 monthly factor portfolios (plan: docs/score-redesign-plan.md, Algo section).

  python3 scripts/eval/portfolio_study.py rows.json design|test|all [--picks out.json]

Uses rows from the point-in-time replay. Month-end t picks are held for the
next ~21 sessions (r1). Costs: 0.40% of traded value at each rebalance.
"""
import json, math, statistics as st, sys
from collections import defaultdict
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import factor_study as fs

N, LIQ, COST = 20, 5.0, 0.004


def run(rows, key):
    by = defaultdict(list)
    for r in rows:
        by[r["d"]].append(r)
    prev, out = set(), []
    for d in sorted(by):
        elig = [r for r in by[d] if r.get(key) is not None and r.get("r1") is not None]
        if len(elig) < 60:
            continue
        top = sorted(elig, key=lambda r: -r[key])[:N]
        picks = {r["s"] for r in top}
        turnover = len(picks - prev) / N if prev else 1.0      # share of the book replaced
        gross = st.mean(r["r1"] for r in top)
        bench = st.mean(r["r1"] for r in elig)
        out.append({"d": d, "ret": gross - COST * turnover, "gross": gross, "bench": bench,
                    "turnover": turnover, "picks": sorted(picks)})
        prev = picks
    return out


def summary(series):
    if not series:
        return None
    ex = [m["ret"] - m["bench"] for m in series]
    def cum(xs):
        v = 1.0
        for x in xs:
            v *= 1 + x
        return v - 1
    n = len(series)
    yrs = n / 12
    s_ret = cum([m["ret"] for m in series]); b_ret = cum([m["bench"] for m in series])
    sd = st.stdev(ex) if n > 2 else float("nan")
    return {"months": n, "total": s_ret, "bench": b_ret,
            "cagr": (1 + s_ret) ** (1 / yrs) - 1, "bench_cagr": (1 + b_ret) ** (1 / yrs) - 1,
            "excess_mo": st.mean(ex), "t": st.mean(ex) / (sd / math.sqrt(n)) if sd else float("nan"),
            "ir": st.mean(ex) / sd * math.sqrt(12) if sd else float("nan"),
            "beat": sum(x > 0 for x in ex) / n, "turnover": st.mean(m["turnover"] for m in series),
            "worst_mo": min(m["ret"] for m in series)}


def main(path, period, picks_out=None):
    rows = [r for r in json.load(open(path)) if (r.get("liq") or 0) >= LIQ]
    fs.build(rows)
    for r in rows:
        v, m = r.get("C1_sn"), r.get("p_mom")
        r["A"] = v
        r["B"] = (v + m) / 2 if v is not None and m is not None else None
    if period != "all":
        rows = [r for r in rows if (r["d"] <= fs.SPLIT) == (period == "design")]
    res = {}
    for k, label in (("A", "A value in sector"), ("B", "B value + momentum")):
        s = run(rows, k); res[k] = s; m = summary(s)
        print(f"{period:6s} {label:20s} months {m['months']:2d}  total {100*m['total']:+7.1f}% vs {100*m['bench']:+7.1f}%  "
              f"CAGR {100*m['cagr']:+6.1f}% vs {100*m['bench_cagr']:+6.1f}%  excess {100*m['excess_mo']:+.2f}%/mo (t {m['t']:+.2f}, "
              f"IR {m['ir']:+.2f}, beat {m['beat']:.0%})  turnover {m['turnover']:.0%}  worst month {100*m['worst_mo']:+.1f}%")
    if picks_out:
        json.dump({k: [{"d": m["d"], "picks": m["picks"]} for m in v] for k, v in res.items()}, open(picks_out, "w"))
    return res


if __name__ == "__main__":
    po = sys.argv[sys.argv.index("--picks") + 1] if "--picks" in sys.argv else None
    main(sys.argv[1], sys.argv[2], po)
