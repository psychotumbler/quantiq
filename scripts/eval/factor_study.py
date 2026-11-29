#!/usr/bin/env python3
"""
Score redesign study (plan: docs/score-redesign-plan.md).

  python3 scripts/eval/factor_study.py rows.json design|test
"""
import json, math, statistics as st, sys
from collections import defaultdict
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from score_study import ranks, spearman, tstat

SPLIT = "2024-12-31"
W = {"F": 30, "T": 15, "R": 10}


def pct_within(rows, key, out, group):
    by = defaultdict(list)
    for r in rows:
        if r.get(key) is not None:
            by[group(r)].append(r)
    for grp in by.values():
        if len(grp) < (5 if group is not None else 30):
            continue
        rk = ranks([r[key] for r in grp])
        for r, x in zip(grp, rk):
            r[out] = 100 * x / max(1, len(grp) - 1)


def build(rows):
    for r in rows:
        x = r["x"]
        pe = x.get("pe")
        r["ey"] = (1 / pe if pe and pe > 0 else -1.0) if pe is not None else None
        r["fcfy"] = x.get("fcfy")
        r["lowvol"] = -x["vol"] if x.get("vol") is not None else None
        r["mom"] = x.get("mom12")
        r["nm"] = x.get("nm"); r["roe"] = x.get("roe")
        num = sum(W[k] * r[k] for k in W if r.get(k) is not None); den = sum(W[k] for k in W if r.get(k) is not None)
        r["C0"] = num / den if den else None
    for mode, g in (("", lambda r: r["d"]), ("_sn", lambda r: (r["d"], r.get("ind")))):
        for k in ("ey", "fcfy", "lowvol", "mom", "nm", "roe"):
            pct_within(rows, k, "p_" + k + mode, g)
        for r in rows:
            def avg(keys, need=1):
                v = [r.get("p_" + k + mode) for k in keys]; v = [z for z in v if z is not None]
                return st.mean(v) if len(v) >= need else None
            val = avg(["ey", "fcfy"]); qual = avg(["nm", "roe"])
            fac = {"value": val, "lowrisk": r.get("p_lowvol" + mode), "mom": r.get("p_mom" + mode), "qual": qual}
            def combo(names):
                v = [fac[n] for n in names if fac[n] is not None]
                return st.mean(v) if len(v) >= min(2, len(names)) else None
            r["C1" + mode] = fac["value"]
            r["C2" + mode] = combo(["value", "lowrisk"])
            r["C3" + mode] = combo(["value", "lowrisk", "mom"])
            r["C4" + mode] = combo(["value", "lowrisk", "mom", "qual"])
            for n, v in fac.items():
                r["f_" + n + mode] = v


def study(rows, key):
    by = defaultdict(list)
    for r in rows:
        if r.get(key) is not None:
            by[r["d"]].append((r[key], r["r1"], r["r3"]))
    ic1, ic3, sp, top = [], [], [], []
    for d in sorted(by):
        xs = by[d]
        if len(xs) < 30:
            continue
        a = [x[0] for x in xs]
        ic1.append(spearman(a, [x[1] for x in xs])); ic3.append(spearman(a, [x[2] for x in xs]))
        s = sorted(xs, key=lambda x: x[0]); q = len(s) // 5; m = st.mean(x[1] for x in xs)
        sp.append(st.mean(x[1] for x in s[-q:]) - st.mean(x[1] for x in s[:q]))
        top.append(st.mean(x[1] for x in s[-q:]) - m)
    return {"months": len(ic1), "n": round(st.mean(len(v) for v in by.values())), "ic1": st.mean(ic1), "t1": tstat(ic1),
            "hit": sum(x > 0 for x in ic1) / len(ic1), "ic3": st.mean(ic3), "t3": tstat(ic3, 3),
            "q5q1": st.mean(sp), "q5q1_t": tstat(sp), "top": st.mean(top), "top_t": tstat(top)}


def main(path, period):
    rows = [r for r in json.load(open(path)) if (r.get("liq") or 0) >= 1]
    build(rows)
    rows = [r for r in rows if (r["d"] <= SPLIT) == (period == "design")]
    ms = sorted({r["d"] for r in rows})
    print(f"{period}: {ms[0]}..{ms[-1]}, {len(ms)} months, {len(rows)} stock-months")
    print(f"{'candidate':26s} {'mo':>3s} {'n':>5s} {'IC1m':>7s} {'t':>6s} {'hit':>5s} {'IC3m':>7s} {'t':>6s} {'Q5-Q1':>7s} {'t':>6s} {'top5th':>7s} {'t':>6s}")
    keys = [("C0", "C0 current score")] + [(f"C{i}{m}", f"C{i} {n}{' (in sector)' if m else ''}")
            for m in ("", "_sn") for i, n in ((1, "value"), (2, "value+lowrisk"), (3, "+momentum"), (4, "+quality"))]
    keys += [(f"f_{n}", f"  factor: {n}") for n in ("value", "lowrisk", "mom", "qual")]
    res = {}
    for k, label in keys:
        s = study(rows, k); res[k] = s
        print(f"{label:26s} {s['months']:3d} {s['n']:5d} {s['ic1']:+7.3f} {s['t1']:+6.2f} {s['hit']:5.0%} {s['ic3']:+7.3f} {s['t3']:+6.2f} "
              f"{100*s['q5q1']:+6.2f}% {s['q5q1_t']:+6.2f} {100*s['top']:+6.2f}% {s['top_t']:+6.2f}")
    return res


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
