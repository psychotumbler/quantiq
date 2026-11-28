#!/usr/bin/env python3
"""
Price-data audit: Yahoo (what QuantIQ uses) vs NSE's official bhavcopy.

  python3 scripts/eval/price_audit.py yahoo_dir/ bhav_dir/   (PART=yahoo and PART=bhav)

Checks
  1. Close match     Yahoo unadjusted close vs NSE ClsPric, same symbol, same day.
  2. Coverage        how many NSE EQ-series stocks Yahoo has a bar for that day.
  3. Adjustment      days where the adjusted series jumps >35% in a day with no
                     split/bonus event recorded - the classic missed-adjustment bug.
"""
import csv, datetime as dt, glob, gzip, io, json, os, statistics as st, sys

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def yahoo(pdir):
    """Bars as the app serves them: [{date, close, adjClose, ...}]."""
    out = {}
    for p in glob.glob(os.path.join(pdir, "*.NS.json")):
        sym = os.path.basename(p)[:-8]
        by = {dt.date.fromisoformat(b["date"]): (b.get("close"), b.get("adjClose")) for b in json.load(open(p))}
        out[sym] = (by, {})
    return out


def main(pdir, bdir):
    Y = yahoo(pdir)
    diffs, big, miss, matched, nse_rows = [], [], 0, 0, 0
    for f in sorted(glob.glob(os.path.join(bdir, "2*.csv.gz"))):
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

    # Adjusted-series check: on each NSE day, Yahoo's adjusted return should
    # match NSE's close/prev-close return (NSE adjusts prev close on split and
    # bonus ex-dates). A big gap means a corporate action Yahoo handled wrong.
    nse_ret = {}
    for f in sorted(glob.glob(os.path.join(bdir, "2*.csv.gz"))):
        day = dt.datetime.strptime(os.path.basename(f)[:8], "%Y%m%d").date()
        for row in csv.DictReader(io.StringIO(gzip.open(f, "rt").read())):
            if row.get("SctySrs") == "EQ" and row["TckrSymb"] in Y:
                try:
                    nse_ret[(row["TckrSymb"], day)] = float(row["ClsPric"]) / float(row["PrvsClsgPric"]) - 1
                except (ValueError, ZeroDivisionError):
                    pass
    jumps, compared = [], 0
    for sym, (by, _) in Y.items():
        days = sorted(k for k, v in by.items() if v[1])
        for a, b in zip(days, days[1:]):
            n = nse_ret.get((sym, b))
            if n is None:
                continue
            compared += 1
            y = by[b][1] / by[a][1] - 1
            if abs(y - n) > 0.05:
                jumps.append((sym, str(b), f"yahoo {100*y:+.1f}%", f"nse {100*n:+.1f}%"))
    print(f"bhav files: {len(glob.glob(os.path.join(bdir, '2*.csv.gz')))}  yahoo symbols: {len(Y)}")
    print(f"NSE EQ rows for universe symbols: {nse_rows}")
    print(f"  Yahoo bar present: {matched} ({100*matched/max(1,nse_rows):.1f}%), missing: {miss}")
    if diffs:
        s = sorted(diffs)
        print(f"  close |diff|: median {100*st.median(s):.3f}%  p99 {100*s[int(.99*len(s))]:.2f}%  "
              f">0.5%: {len(big)} ({100*len(big)/len(s):.2f}%)  >5%: {sum(d>0.05 for d in s)}")
    for b in big[:15]:
        print("   ", b)
    print(f"daily adjusted returns compared with NSE: {compared}; off by >5 points: {len(jumps)} across {len({j[0] for j in jumps})} symbols")
    for j in jumps[:15]:
        print("   ", j)
    return {"rows": nse_rows, "matched": matched, "missing": miss, "big": big, "jumps": jumps}


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
