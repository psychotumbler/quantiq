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
