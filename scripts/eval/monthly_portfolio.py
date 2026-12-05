#!/usr/bin/env python3
"""
Monthly publication for the Algo factor portfolio and the factor profile.

  python3 scripts/eval/monthly_portfolio.py rows_all.json data_dir/

Writes, into data_dir/data/portfolio/:
  schedule.json          the strategy's picks, month by month:
                           replay   - months before the forward test, from the
                                      point-in-time replay (with net returns)
                           forward  - one entry per month-end from FORWARD_START,
                                      appended once and never rewritten, stamped
                                      with when it was published
  factor-reference.json  fresh percentile breakpoints for the Stock Analysis
                         factor profile; the evidence block is copied unchanged
                         from the frozen study (src/analysis/factor-reference.json)

The rules are the ones fixed in docs/score-redesign-plan.md: stocks trading at
least Rs 5 cr/day, rank by the mean of value-within-sector and momentum
percentiles, hold the top 20 equally weighted.
"""
import datetime as dt, json, os, sys
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import factor_study as fs
import portfolio_study as ps
import build_factor_reference as bfr

FORWARD_START = "2026-11-30"   # first month-end of the live forward test

# Shadow forward tests (autopilot T15, docs/score-redesign-plan.md, 3 Dec 2026):
# the same rule at lower liquidity floors, published append-only from the
# January rebalance. Not shown in the app and not traded by the live bot; they
# exist so a decision on the floor can rest on real out-of-sample months.
# floor (Rs cr/day), file, first month-end, shown in the app
# The Rs 2 cr run became a live second bot on 5 Dec 2026 (T41, pre-registered in
# score-redesign-plan.md): its first month is the 2026-11-30 ranking.
SHADOWS = ((1, "schedule-1cr.json", "2026-12-31", False), (2, "schedule-2cr.json", "2026-11-30", True))
SHADOW_START = "2026-12-31"


def publish_shadow(rows_all, out, floor_cr, fname, start=SHADOW_START, live=False):
    import copy
    rows = [copy.copy(r) for r in rows_all if (r.get("liq") or 0) >= floor_cr]
    fs.build(rows)
    for r in rows:
        v, m = r.get("C1_sn"), r.get("p_mom")
        r["B"] = (v + m) / 2 if v is not None and m is not None else None
    latest = max(r["d"] for r in rows)
    path = os.path.join(out, fname)
    old = json.load(open(path)) if os.path.exists(path) else {}
    forward = old.get("forward", [])
    if latest >= start and (not forward or forward[-1]["asOf"] < latest):
        elig = sorted([r for r in rows if r["d"] == latest and r["B"] is not None], key=lambda r: -r["B"])
        if len(elig) < 100:
            print(f"shadow {fname}: only {len(elig)} ranked for {latest}; skipped")
            return
        forward.append({
            "asOf": latest, "published": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "eligible": len(elig),
            "picks": [{"s": r["s"], "score": round(r["B"], 1), "value": round(r["C1_sn"], 1),
                       "momentum": round(r["p_mom"], 1), "ind": r.get("ind")} for r in elig[:ps.N]],
        })
        print(f"shadow {fname}: published {latest} ({len(elig)} eligible)")
    else:
        print(f"shadow {fname}: nothing new for {latest}")
    json.dump({"strategy": f"value-momentum-top20-{floor_cr}cr" + ("" if live else " (shadow)"), "shadow": not live,
               "rules": {"top": ps.N, "minLiquidityCrPerDay": floor_cr, "costRoundTrip": ps.COST,
                         "rank": "mean of value-within-sector and 12-1 momentum percentiles",
                         "rebalance": "monthly; trades at the first close after the picks are published"},
               "forwardStart": start, "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
               "replay": [], "forward": forward}, open(path, "w"), indent=0)


def main(rows_path, data_dir):
    rows_all = json.load(open(rows_path))
    out = os.path.join(data_dir, "data", "portfolio")
    os.makedirs(out, exist_ok=True)

    # --- portfolio ranks (same filter and keys as portfolio_study)
    rows = [r for r in rows_all if (r.get("liq") or 0) >= ps.LIQ]
    fs.build(rows)
    for r in rows:
        v, m = r.get("C1_sn"), r.get("p_mom")
        r["B"] = (v + m) / 2 if v is not None and m is not None else None
    latest = max(r["d"] for r in rows)

    path = os.path.join(out, "schedule.json")
    old = json.load(open(path)) if os.path.exists(path) else {}
    forward = old.get("forward", [])

    replay = [m for m in ps.run([r for r in rows if r["d"] < FORWARD_START], "B")]
    # A published month is final, with one exception: REPLACE_ASOF=<date> re-ranks
    # that month if no trade has happened yet, keeping the old list on record.
    # Used once, for 2026-11-30, whose ranking ran before NSE sector tags existed.
    replace = os.environ.get("REPLACE_ASOF")
    revisions = old.get("revisions", [])
    if replace and forward and forward[-1]["asOf"] == replace == latest:
        gone = forward.pop()
        revisions.append({"asOf": replace, "replacedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                          "reason": os.environ.get("REPLACE_REASON", ""), "previous": gone})
    if latest >= FORWARD_START and (not forward or forward[-1]["asOf"] < latest):
        elig = sorted([r for r in rows if r["d"] == latest and r["B"] is not None], key=lambda r: -r["B"])
        # Never publish a broken month: on 1 Dec 2026 Yahoo's market-cap series
        # came back empty, every value score was missing and the list was empty.
        if len(elig) < 100:
            raise SystemExit(f"only {len(elig)} stocks could be ranked for {latest}; refusing to publish")
        # A sudden drop in rankable stocks is a data problem, not a market event.
        prior = [m["eligible"] for m in forward] + [r["previous"]["eligible"] for r in revisions
                                                    if r["previous"].get("eligible", 0) >= 800]
        if prior and len(elig) < 0.85 * max(prior[-3:]):
            raise SystemExit(f"only {len(elig)} stocks ranked for {latest} vs {max(prior[-3:])} before; refusing to publish")
        forward.append({
            "asOf": latest,
            "published": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "eligible": len(elig),
            "picks": [{"s": r["s"], "score": round(r["B"], 1), "value": round(r["C1_sn"], 1),
                       "momentum": round(r["p_mom"], 1), "ind": r.get("ind")} for r in elig[:ps.N]],
        })
        print(f"published picks for {latest}: {', '.join(p['s'] for p in forward[-1]['picks'])}")
    else:
        print(f"latest month-end {latest}: nothing new to publish (forward has {len(forward)} months)")

    cur = sorted([r for r in rows if r["d"] == latest and r["B"] is not None], key=lambda r: -r["B"])
    latest_ranking = {"asOf": latest, "eligible": len(cur),
                      "picks": [{"s": r["s"], "score": round(r["B"], 1), "value": round(r["C1_sn"], 1),
                                 "momentum": round(r["p_mom"], 1), "ind": r.get("ind")} for r in cur[:ps.N]]}

    json.dump({
        "strategy": "value-momentum-top20",
        "rules": {"top": ps.N, "minLiquidityCrPerDay": ps.LIQ, "costRoundTrip": ps.COST,
                  "rank": "mean of value-within-sector and 12-1 momentum percentiles",
                  "rebalance": "monthly; trades at the first close after the picks are published"},
        "forwardStart": FORWARD_START,
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "replay": [{"asOf": m["d"], "picks": m["picks"], "ret": round(m["ret"], 5), "bench": round(m["bench"], 5),
                    "turnover": round(m["turnover"], 3)} for m in replay],
        "forward": forward,
        "revisions": revisions,
        # The newest month-end's ranking, published or not: a preview only.
        "latestRanking": latest_ranking,
    }, open(path, "w"), indent=0)

    # --- fresh percentile reference, frozen evidence
    tmp = os.path.join(out, "_ref.json")
    with_ret = [r for r in rows_all if r.get("r1") is not None and r.get("r3") is not None]
    json.dump(with_ret, open(tmp + ".ret", "w"))
    bfr.main(rows_path, tmp + ".ret", tmp)
    ref = json.load(open(tmp))
    frozen = json.load(open("src/analysis/factor-reference.json"))
    ref["evidence"], ref["periods"] = frozen["evidence"], frozen["periods"]
    json.dump(ref, open(os.path.join(out, "factor-reference.json"), "w"), separators=(",", ":"))
    os.remove(tmp); os.remove(tmp + ".ret")

    # --- shadow floors: never allowed to block the live publication above
    for floor_cr, fname, start, live in SHADOWS:
        try:
            publish_shadow(rows_all, out, floor_cr, fname, start, live)
        except Exception as e:  # noqa: BLE001
            print(f"shadow {fname} failed: {e}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
