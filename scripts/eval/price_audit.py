#!/usr/bin/env python3
"""
Price-data audit: Yahoo (what QuantIQ uses) vs NSE's official bhavcopy.

  python3 scripts/eval/price_audit.py prices_dir/ bhav_dir/

Checks
  1. Close match     Yahoo unadjusted close vs NSE ClsPric, same symbol, same day.
  2. Coverage        how many NSE EQ-series stocks Yahoo has a bar for that day.
  3. Adjustment      days where the adjusted series jumps >35% in a day with no
                     split/bonus event recorded - the classic missed-adjustment bug.
"""
import csv, datetime as dt, glob, gzip, io, json, os, statistics as st, sys

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def yahoo(pdir):
    out = {}
    for p in glob.glob(os.path.join(pdir, "*.NS.json")):
        d = json.load(open(p))
        sym = d["symbol"][:-3]
        by = {}
        for i, ts in enumerate(d.get("t") or []):
            c = (d.get("c") or [None])[i] if i < len(d.get("c") or []) else None
            a = (d.get("adj") or [None])[i] if d.get("adj") and i < len(d["adj"]) else None
            by[dt.datetime.fromtimestamp(ts, IST).date()] = (c, a)
        out[sym] = (by, d.get("events") or {})
    return out


def main(pdir, bdir):
    Y = yahoo(pdir)
    diffs, big, miss, matched, nse_rows = [], [], 0, 0, 0
    for f in sorted(glob.glob(os.path.join(bdir, "*.csv.gz"))):
        day = dt.datetime.strptime(os.path.basename(f)[:8], "%Y%m%d").date()
        for row in csv.DictReader(io.StringIO(gzip.open(f, "rt").read())):
            if row.get("SctySrs") != "EQ":
                continue
            sym = row["TckrSymb"]
            if sym not in Y:
                continue
            nse_rows += 1
            bar = Y[sym][0].get(day)
            if not bar or bar[0] is None:
                miss += 1
                continue
            nse = float(row["ClsPric"])
            d = abs(bar[0] / nse - 1)
            diffs.append(d); matched += 1
            if d > 0.005:
                big.append((str(day), sym, nse, round(bar[0], 2), f"{100*d:.2f}%"))

    # unexplained jumps in the adjusted series
    jumps = []
    for sym, (by, ev) in Y.items():
        days = sorted(k for k, v in by.items() if v[1])
        split_days = {dt.datetime.fromtimestamp(int(k), IST).date() for k in (ev.get("splits") or {})}
        for a, b in zip(days, days[1:]):
            r = by[b][1] / by[a][1] - 1
            if abs(r) > 0.35 and b not in split_days:
                jumps.append((sym, str(b), f"{100*r:+.0f}%"))

    print(f"bhav files: {len(glob.glob(os.path.join(bdir, '*.csv.gz')))}  yahoo symbols: {len(Y)}")
    print(f"NSE EQ rows for universe symbols: {nse_rows}")
    print(f"  Yahoo bar present: {matched} ({100*matched/max(1,nse_rows):.1f}%), missing: {miss}")
    if diffs:
        s = sorted(diffs)
        print(f"  close |diff|: median {100*st.median(s):.3f}%  p99 {100*s[int(.99*len(s))]:.2f}%  "
              f">0.5%: {len(big)} ({100*len(big)/len(s):.2f}%)  >5%: {sum(d>0.05 for d in s)}")
    for b in big[:15]:
        print("   ", b)
    print(f"adjusted-series jumps >35% with no recorded split: {len(jumps)} across {len({j[0] for j in jumps})} symbols")
    for j in jumps[:15]:
        print("   ", j)
    return {"rows": nse_rows, "matched": matched, "missing": miss, "big": big, "jumps": jumps}


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
