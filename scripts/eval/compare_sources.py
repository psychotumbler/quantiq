#!/usr/bin/env python3
"""
How often does Yahoo disagree with companies' own NSE filings?

  python3 scripts/eval/compare_sources.py nse_std.json yahoo_history_dir/

For each company and fiscal year ending in March, compares Yahoo's annual
net income, revenue and stockholders' equity with the NSE filing.
"""
import glob, gzip, json, os, statistics as st, sys
from collections import Counter, defaultdict

PAIRS = [("netIncome", "annualNetIncome", "netIncomeYtd"),
         ("revenue", "annualTotalRevenue", "revenueYtd"),
         ("equity", "annualStockholdersEquity", "equity")]


def main(std_path, ydir):
    nse = json.load(open(std_path))
    out = defaultdict(list)
    for p in glob.glob(os.path.join(ydir, "*.json.gz")):
        sym = os.path.basename(p)[:-8]
        filings = {f["periodEnd"]: f for f in nse.get(sym, []) if f["ytdMonths"] == 12}
        if not filings:
            continue
        y = json.load(gzip.open(p, "rt")).get("series") or {}
        for name, ytag, ntag in PAIRS:
            for d, yv in y.get(ytag, []):
                f = filings.get(d)
                if not f or f.get(ntag) in (None, 0) or yv in (None, 0):
                    continue
                nv = f[ntag]
                rel = abs(yv - nv) / abs(nv)
                out[name].append({"s": sym, "fy": d[:4], "yahoo": yv, "nse": nv, "rel": rel,
                                  "bank": f["bank"], "cons": f["consolidated"], "sign": (yv > 0) != (nv > 0)})
    report = {}
    for name, rows in out.items():
        n = len(rows)
        b = lambda t: sum(r["rel"] > t for r in rows)
        report[name] = {"pairs": n, "companies": len({r["s"] for r in rows}),
                        "within1": 1 - b(0.01) / n, "over5": b(0.05) / n, "over25": b(0.25) / n,
                        "signFlip": sum(r["sign"] for r in rows) / n,
                        "worst": sorted(rows, key=lambda r: -r["rel"])[:8]}
        print(f"{name:10s} {n:5d} company-years ({report[name]['companies']} cos): agree within 1% {100*report[name]['within1']:.1f}% | "
              f">5% off {100*report[name]['over5']:.1f}% | >25% off {100*report[name]['over25']:.1f}% | sign differs {100*report[name]['signFlip']:.1f}%")
    return report, out


if __name__ == "__main__":
    rep, out = main(sys.argv[1], sys.argv[2])
    json.dump({k: [r for r in v if r["rel"] > 0.05] for k, v in out.items()}, open("mismatches.json", "w"))
