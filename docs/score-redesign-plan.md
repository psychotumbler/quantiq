# Stock score redesign: plan fixed before looking at design-period results

Written 2026-11-29, before running any candidate below.

**Data:** replay of 2,130 NSE stocks, month-ends Dec 2022 to Jul 2026, liquidity at least
Rs 1 crore a day. Statements only after a 90-day filing lag.

**Split:**
- Design period: month-ends up to 2024-12-31. Every choice is made here.
- Test period: 2025-01 to 2026-07. Run once, at the end, for the chosen design and the
  current score. It is not used to adjust anything.

**Honesty note:** an earlier run of the current score over the full period (design and
test together) showed that P/E, FCF yield and low volatility carried its signal. That
informed this shortlist. The candidates are still the standard, well-documented equity
factors (value, low risk, momentum, quality), which would be on any shortlist anyway.

**Factors** (each a percentile, 0-100, among that month's stocks; higher = better):

| Factor | Inputs |
|---|---|
| Value | earnings yield (1/PE; loss-makers rank lowest), FCF yield |
| Low risk | lower annualised volatility over the past year |
| Momentum | return from 12 months ago to 1 month ago |
| Quality | net margin, ROE |

**Candidates:**
- **C0:** the current app score (30/15/10 weights on the Fundamental/Technical/Risk layers)
- **C1:** Value
- **C2:** Value + Low risk
- **C3:** Value + Low risk + Momentum
- **C4:** Value + Low risk + Momentum + Quality

Factors are equal-weighted, and a stock needs at least two factors present. Each
candidate is also run with percentiles taken within the stock's industry instead of
across the market.

**Selection rule:** the highest t-stat of the mean monthly 1-month rank IC in the design
period. If two are within 0.3 of each other, the simpler one wins.

## Result (added after running)

- **Selected on the design period:** C1 within sector (value, ranked inside each
  industry). Design t = 3.32, ahead of C3 at 2.95, more than the 0.3 margin. Full table
  in `score-redesign-design.txt`.
- **Test period, run once:**

| | IC 1m | t | Months IC > 0 | Top fifth vs average |
|---|---|---|---|---|
| **C1 within sector (chosen)** | +0.029 | +2.21 | 68% | +0.33%/month (t 1.29) |
| C0 current score | +0.045 | +1.63 | 79% | +0.20%/month (t 0.41) |

The chosen design held up out of sample with similar strength (design IC 0.044, test
0.029). It is steadier than the current score but has a lower average IC. Neither
shows a statistically reliable top-minus-bottom spread over 19 test months. Full table
in `score-redesign-test.txt`.

## Algo portfolio strategy: plan fixed before running (2026-11-29)

**Strategy:** each month-end, take NSE stocks trading at least Rs 5 crore a day, rank
them, hold the top 20 at equal weight for the next month, then rebalance.

**Costs:** 0.40% on the value traded at each rebalance. That allows for brokerage, STT,
stamp duty and slippage on a round trip.

**Candidates** (built from the factors with evidence in the profile):
- **A:** Value within sector
- **B:** average of Value within sector and Momentum

**Benchmark:** equal-weight average of all eligible stocks in the same months.

**Selection rule:** the higher design-period Sharpe ratio of excess monthly return over
the benchmark. The test period is reported once for both candidates.

### Result

- **Selected on the design period:** B, value plus momentum (IR 1.17 vs 0.98 for A).
- **Test period, run once (Jan 2025 to Jul 2026, 19 months):**

| | Total return | Benchmark | Excess per month | Months ahead |
|---|---|---|---|---|
| **B (chosen)** | +23.0% | +20.0% | +0.09% (t 0.08) | 53% |
| A | +13.4% | +20.0% | −0.31% (t −0.52) | 42% |

After costs, the chosen portfolio roughly matched the equal-weight universe. It did not
beat it in any reliable way. In the design period it was well ahead (+1.33% a month, t
1.48), so the edge did not carry over.

---

## Pre-registered 3 Dec 2026: Value on official NSE filings (autopilot T8)

Written and committed **before** the script is run. Numbers reported whichever way they go.

**Question.** The Yahoo-based replay found Value-within-sector "held up" (test IC 0.029, t 2.21). That replay used Yahoo's statements with an assumed 90-day filing lag. Does the result hold when each company's figures come from its own NSE filing and count only from the exact broadcast time?

**Data.**
- Fundamentals: data/backfill/nsefin (NSE XBRL, annual filings back to FY2017-18 for most companies, plus quarterlies from 2025). Each filing becomes usable from its broadcast timestamp; there is no assumed lag.
- Prices: data/backfill/history (Yahoo bars from Nov 2021). Momentum and returns use the dividend-adjusted close.
- Market cap = latest NSE share count x split-adjusted close. This is consistent across splits; QIPs and buybacks add small noise.
- Sector: NSE classification (data/portfolio/industries.json). This is today's classification applied to the past, a small look-ahead, noted.

**Factor (fixed now, not tuned).**
- Earnings yield = the latest full-year (12-month) net profit to owners, broadcast on or before the month-end, divided by market cap.
- FCF yield = (operating cash flow - capex) from the same filing, divided by market cap.
- Value = mean of the two percentiles within sector (EY alone where FCF is missing).
- Sectors with fewer than 5 stocks that month: rank against all stocks.
- Banks and NBFCs: EY only (FCF isn't meaningful for lenders).

**Universe.**
- Month-ends with a positive price.
- 63-day median turnover of at least ₹1 crore/day (the factor-reference floor). A second run uses ₹5 crore/day (the bot's floor).
- Stocks whose latest annual filing is more than 18 months old are excluded.

**Measure.**
- Monthly Spearman rank IC between Value and the next month's return.
- Mean IC with t = mean / sd x sqrt(n).
- Mean next-month return of the top quintile minus the mean return of all eligible stocks.
- Hit rate (share of months with IC > 0).

**Split.** Design 2022-01 to 2023-12; test 2024-01 to the last month with a forward return.

**Verdict on the test period:**

| Verdict | Condition |
|---|---|
| holds up | mean IC > 0, t >= 2.0, top-quintile excess > 0 |
| mixed | IC > 0, t < 2 |
| fails | IC <= 0 |

**Declared diagnostics (no verdict attached).** EY alone, FCF yield alone, the ₹5 cr floor, and the Yahoo replay's IC over the same months, where the replay rows are available.
