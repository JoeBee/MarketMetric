# Market Metric — Intelligent Stock & Fund Performance Prediction Platform

Market Metric is a full-stack Progressive Web App (PWA) and quantitative investment research platform designed to evaluate **individual stocks, ETFs, index funds, and mutual funds** across configurable **Short-term (1–3M)**, **Medium-term (6–12M)**, and **Long-term (3–5Y)** horizons using empirically backtested indicators.

---

## Key Capabilities

1. **Evidence-Based Quantitative Engine (`server/engine/`)**
   - Evaluates 15 quantitative indicators across momentum, relative strength, moving averages, RSI balance, realized volatility, downside drawdown resilience, forward earnings yield, free cash flow yield, P/S & P/B valuation, ROIC quality, balance sheet strength / fund expense efficiency, fundamental growth, analyst EPS revisions, and dividend quality.
   - **Walk-Forward Out-of-Sample Backtesting**: Uses L2-regularized Ridge Regression for excess-return forecasting and Logistic Regression for calibrated benchmark-outperformance probabilities.
   - **Look-Ahead Bias Prevention**: Strictly slices daily historical bars `<= t` and enforces horizon-length embargo gaps during walk-forward training.
   - **Survivorship Bias Audit**: Evaluates a parallel survivorship-adjusted portfolio incorporating historical delisted/failed control issuers alongside an empirical survivorship drag adjustment.
   - **Market Regime Detection**: Classifies markets into Bull/Expansion, Bear/Drawdown, High Volatility, or Sideways/Transition using trend, volatility, and yield/credit indicators.

2. **Immutable Prediction History & Performance Tracking (`server/db/`)**
   - Persists every prediction snapshot in SQLite (`node:sqlite`, WAL mode) with **`BEFORE UPDATE` and `BEFORE DELETE` database triggers** enforcing strict immutability.
   - Evaluates snapshots at **1M, 3M, 6M, 1Y, 3Y**, and live mark-to-market using split- and dividend-adjusted total returns against the asset's benchmark.
   - Tracks accuracy by horizon, asset category (Stock / ETF / Index Fund / Mutual Fund), and market regime.

3. **Market Data & Graceful Resilience (`server/data/`)**
   - **Equities & Funds**: Yahoo Finance v8 Chart API (split- and dividend-adjusted daily `Adj Close`) + quoteSummary fundamentals + live symbol search.
   - **Macroeconomic Indicators**: Federal Reserve Economic Data (FRED) public CSV / optional FRED API key for Fed Funds Rate, 10Y & 2Y Treasuries, 10Y–2Y Yield Curve Spread, CPI Inflation YoY, Unemployment Rate, High-Yield Credit Spread, and VIX.
   - **Transparent Provenance**: Every figure displays its source and freshness (`LIVE`, `DELAYED`, `HISTORICAL`, `CACHED`, or `OFFLINE FALLBACK`).

4. **Responsive Installable PWA (`src/` & `public/`)**
   - 6 primary sections: **Dashboard (Top 5)**, **Prediction History**, **Explore**, **Market Overview**, **Model Performance**, and **Settings**.
   - Explicitly separates **Expected Return** (with uncertainty range), **Probability of Beating Benchmark**, **Risk Rating**, and **Prediction Confidence**—never presenting predictions as guarantees.
   - Works on desktop, tablet, and mobile devices with `manifest.webmanifest` and offline Service Worker (`sw.js`).

---

## Quick Start

```bash
# Install dependencies
npm install

# Run development servers (API on :3001 + Vite PWA on :5173)
npm run dev

# Build production bundle (frontend + compiled server)
npm run build

# Start production server (serves API + built PWA on http://localhost:3001)
npm start

# Build static GitHub Pages bundle (generates fresh static JSON snapshots + relative-path Vite PWA)
npm run build:pages

# Run automated test suite (look-ahead bias, immutability, backtest, API engine)
npm test
```

## GitHub Pages Deployment

The included workflow (`.github/workflows/deploy-pages.yml`) automatically fetches fresh Yahoo Finance & FRED market data, runs the walk-forward backtest, builds the static PWA bundle with relative paths (`base: './'`), and deploys to GitHub Pages on every push to `main` (and weekdays after US market close).

In your GitHub repository: go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.

## Architecture

- `shared/types.ts` — Shared strict TypeScript domain models.
- `server/db/` — SQLite connection, migrations, immutability triggers, repository.
- `server/data/` — Yahoo Finance provider, FRED macro provider, offline fallback dataset, cache orchestrator.
- `server/engine/` — Pure-TS statistical ML library, regime detector, 15 quantitative indicators, walk-forward backtester, multi-horizon predictor, snapshot evaluator.
- `server/routes/` — Express REST API endpoints.
- `src/` — React 18 + TypeScript + Recharts + Lucide responsive PWA frontend.
