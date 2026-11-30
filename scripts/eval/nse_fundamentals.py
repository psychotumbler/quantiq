#!/usr/bin/env python3
"""
Standardise NSE results filings (scripts/backfill.py PART=nsefin) into one
set of fields per filing, comparable across banks and companies and across
the old (to 2024) and integrated (2025 on) filing formats.

Each filing's facts are keyed by context id: OneD = the quarter, FourD = the
year to date (the full year in a March filing), OneI = the balance sheet date.
Values are in rupees.

  python3 scripts/eval/nse_fundamentals.py nsefin_dir/ out.json   # whole universe
"""
import datetime as dt, glob, gzip, json, os, sys

MONTHS = {m: i for i, m in enumerate(["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"], 1)}


def parse_date(s):
    """'31-Mar-2024' / '31-MAR-2026' -> date."""
    d, m, y = s.split("-")
    return dt.date(int(y), MONTHS[m[:3].upper()], int(d))


def parse_broadcast(s):
    """'21-Apr-2024 15:58:36' (IST) -> ISO timestamp with offset."""
    try:
        d, t = s.split(" ")
        day = parse_date(d)
        return f"{day.isoformat()}T{t}+05:30"
    except Exception:
        return None


def first(facts, ctx, *tags):
    for t in tags:
        v = facts.get(t, {}).get(ctx)
        if v is not None:
            return v
    return None


def standardise(f):
    """One filing -> {periodEnd, months, broadcast, consolidated, bank, fields...}.
    'months' is the length of the FourD period: 12 for a full year."""
    if "facts" not in f or not f["facts"].get("facts"):
        return None
    facts, ctx = f["facts"]["facts"], f["facts"]["ctx"]
    end = parse_date(f["periodEnd"])
    # Year-to-date length: a March filing's FourD is the year (legacy filings
    # often put the quarter's dates on it, so trust the period end instead).
    months = {3: 12, 6: 3, 9: 6, 12: 9}[end.month] if end.month in (3, 6, 9, 12) else None
    bank = "InterestEarned" in facts or "Deposits" in facts or "Advances" in facts

    # A first-quarter filing has no separate year-to-date context: the quarter is the YTD.
    ytd_ctx = "FourD" if "FourD" in ctx or months != 3 else "OneD"
    ytd = lambda *t: first(facts, ytd_ctx, *t)
    qtr = lambda *t: first(facts, "OneD", *t)
    bal = lambda *t: first(facts, "OneI", *t)

    # Banks: "...AfterTaxesMinorityInterest..." is profit attributable to the
    # owners (ICICI FY25: Rs 51,029 cr, as published); ProfitLossForThePeriod
    # is before minority interest.
    ni_tags = (("ProfitLossAfterTaxesMinorityInterestAndShareOfProfitLossOfAssociates", "ProfitLossForThePeriod")
               if bank else ("ProfitOrLossAttributableToOwnersOfParent", "ProfitLossForPeriod"))
    total_tag = "ProfitLossForThePeriod" if bank else "ProfitLossForPeriod"

    def net_income(ctx_id):
        v = first(facts, ctx_id, *ni_tags)
        total = first(facts, ctx_id, total_tag)
        nci = first(facts, ctx_id, "ProfitOrLossAttributableToNonControllingInterests", "ProfitLossOfMinorityInterest") or 0
        # Filer slips: owners' line left at 0, or keyed in the wrong unit
        # (KAYNES FY23: Rs 58 lakh crore against a total of Rs 95 crore).
        if total is not None and (not v or abs(v) > 1.5 * abs(total) + 1e7):
            v = total - nci
        return v
    rev_tags = ("Income",) if bank else ("RevenueFromOperations", "Income")

    paid_up = ytd("PaidUpValueOfEquityShareCapital") or qtr("PaidUpValueOfEquityShareCapital") or bal("EquityShareCapital")
    face = ytd("FaceValueOfEquityShareCapital") or qtr("FaceValueOfEquityShareCapital")
    equity = bal("EquityAttributableToOwnersOfParent")
    if not equity and bal("Equity") is not None:
        equity = bal("Equity") - (bal("NonControllingInterest") or 0)
    if equity is None:
        rs = bal("ReservesAndSurplus", "OtherEquity")
        if rs is not None and paid_up is not None:
            equity = rs + paid_up
    if equity is None:
        rs = ytd("ReserveExcludingRevaluationReserves")
        if rs is not None and paid_up is not None and end.month == 3:
            equity = rs + paid_up

    # Equity cannot exceed total assets; a bigger figure is a unit slip
    # (AJOONI FY23 filed Rs 41 lakh crore).
    assets = bal("Assets")
    if equity is not None and assets and abs(equity) > assets * 1.01:
        equity = None

    debt = bal("Borrowings")
    if debt is None:
        cur, nonc = bal("BorrowingsCurrent"), bal("BorrowingsNoncurrent")
        if cur is not None or nonc is not None:
            debt = (cur or 0) + (nonc or 0)

    capex = None
    ppe, intang = ytd("PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"), ytd("PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities")
    if ppe is not None or intang is not None:
        capex = abs(ppe or 0) + abs(intang or 0)

    return {
        "periodEnd": end.isoformat(), "ytdMonths": months, "source": f["source"],
        "consolidated": f["consolidated"], "bank": bank, "broadcast": parse_broadcast(f.get("broadcast") or ""),
        "revenueQ": qtr(*rev_tags), "revenueYtd": ytd(*rev_tags),
        "netIncomeQ": net_income("OneD"), "netIncomeYtd": net_income(ytd_ctx),
        "equity": equity, "totalAssets": bal("Assets"), "debt": debt,
        "cash": bal("CashAndCashEquivalents", "CashAndBalancesWithReserveBankOfIndia"),
        "cfoYtd": ytd("CashFlowsFromUsedInOperatingActivities"), "capexYtd": capex,
        "interestYtd": ytd("FinanceCosts") if not bank else None,
        "epsYtd": ytd("BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations", "BasicEarningsPerShareAfterExtraordinaryItems"),
        "shares": paid_up / face if paid_up and face else None,
    }


def company(path):
    d = json.load(gzip.open(path, "rt"))
    rows = [r for r in (standardise(f) for f in d["filings"]) if r]
    rows.sort(key=lambda r: (r["periodEnd"], r["broadcast"] or ""))
    # one row per period end: prefer integrated over legacy duplicates, then the later broadcast
    by = {}
    for r in rows:
        by[r["periodEnd"]] = r
    return {"symbol": d["symbol"] + ".NS", "filings": list(by.values())}


if __name__ == "__main__":
    src, out = sys.argv[1], sys.argv[2]
    allc = [company(p) for p in sorted(glob.glob(os.path.join(src, "*.json.gz")))]
    json.dump({c["symbol"]: c["filings"] for c in allc}, open(out, "w"), separators=(",", ":"))
    print(f"{len(allc)} companies, {sum(len(c['filings']) for c in allc)} filings")
