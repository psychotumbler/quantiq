#!/usr/bin/env python3
"""
Builds src/analysis/factor-reference.json, what the app ranks a stock against.

  python3 scripts/eval/build_factor_reference.py rows_all.json rows_with_returns.json out.json

- Percentile breakpoints (every 5th percentile) from the latest month-end,
  among stocks trading >= Rs 1 cr/day: market-wide for momentum, volatility and
  quality; per industry (>= 5 stocks) for the two value inputs.
- Each factor's backtest record, design period and test period, from
  factor_study.py, plus the evidence level by the rule written in the plan.
"""
import json, sys, statistics as st
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import factor_study as fs

Q = list(range(0, 101, 5))


def quantiles(xs):
    xs = sorted(x for x in xs if x is not None)
    if len(xs) < 5:
        return None
    return [xs[min(len(xs) - 1, round(q / 100 * (len(xs) - 1)))] for q in Q]


def level(d, t):
    if d["ic1"] <= 0 or t["ic1"] <= 0:
        return "none"
    if d["t1"] >= 2 and t["t1"] >= 2:
        return "held up"
    if d["t1"] >= 2 or t["t1"] >= 2:
        return "mixed"
    return "weak"


def main(all_path, ret_path, out):
    rows = [r for r in json.load(open(all_path)) if (r.get("liq") or 0) >= 1]
    last = max(r["d"] for r in rows)
    cur = [r for r in rows if r["d"] == last]
    for r in cur:
        x = r["x"]; pe = x.get("pe")
        r["ey"] = (1 / pe if pe and pe > 0 else -1.0) if pe is not None else None
    market = {
        "ey": quantiles([r["ey"] for r in cur]), "fcfy": quantiles([r["x"].get("fcfy") for r in cur]),
        "vol": quantiles([r["x"].get("vol") for r in cur]), "mom12": quantiles([r["x"].get("mom12") for r in cur]),
        "nm": quantiles([r["x"].get("nm") for r in cur]), "roe": quantiles([r["x"].get("roe") for r in cur]),
    }
    industry = {}
    for ind in sorted({r["ind"] for r in cur if r.get("ind")}):
        grp = [r for r in cur if r.get("ind") == ind]
        if len(grp) >= 5:
            industry[ind] = {"n": len(grp), "ey": quantiles([r["ey"] for r in grp]),
                             "fcfy": quantiles([r["x"].get("fcfy") for r in grp])}

    rr = [r for r in json.load(open(ret_path)) if (r.get("liq") or 0) >= 1]
    fs.build(rr)
    design = [r for r in rr if r["d"] <= fs.SPLIT]; test = [r for r in rr if r["d"] > fs.SPLIT]
    keys = {"value": "C1_sn", "momentum": "f_mom", "lowRisk": "f_lowrisk", "quality": "f_qual"}
    evidence = {}
    for name, k in keys.items():
        d, t = fs.study(design, k), fs.study(test, k)
        pick = lambda s: {kk: round(s[kk], 4) for kk in ("months", "ic1", "t1", "hit", "top", "top_t")}
        evidence[name] = {"design": pick(d), "test": pick(t), "level": level(d, t)}

    universe = json.load(open("src/nlp/eval/fixtures/universe.json"))
    json.dump({
        "asOf": last, "stocks": len(cur), "liquidityFloorCrPerDay": 1,
        "percentiles": Q, "market": market, "industry": industry,
        # Every ranked stock's industry (the replay's, which includes NSE's
        # classification for stocks outside the Nifty 500), then the fixture.
        "symbolIndustry": {**{r[0]: r[2] for r in universe if r[3] == "IN" and r[2]},
                           **{r["s"]: r["ind"] for r in cur if r.get("ind")}},
        "evidence": evidence,
        "periods": {"design": [min(r["d"] for r in design), fs.SPLIT], "test": [min(r["d"] for r in test), max(r["d"] for r in test)]},
    }, open(out, "w"), separators=(",", ":"))
    print(last, len(cur), "stocks;", len(industry), "industries;", {k: v["level"] for k, v in evidence.items()})


if __name__ == "__main__":
    main(*sys.argv[1:4])
