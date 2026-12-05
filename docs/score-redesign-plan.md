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

### Result (run 3 Dec 2026, same day, after the plan above was committed)

Coverage:
- Usable annual filings with figures begin with FY23 (broadcast around May 2023).
- The design period therefore has only 9 months with at least 30 stocks (mid-2023 to Dec 2023).
- The test period has 33 months (Jan 2024 to Sep 2026, the last month with a forward return).
- About 1,140 stocks per month at the ₹1 crore floor.

| | Months | Mean IC | t | Hit rate | Top-quintile excess / month (t) |
|---|---|---|---|---|---|
| **Value, design** | 9 | 0.039 | 2.01 | 78% | +0.60% (1.50) |
| **Value, test (verdict)** | 33 | **0.022** | **3.16** | 76% | +0.22% (1.65) |
| EY alone, test | 33 | 0.016 | 1.93 | 70% | +0.15% (0.87) |
| FCF yield alone, test | 33 | 0.018 | 2.66 | 73% | +0.08% (0.54) |
| Value at ₹5 cr floor, test | 33 | 0.014 | 1.57 | 64% | +0.11% (0.74) |

**Verdict (pre-registered rule): holds up.** Test IC is positive with t >= 2 and positive top-quintile excess. This matches the Yahoo-based replay (test IC 0.029, t 2.21), now on the companies' own filings with no assumed filing lag.

Read with care:
1. The signal is in the ranking across the whole universe. The top-quintile excess alone (+0.22%/month) is not significant (t 1.65).
2. Among the more liquid stocks (₹5 cr/day, the bot's floor) the result is "mixed" (t 1.57), not "holds up". The live bot trades that universe.
3. The design period is short (9 months) because NSE filing data starts in 2023.
4. Sectors use today's NSE classification.

The Yahoo replay's IC over the same months was declared as a diagnostic, but the replay rows are kept as a GitHub artifact this session cannot download, so it is not reported.

---

## Pre-registered 3 Dec 2026 (second): Quality and Low-risk within sector on official NSE data (autopilot T9)

Committed before running. Same data, universe, ₹1 cr floor, split (design up to 2023-12, test 2024-01 onwards) and verdict rule as the Value study above.

**Factors.**
- **Quality** = mean of the within-sector percentiles of ROE and net margin.
  - ROE = latest full-year net profit to owners / equity from the same filing. Negative or zero equity is excluded.
  - Net margin = that profit / full-year revenue from operations (total income for banks).
- **Low risk** = within-sector percentile of minus the annualised volatility of daily dividend-adjusted returns over the past 252 sessions. At least 200 sessions are required.
- Sectors with fewer than 5 stocks: rank against all stocks, as for Value.

**Declared diagnostics (no verdict attached).** Each Quality component alone, and the market-wide (not within-sector) versions of Quality and Low risk. The market-wide versions are the closest match to the earlier "weak" Yahoo results.

### Result (run 3 Dec 2026, after the plan above was committed)

Test period: Jan 2024 to Sep 2026, 33 months, about 1,100 stocks a month. Design period: 9 months of 2023.

| | Design IC (t) | Test IC (t) | Test hit rate | Top-quintile excess / month (t) | Verdict |
|---|---|---|---|---|---|
| **Quality, within sector** | -0.035 (-1.41) | **0.031 (2.21)** | 64% | +0.13% (0.57) | holds up |
| **Low risk, within sector** | -0.032 (-1.00) | **0.068 (2.51)** | 70% | +0.05% (0.11) | holds up |
| ROE alone | -0.043 (-2.14) | 0.030 (2.30) | 64% | +0.18% (0.99) | (diagnostic) |
| Net margin alone | -0.031 (-1.46) | 0.024 (1.87) | 58% | +0.10% (0.51) | (diagnostic) |
| Quality, market-wide | -0.024 (-0.79) | 0.034 (2.44) | 73% | +0.11% (0.51) | (diagnostic) |
| Low risk, market-wide | -0.053 (-1.48) | 0.074 (2.44) | 73% | +0.05% (0.10) | (diagnostic) |

**By the pre-registered rule both "hold up".** This report adds three caveats; the rule itself is unchanged.
1. **The sign flips between periods.** Both factors were negative in the 2023 design months and positive in 2024-26. That fits a regime story (the 2024-25 small-cap correction rewarded safer, more profitable companies) better than a durable edge. It also fits the earlier Yahoo replay over a longer history, which rated both "weak".
2. **Within-sector adds nothing.** The market-wide versions do as well or better, so the sector-relative framing is not what helps here.
3. **The cheapest/best quintile earns almost nothing extra** (Low risk +0.05%/month, t 0.1). The IC comes from the bottom of the ranking: the riskiest and least profitable stocks did badly. That makes these more useful as **red flags** than as buy signals.

No change made to the app. A proposal is parked for Aryaveer.

---

## Pre-registered 3 Dec 2026 (third): liquidity floor for the value + momentum portfolio (autopilot T11)

Committed before running. Research only, to inform a parked decision. The live bot's rules are not changed by this.

**Portfolio.** A replica of the live bot's monthly rule, rebuilt on official NSE data.
- Value = the within-sector Value score from the T8 study (EY + FCF yield percentiles, point-in-time by broadcast).
- Momentum = 12-1 month return from adjusted closes (needs 253 sessions).
- Both are converted to percentiles across that month's eligible stocks; score = their mean.
- Hold the top 20, equal weight, for one month.
- Costs: 0.4% round trip on each name replaced; 0.2% to buy the first month.

**Floors compared.** 63-day median turnover of ₹1 crore, ₹2 crore and ₹5 crore per day. ₹5 crore is the live bot's floor.

**Benchmark.** Equal-weight mean next-month return of that floor's eligible stocks, the same definition as the bot's replay.

**Report for each floor (no tuning, no picking):**
- Design (2023) and test (Jan 2024 to the last month with a return) compounded returns.
- Portfolio vs benchmark.
- Mean monthly excess with its t, and hit rate.

**Interpretation rule.** The floor "matters" only if, in the test period, the ₹1 cr portfolio's mean monthly excess beats the ₹5 cr portfolio's by more than twice the standard error of the monthly difference. Otherwise: "no detectable difference".

**Known bias.** The price history covers currently listed stocks only (survivorship), which flatters all floors. It flatters low-liquidity names most.

### Result (run 3 Dec 2026, after the plan above was committed)

Test period: Jan 2024 to Sep 2026 (33 months). Returns after costs. Benchmark = equal-weight eligible stocks at the same floor.

| Floor | Stocks eligible | Test: portfolio | Test: benchmark | Mean monthly excess (t) | Hit rate | Design (Apr-Dec 2023): portfolio vs benchmark |
|---|---|---|---|---|---|---|
| ₹1 cr/day | 1,090 | +14.1% | +5.2% | +0.26% (0.45) | 55% | +104% vs +65% |
| ₹2 cr/day | 950 | +15.8% | +5.5% | +0.29% (0.48) | 58% | +111% vs +66% |
| **₹5 cr/day (live bot)** | 730 | **-13.3%** | +9.0% | **-0.68% (-1.00)** | 45% | +131% vs +67% |

**Rule (pre-registered).** Mean monthly excess at ₹1 cr minus ₹5 cr = +0.94% (SE 0.41%), which is more than 2 SE. **Verdict: the floor matters.**

Read with care:
1. **Even at ₹1-2 cr the portfolio's lead is not significant** (t about 0.5). The finding is mainly that ₹5 cr did *worse*, not that ₹1 cr reliably beats the market.
2. **Survivorship bias** (only currently listed stocks have price history) flatters the low-floor runs most, because illiquid names that delisted or collapsed are missing.
3. All three floors did very well in the 2023 design months, a small-cap bull run. The edge did not persist.
4. This differs from the Yahoo-based replay used to choose the bot (test +23% vs +20%, Jan 2025 - Jul 2026, ₹5 cr floor). The inputs differ (official filings by broadcast time vs Yahoo with a 90-day lag) and so does the window. That gap is itself a reason for caution.

Nothing changed in the live bot. The decision is parked for Aryaveer.

---

## Shadow forward tests at lower floors (3 Dec 2026, autopilot T15)

Pre-registered now, before any shadow month exists.
- **Rule:** the same as the live bot, with liquidity floors of ₹1 cr/day and ₹2 cr/day.
- **Where:** published by the monthly job to data/portfolio/schedule-1cr.json and schedule-2cr.json.
- **Timing:** append-only from the 2026-12-31 rebalance.
- **Visibility:** not shown in the app and not traded by the live bot.
- **Purpose:** they exist so the floor decision (see the floor study above) can rest on real out-of-sample months, not only on backtests.


## Pre-registered 5 Dec 2026: second live bot at a ₹2 cr floor (autopilot T41)

Committed before its first picks are published. Decided by Aryaveer on 5 Dec ("add a second bot at ₹1-2 cr").

- **Rule:** identical to the live bot (rank by the mean of value-within-sector and 12-1 momentum percentiles, hold the top 20 equally weighted, 0.4% round-trip cost), except the liquidity floor: 63-day median turnover of at least **₹2 crore/day** (bot 1: ₹5 crore/day). ₹2 cr was chosen over ₹1 cr because it did best in the floor study and is more tradable.
- **Start:** its first month is the 2026-11-30 ranking, **published 5 Dec 2026** (data as of 30 Nov, so no look-ahead). It buys at the first NSE close after publication (Mon 7 Dec) and then rebalances at each month-end with bot 1. It is append-only from here, like bot 1 (data/portfolio/schedule-2cr.json).
- **Bot 1 is unchanged** and keeps trading. The ₹1 cr shadow stays hidden and starts at the 2026-12-31 rebalance, as pre-registered on 3 Dec.
- **Comparison, fixed now:** report both bots' since-start returns against the same benchmark (Nifty 500), and the monthly difference (bot 2 minus bot 1). No verdict before **6 completed months** (the June 2027 rebalance). Then the ₹2 cr floor "beats" ₹5 cr only if the mean monthly difference exceeds twice its standard error; otherwise "no detectable difference". The survivorship caveat from the floor study does not apply here, because forward picks are traded as published.
- **No tuning:** neither bot's rule changes during the comparison.
