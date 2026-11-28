#!/usr/bin/env python3
"""
Event study: did the stocks the engine flagged move, after the headline,
more than the market and more than on random days?

  python3 scripts/eval/event_study.py events.json prices_dir/ [report.json]

events.json  output of src/nlp/eval/backtest.test.ts
prices_dir   Yahoo daily files from scripts/backfill.py (PART=prices)

Timing rule (no look-ahead): an event "enters" at the close of the first NSE
session that ends (15:30 IST) at least 15 minutes after the headline's
timestamp. Everything measured from that close is something you could have
traded. The move from the previous close into that session is reported
separately as the "reaction" - visible, but not capturable.
"""
import bisect, datetime as dt, json, math, os, random, statistics as st, sys
from collections import defaultdict

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
HORIZONS = [1, 3, 5, 10]


def load_series(path):
    d = json.load(open(path))
    t, adj, close = d.get("t") or [], d.get("adj") or [], d.get("c") or []
    days, px = [], []
    for i, ts in enumerate(t):
        p = (adj[i] if adj and i < len(adj) else None) or (close[i] if i < len(close) else None)
        if p is None or p <= 0:
            continue
        day = dt.datetime.fromtimestamp(ts, IST).date()
        if days and days[-1] == day:
            px[-1] = p
            continue
        days.append(day); px.append(p)
    return days, px


def winsor(xs, p=0.01):
    if len(xs) < 20:
        return xs
    s = sorted(xs); lo, hi = s[int(p * len(s))], s[int((1 - p) * len(s)) - 1]
    return [min(max(x, lo), hi) for x in xs]


def summarise(xs, sign=None, boot=1000, seed=7):
    xs = [x for x in xs if x is not None and math.isfinite(x)]
    n = len(xs)
    if n < 2:
        return {"n": n}
    w = winsor(xs)
    m, sd = st.mean(w), st.stdev(w)
    rnd = random.Random(seed)
    means = sorted(st.mean(rnd.choices(w, k=n)) for _ in range(boot))
    out = {"n": n, "mean_pct": 100 * m, "median_pct": 100 * st.median(w), "t": m / (sd / math.sqrt(n)) if sd else 0,
           "ci95_pct": [100 * means[int(0.025 * boot)], 100 * means[int(0.975 * boot)]]}
    if sign:
        out["hit_rate"] = sum(1 for x in xs if x * sign > 0) / n
    return out


def main(ev_path, pdir, out_path=None):
    data = json.load(open(ev_path))
    series = {}
    def S(sym):
        if sym not in series:
            p = os.path.join(pdir, sym.replace("^", "_") + ".json")
            series[sym] = load_series(p) if os.path.exists(p) else ([], [])
        return series[sym]
    bdays, bpx = S("^CRSLDX")
    if len(bdays) < 50:
        bdays, bpx = S("^NSEI")
    bidx = {d: i for i, d in enumerate(bdays)}

    def bench(d0, d1):
        if d0 not in bidx or d1 not in bidx:
            return None
        return bpx[bidx[d1]] / bpx[bidx[d0]] - 1

    rows, skipped = [], defaultdict(int)
    last = {}
    for e in sorted(data["rows"], key=lambda r: r["t"]):
        if not e["symbol"].endswith(".NS"):
            skipped["not NSE"] += 1; continue
        days, px = S(e["symbol"])
        if len(days) < 30:
            skipped["no prices"] += 1; continue
        t = dt.datetime.fromisoformat(e["t"].replace("Z", "+00:00"))
        ist = t.astimezone(IST)
        cut = (ist + dt.timedelta(minutes=15))
        # first session whose 15:30 close is after the cut
        i = bisect.bisect_left(days, cut.date())
        if i < len(days) and days[i] == cut.date() and (cut.hour, cut.minute) > (15, 30):
            i += 1
        if i < 6 or i + max(HORIZONS) >= len(days):
            skipped["outside price window"] += 1; continue
        k = (e["symbol"], e["event"])
        if k in last and i - last[k] <= 5:
            skipped["repeat of same story"] += 1; continue
        last[k] = i
        r = dict(e)
        def ar(a, b):
            br = bench(days[a], days[b])
            return None if br is None else (px[b] / px[a] - 1) - br
        r["pre5"] = ar(i - 6, i - 1)
        r["reaction"] = ar(i - 1, i)
        for h in HORIZONS:
            r[f"post{h}"] = ar(i, i + h)
        # same stock, random day: the baseline the event has to beat
        rnd = random.Random(hash((e["symbol"], e["t"])) & 0xFFFFFFFF)
        j = rnd.randrange(6, len(days) - max(HORIZONS) - 1)
        r["ctrl_post5"] = ar(j, j + 5)
        r["ctrl_reaction"] = ar(j - 1, j)
        rows.append(r)

    def block(sel, sign=None):
        b = {"reaction": summarise([r["reaction"] for r in sel], sign),
             "pre5": summarise([r["pre5"] for r in sel], sign)}
        for h in HORIZONS:
            b[f"post{h}"] = summarise([r[f"post{h}"] for r in sel], sign)
        b["control_post5"] = summarise([r["ctrl_post5"] for r in sel], sign)
        b["control_reaction"] = summarise([r["ctrl_reaction"] for r in sel], sign)
        return b

    sgn = {"positive": 1, "negative": -1}
    report = {"headlines": data["total"], "unique": data["unique"], "company_events_raw": len(data["rows"]),
              "events_studied": len(rows), "skipped": dict(skipped),
              "date_range": [min(r["t"] for r in rows)[:10], max(r["t"] for r in rows)[:10]] if rows else None,
              "by_polarity": {}, "by_event": {}, "by_materiality": {}}
    for pol in ("positive", "negative", "mixed", "neutral"):
        sel = [r for r in rows if r["polarity"] == pol]
        if sel:
            report["by_polarity"][pol] = block(sel, sgn.get(pol))
    for ev in sorted({r["event"] for r in rows}):
        sel = [r for r in rows if r["event"] == ev]
        if len(sel) >= 15:
            report["by_event"][ev] = block(sel, sgn.get(sel[0]["polarity"]))
    # materiality terciles within directional events, measured in the direction of the call
    dirn = [r for r in rows if r["polarity"] in sgn]
    if len(dirn) >= 30:
        cuts = sorted(r["materiality"] for r in dirn)
        q1, q2 = cuts[len(cuts) // 3], cuts[2 * len(cuts) // 3]
        for name, f in (("low", lambda m: m <= q1), ("mid", lambda m: q1 < m <= q2), ("high", lambda m: m > q2)):
            sel = [dict(r, **{k: (r[k] * sgn[r["polarity"]] if r[k] is not None else None)
                              for k in ["reaction", "pre5", "ctrl_post5", "ctrl_reaction"] + [f"post{h}" for h in HORIZONS]})
                   for r in dirn if f(r["materiality"])]
            report["by_materiality"][name] = {"materiality_range": [min(r["materiality"] for r in sel), max(r["materiality"] for r in sel)],
                                              **block(sel, 1)}
    if out_path:
        json.dump(report, open(out_path, "w"), indent=1)
        json.dump(rows, open(out_path.replace(".json", "_rows.json"), "w"))
    return report


if __name__ == "__main__":
    rep = main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    print(json.dumps({k: rep[k] for k in ("headlines", "unique", "company_events_raw", "events_studied", "skipped", "date_range")}, indent=1))
    fmt = lambda b: f"n={b['n']:4d} mean {b['mean_pct']:+6.2f}% t={b['t']:+5.2f} hit {b.get('hit_rate', float('nan')):.0%}" if b.get("n", 0) >= 2 else "n<2"
    for sec in ("by_polarity", "by_event", "by_materiality"):
        print(f"\n== {sec}")
        for k, b in rep[sec].items():
            print(f"{k:14s} reaction {fmt(b['reaction'])} | post5 {fmt(b['post5'])} | ctrl5 {fmt(b['control_post5'])}")
