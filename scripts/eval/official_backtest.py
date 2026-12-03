"""Value-within-sector on official NSE filings, point-in-time by broadcast time.

Pre-registered in docs/score-redesign-plan.md ("Pre-registered 3 Dec 2026"). Do not
change the factor, universe, split or verdict rule here without a new, dated
pre-registration.

Inputs (from the data branch):
  STD   output of nse_fundamentals.py (per-company standardised filings)
  HIST  directory of data/backfill/history/<SYM>.json.gz (Yahoo bars)
  IND   data/portfolio/industries.json (NSE classification)

    python3 scripts/eval/official_backtest.py STD HIST IND OUT.json
"""
import datetime as dt
import gzip
import json
import math
import os
import statistics as st
import sys
from collections import defaultdict

DESIGN_END = "2023-12-31"
LIQ_FLOORS = (1e7, 5e7)        # Rs 1 crore and 5 crore per day
MAX_FILING_AGE_DAYS = 548       # 18 months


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
    if len(a) < 10:
        return None
    ra, rb = ranks(a), ranks(b)
    ma, mb = st.fmean(ra), st.fmean(rb)
    num = sum((x - ma) * (y - mb) for x, y in zip(ra, rb))
    den = math.sqrt(sum((x - ma) ** 2 for x in ra) * sum((y - mb) ** 2 for y in rb))
    return num / den if den else None


def pct_within(values):
    """values: list of (key, value) -> {key: percentile 0..100}."""
    ks = [k for k, v in values]
    r = ranks([v for k, v in values])
    n = len(values)
    return {k: (100 * x / (n - 1) if n > 1 else 50.0) for k, x in zip(ks, r)}


def load_bars(hist_dir, sym):
    p = os.path.join(hist_dir, f"{sym}.json.gz")
    if not os.path.exists(p):
        return None
    b = json.load(gzip.open(p, "rt")).get("bars") or []
    # [date, close, adjClose, volume, high, low]
    return [x for x in b if x[1] and x[2]]


def month_ends(dates):
    return [i for i in range(len(dates) - 1) if dates[i][:7] != dates[i + 1][:7]]


def main(std_path, hist_dir, ind_path, out_path):
    std = json.load(open(std_path))
    ind = {k: v[1] for k, v in json.load(open(ind_path))["symbols"].items() if v[1]}

    # rows[(date)] -> list of dicts
    rows = defaultdict(list)
    for sym, filings in std.items():
        annual = [f for f in filings if f.get("ytdMonths") == 12 and f.get("broadcast") and f.get("netIncomeYtd") is not None]
        if not annual:
            continue
        shares_now = next((f["shares"] for f in reversed(filings) if f.get("shares")), None)
        if not shares_now:
            continue
        bars = load_bars(hist_dir, sym)
        if not bars or len(bars) < 80:
            continue
        dates = [b[0] for b in bars]
        for i in month_ends(dates):
            d = dates[i]
            # point-in-time: latest annual broadcast on or before the month-end (IST date)
            avail = [f for f in annual if f["broadcast"][:10] <= d]
            if not avail:
                continue
            f = avail[-1]
            if (dt.date.fromisoformat(d) - dt.date.fromisoformat(f["broadcast"][:10])).days > MAX_FILING_AGE_DAYS:
                continue
            close = bars[i][1]
            mcap = shares_now * close
            if mcap <= 0:
                continue
            window = bars[max(0, i - 62): i + 1]
            turnover = sorted((b[1] or 0) * (b[3] or 0) for b in window)
            liq = turnover[len(turnover) // 2] if turnover else 0
            # next month-end return (dividend-adjusted)
            nxt = next((j for j in month_ends(dates) if j > i), None)
            if nxt is None:
                continue
            fwd = bars[nxt][2] / bars[i][2] - 1
            ey = f["netIncomeYtd"] / mcap
            roe = f["netIncomeYtd"] / f["equity"] if f.get("equity") and f["equity"] > 0 else None
            nm = f["netIncomeYtd"] / f["revenueYtd"] if f.get("revenueYtd") and f["revenueYtd"] > 0 else None
            mom = bars[i - 21][2] / bars[i - 252][2] - 1 if i >= 252 and bars[i - 252][2] > 0 else None
            lowrisk = None
            if i >= 200:
                px = [b[2] for b in bars[max(0, i - 252): i + 1]]
                rets = [px[k] / px[k - 1] - 1 for k in range(1, len(px)) if px[k - 1] > 0]
                if len(rets) >= 199:
                    lowrisk = -st.pstdev(rets) * math.sqrt(252)
            fcfy = None
            if not f.get("bank") and f.get("cfoYtd") is not None:
                fcfy = (f["cfoYtd"] - (f.get("capexYtd") or 0)) / mcap
            rows[d].append({"s": sym, "ind": ind.get(sym), "ey": ey, "fcfy": fcfy, "roe": roe, "nm": nm,
                            "lowrisk": lowrisk, "mom": mom, "liq": liq, "fwd": fwd})

    COMPS = {"value": ("ey", "fcfy"), "ey": ("ey",), "fcfy": ("fcfy",),
             "quality": ("roe", "nm"), "roe": ("roe",), "nm": ("nm",), "lowrisk": ("lowrisk",)}

    def scores_for(cur, comps, within_sector=True):
        # Value: mean of within-sector percentiles of the requested components
        by_sec = defaultdict(list)
        for r in cur:
            by_sec[r["ind"] if r["ind"] else "_none"].append(r)
        sec_ok = {k for k, v in by_sec.items() if len(v) >= 5 and k != "_none"} if within_sector else set()
        score = {}
        parts = defaultdict(list)
        for comp in comps:
            for sec, members in by_sec.items():
                group = members if sec in sec_ok else None
                if group is None:
                    continue
                vals = [(r["s"], r[comp]) for r in group if r[comp] is not None]
                for k, p in pct_within(vals).items():
                    parts[k].append(p)
            # small or untagged sectors: rank against all eligible stocks
            rest = [r for r in cur if (r["ind"] if r["ind"] else "_none") not in sec_ok and r[comp] is not None]
            if rest:
                allv = [(r["s"], r[comp]) for r in cur if r[comp] is not None]
                pall = pct_within(allv)
                for r in rest:
                    parts[r["s"]].append(pall[r["s"]])
        for k, ps in parts.items():
            score[k] = st.fmean(ps)
        return score

    def study(score_key, floor, months, within_sector=True):
        ics, tops, n_per = [], [], []
        for d in months:
            cur = [r for r in rows[d] if r["liq"] >= floor]
            if len(cur) < 30:
                continue
            score = scores_for(cur, COMPS[score_key], within_sector)
            sc = [(score[r["s"]], r["fwd"]) for r in cur if r["s"] in score]
            if len(sc) < 30:
                continue
            ic = spearman([a for a, b in sc], [b for a, b in sc])
            if ic is None:
                continue
            ics.append(ic)
            sc.sort(key=lambda x: -x[0])
            q = sc[: max(1, len(sc) // 5)]
            tops.append(st.fmean(b for a, b in q) - st.fmean(b for a, b in sc))
            n_per.append(len(sc))
        if len(ics) < 3:
            return {"months": len(ics)}
        sd = st.stdev(ics)
        t = st.fmean(ics) / sd * math.sqrt(len(ics)) if sd else 0
        tsd = st.stdev(tops) if len(tops) > 1 else 0
        return {"months": len(ics), "ic": round(st.fmean(ics), 4), "t": round(t, 2),
                "hit": round(sum(1 for x in ics if x > 0) / len(ics), 3),
                "topExcess": round(st.fmean(tops), 4),
                "topT": round(st.fmean(tops) / tsd * math.sqrt(len(tops)), 2) if tsd else None,
                "stocksPerMonth": round(st.fmean(n_per))}

    all_months = sorted(rows)
    design = [m for m in all_months if m <= DESIGN_END]
    test = [m for m in all_months if m > DESIGN_END]

    def verdict(s):
        if "ic" not in s:
            return "insufficient data"
        if s["ic"] > 0 and s["t"] >= 2.0 and s["topExcess"] > 0:
            return "holds up"
        if s["ic"] > 0:
            return "mixed"
        return "fails"

    out = {"months": {"first": all_months[0] if all_months else None, "last": all_months[-1] if all_months else None,
                      "design": len(design), "test": len(test)},
           "primary": {}, "diagnostics": {}}
    prim_design = study("value", LIQ_FLOORS[0], design)
    prim_test = study("value", LIQ_FLOORS[0], test)
    out["primary"] = {"design": prim_design, "test": prim_test, "verdict": verdict(prim_test)}
    for key in ("ey", "fcfy"):
        out["diagnostics"][key] = {"design": study(key, LIQ_FLOORS[0], design), "test": study(key, LIQ_FLOORS[0], test)}
    out["diagnostics"]["value_5cr"] = {"design": study("value", LIQ_FLOORS[1], design), "test": study("value", LIQ_FLOORS[1], test)}
    def portfolio(floor, months, top=20, rt_cost=0.004):
        """Value + momentum top-N, equal weight, monthly; returns per-month (port, bench)."""
        out_, held = [], None
        for d in months:
            cur = [r for r in rows[d] if r["liq"] >= floor]
            if len(cur) < 50:
                continue
            val = scores_for(cur, COMPS["value"], True)
            elig = [r for r in cur if r["s"] in val and r["mom"] is not None]
            if len(elig) < 50:
                continue
            pv = pct_within([(r["s"], val[r["s"]]) for r in elig])
            pm = pct_within([(r["s"], r["mom"]) for r in elig])
            ranked = sorted(elig, key=lambda r: -(pv[r["s"]] + pm[r["s"]]) / 2)
            picks = [r["s"] for r in ranked[:top]]
            fwd = {r["s"]: r["fwd"] for r in elig}
            gross = st.fmean(fwd[s_] for s_ in picks)
            cost = rt_cost / 2 if held is None else rt_cost * len(set(picks) - set(held)) / top
            out_.append({"d": d, "port": gross - cost, "bench": st.fmean(r["fwd"] for r in elig), "n": len(elig)})
            held = picks
        return out_

    def summarise_port(ms):
        if len(ms) < 3:
            return {"months": len(ms)}
        comp = lambda xs: math.prod(1 + x for x in xs) - 1
        ex = [m["port"] - m["bench"] for m in ms]
        sd = st.stdev(ex)
        return {"months": len(ms), "from": ms[0]["d"], "to": ms[-1]["d"], "total": round(comp([m["port"] for m in ms]), 4),
                "bench": round(comp([m["bench"] for m in ms]), 4), "meanExcess": round(st.fmean(ex), 5),
                "t": round(st.fmean(ex) / sd * math.sqrt(len(ex)), 2) if sd else None,
                "hit": round(sum(1 for x in ex if x > 0) / len(ex), 3), "eligiblePerMonth": round(st.fmean(m["n"] for m in ms))}

    if os.environ.get("T11"):
        res = {}
        per = {}
        for floor, name in ((1e7, "1cr"), (2e7, "2cr"), (5e7, "5cr")):
            whole = portfolio(floor, all_months)
            per[name] = {m["d"]: m for m in whole}
            res[name] = {"design": summarise_port([m for m in whole if m["d"] <= DESIGN_END]),
                         "test": summarise_port([m for m in whole if m["d"] > DESIGN_END])}
        common = sorted(set(per["1cr"]) & set(per["5cr"]))
        diff = [(per["1cr"][d]["port"] - per["1cr"][d]["bench"]) - (per["5cr"][d]["port"] - per["5cr"][d]["bench"])
                for d in common if d > DESIGN_END]
        se = st.stdev(diff) / math.sqrt(len(diff)) if len(diff) > 2 else None
        res["rule"] = {"meanDiffExcess_1cr_minus_5cr": round(st.fmean(diff), 5) if diff else None,
                       "se": round(se, 5) if se else None, "months": len(diff),
                       "verdict": ("floor matters" if diff and se and st.fmean(diff) > 2 * se else "no detectable difference")}
        out = {"months": out["months"], "portfolio": res}
        json.dump(out, open(out_path, "w"), indent=1)
        print(json.dumps(out, indent=1))
        return

    if os.environ.get("T9"):
        out = {"months": out["months"], "primary": {}, "diagnostics": {}}
        for key in ("quality", "lowrisk"):
            d_, t_ = study(key, LIQ_FLOORS[0], design), study(key, LIQ_FLOORS[0], test)
            out["primary"][key] = {"design": d_, "test": t_, "verdict": verdict(t_)}
        for key in ("roe", "nm"):
            out["diagnostics"][key] = {"design": study(key, LIQ_FLOORS[0], design), "test": study(key, LIQ_FLOORS[0], test)}
        for key in ("quality", "lowrisk"):
            out["diagnostics"][key + "_marketwide"] = {"design": study(key, LIQ_FLOORS[0], design, False),
                                                       "test": study(key, LIQ_FLOORS[0], test, False)}
    json.dump(out, open(out_path, "w"), indent=1)
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:5])
