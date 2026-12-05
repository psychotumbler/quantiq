# QuantIQ

An investment-intelligence platform for Indian (NSE) and US equities, built with
Next.js. It turns raw market data, company filings and the news into something an
analyst can check, and it says clearly where the evidence is weak.

**Live:** https://quantiq-kappa.vercel.app
**What has been measured, and how well it held up:** [docs/VALIDATION.md](docs/VALIDATION.md)

## What it does

| Tab | What it shows |
|---|---|
| **Stock analysis** | Quote, statements and ratios, with NSE listings using the company's own filings reconciled against Yahoo. Technicals, risk, DCF, shareholding and filings. Also a **factor profile**: Value, Momentum, Quality and Low-risk percentiles within the stock's NSE sector, each labelled with how well that factor held up in testing, plus red flags. |
| **News Nexus / Intel** | Thousands of headlines a day read by a rule-based NLP engine: which listed company, what happened (order win, deal, fundraise, results, policy...), how big (₹ crore / $), how material relative to market value, and whether the price already moved. One story per event across outlets; read-across to NSE industry peers. Blind-tested accuracy: about 82% on event type and 97% on amounts. |
| **Algo** | Paper-trading bots. Includes **two live forward tests** of a monthly value + momentum portfolio (₹5 cr and ₹2 cr daily-liquidity floors, the second pre-registered on 5 Dec 2026), whose picks are published before they trade. Corrections are shown openly. |
| **Portfolio, compare, macro, market pulse** | The supporting views. |

## How the numbers are kept honest

- **Point-in-time data.** NSE filings count only from their broadcast time.
- **Pre-registered tests.** Backtests are written down before they run, in [docs/score-redesign-plan.md](docs/score-redesign-plan.md), with a design/test split.
- **Blind accuracy sets.** News accuracy is scored on hand-labelled, untouched articles (`src/nlp/eval/fixtures/heldout*.json`), with regression floors in the test suite.
- **Append-only forward test.** The live portfolio's monthly picks are published before trading and never rewritten. Any pre-trade correction is kept on record.

## Run it locally

```bash
npm ci
npm run dev        # http://localhost:3000
npm test           # vitest: unit tests + NLP accuracy floors
```

With no keys, the app runs on a built-in **sample data** provider, clearly marked as
such. For live data, create a `.env.local` (never committed). Variable names only:

```
FINNHUB_API_KEY=...          # enables the live provider (quotes, US fundamentals)
TWELVEDATA_API_KEY=...       # optional
QUANTIQ_DATA_PROVIDER=live   # or yahoo / fixture
```

## Data pipeline (GitHub Actions to the `data` branch)

| Workflow | When | What |
|---|---|---|
| `intel-collect` | several times a day | Archives every headline the engine sees, with its reading (for later validation). |
| `nse-fundamentals` | weekly | New NSE XBRL filings, reconciled with Yahoo, publishes `fundamentals.json`. Also refreshes the SME list. |
| `monthly-factors` | 1st-5th of each month | Point-in-time replay, factor percentiles, the live portfolio's picks, and the shadow floors. |
| `backfill` | manual | History, filings, price audits and live API checks (`part=apicheck`). |

Study scripts live in `scripts/eval/`, and the app reads published files through
`src/services/published.ts`.

## Stack

Next.js (App Router), TypeScript, Vitest, Recharts. Deployed on Vercel.
Data: NSE (filings, bhavcopy, classification), Yahoo Finance, Finnhub, Google News and
publisher RSS feeds.

*Not investment advice. Every score and backtest in the app is a research tool, with its
evidence shown next to it.*
