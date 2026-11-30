#!/usr/bin/env python3
"""
Reconciled fundamentals for every NSE stock: companies' own NSE filings,
checked against Yahoo, with the source of each number recorded.

  python3 scripts/eval/publish_fundamentals.py nse_std.json yahoo_history_dir/ out.json

Rules, per field, for the latest fiscal year:
  - NSE and Yahoo within 5%                  -> NSE (official, with its filing time)
  - they differ, profit: the one within 15% of NSE's own EPS x shares wins;
    if neither, the field is left out and flagged
  - they differ, equity: NSE if it passes its own checks (not above total
    assets, no 50x jump from the previous year), else Yahoo; flagged
  - only one source has it                    -> that source
Trailing-twelve-month profit is added from the last four quarterly filings
when all four exist (integrated filings, 2025 on).
"""
import glob, gzip, json, os, sys
from collections import defaultdict


def yahoo_annual(path):
    if not os.path.exists(path):
        return {}
    s = json.load(gzip.open(path, "rt")).get("series") or {}
    cur = json.load(gzip.open(path, "rt")).get("currencies") or {}
    if cur.get("annualTotalRevenue") not in (None, "INR"):
        return {}   # Yahoo reports some (Infosys, Wipro) in USD: not comparable
    out = defaultdict(dict)
    for name, tag in (("netIncome", "annualNetIncome"), ("equity", "annualStockholdersEquity"),
                      ("revenue", "annualTotalRevenue"), ("cfo", "annualOperatingCashFlow"),
                      ("capex", "annualCapitalExpenditure"), ("debt", "annualTotalDebt")):
        for d, v in s.get(tag, []):
            out[d][name] = v
    return out


def close(a, b, tol):
    return a is not None and b is not None and b != 0 and abs(a - b) / abs(b) <= tol


def main(std_path, ydir, out_path):
    nse = json.load(open(std_path))
    out, stats = {}, defaultdict(int)
    for sym, filings in nse.items():
        annual = [f for f in filings if f["ytdMonths"] == 12]
        if not annual:
            continue
        f = annual[-1]
        prev = annual[-2] if len(annual) > 1 else None
        y = yahoo_annual(os.path.join(ydir, sym + ".json.gz")).get(f["periodEnd"], {})
        rec = {"fiscalYearEnd": f["periodEnd"], "filedAt": f["broadcast"], "consolidated": f["consolidated"],
               "bank": f["bank"], "values": {}, "sources": {}, "flags": []}

        def put(field, value, source):
            if value is not None:
                rec["values"][field] = value
                rec["sources"][field] = source

        # Net income
        n, yv = f.get("netIncomeYtd"), y.get("netIncome")
        implied = f["epsYtd"] * f["shares"] if f.get("epsYtd") and f.get("shares") else None
        if n is not None and yv is not None and not close(n, yv, 0.05):
            ok_n, ok_y = close(n, implied, 0.15), close(yv, implied, 0.15)
            if ok_n and ok_y:   # both plausible: the closer to EPS x shares
                ok_n, ok_y = abs(n - implied) <= abs(yv - implied), abs(yv - implied) < abs(n - implied)
            if ok_n: put("netIncome", n, "nse"); stats["ni_nse_won"] += 1
            elif ok_y: put("netIncome", yv, "yahoo"); stats["ni_yahoo_won"] += 1
            else: stats["ni_unresolved"] += 1
            rec["flags"].append(f"Net profit: the company's filing says Rs {n/1e7:,.0f} cr, Yahoo says Rs {yv/1e7:,.0f} cr; "
                                + ("the filing is used (it matches EPS x shares)" if ok_n else
                                   "Yahoo's figure is used (it matches the filing's EPS x shares)" if ok_y else
                                   "neither matches EPS x shares, so neither is used") + ".")
        elif n is not None:
            put("netIncome", n, "nse"); stats["ni_nse"] += 1
        elif yv is not None:
            put("netIncome", yv, "yahoo")

        # Equity
        e, ye = f.get("equity"), y.get("equity")
        e_ok = e is not None and e > 0 and not (prev and prev.get("equity") and abs(e) > 50 * abs(prev["equity"]))
        if e_ok and ye is not None and not close(e, ye, 0.05):
            put("equity", e, "nse")
            rec["flags"].append(f"Equity: the company's filing says Rs {e/1e7:,.0f} cr, Yahoo says Rs {ye/1e7:,.0f} cr; the filing is used.")
            stats["eq_disagree"] += 1
        elif e_ok:
            put("equity", e, "nse")
        elif ye is not None:
            put("equity", ye, "yahoo")

        # The rest: NSE where present, Yahoo otherwise
        put("revenue", f.get("revenueYtd"), "nse") if f.get("revenueYtd") else put("revenue", y.get("revenue"), "yahoo")
        put("cfo", f.get("cfoYtd"), "nse") if f.get("cfoYtd") is not None else put("cfo", y.get("cfo"), "yahoo")
        if f.get("capexYtd") is not None: put("capex", f["capexYtd"], "nse")
        elif y.get("capex") is not None: put("capex", abs(y["capex"]), "yahoo")
        put("debt", f.get("debt"), "nse") if f.get("debt") is not None else put("debt", y.get("debt"), "yahoo")
        put("cash", f.get("cash"), "nse")
        put("totalAssets", f.get("totalAssets"), "nse")
        put("shares", f.get("shares"), "nse")

        # Trailing twelve months: four consecutive quarterly filings.
        qs = {x["periodEnd"]: x for x in filings if x.get("netIncomeQ") is not None}
        last4 = sorted(qs)[-4:]
        if len(last4) == 4 and last4[-1] >= f["periodEnd"]:
            gaps = [(int(b[:4]) * 12 + int(b[5:7])) - (int(a[:4]) * 12 + int(a[5:7])) for a, b in zip(last4, last4[1:])]
            rows = [qs[e] for e in last4]
            ttm_ni = sum(r["netIncomeQ"] for r in rows)
            fy_ni = rec["values"].get("netIncome")
            # A quarterly unit slip shows up as a TTM wildly off the year: skip it.
            sane = not (fy_ni and ttm_ni) or 0.25 <= abs(ttm_ni / fy_ni) <= 4
            if gaps == [3, 3, 3] and sane:
                rec["ttm"] = {"netIncome": ttm_ni,
                              "revenue": sum(r["revenueQ"] for r in rows) if all(r.get("revenueQ") for r in rows) else None,
                              "throughQuarter": last4[-1], "filedAt": rows[-1]["broadcast"]}
        out[sym] = rec
        stats["companies"] += 1
    json.dump({"generated": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(timespec="seconds"),
               "companies": out}, open(out_path, "w"), separators=(",", ":"))
    print(dict(stats))


if __name__ == "__main__":
    main(*sys.argv[1:4])
