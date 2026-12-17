import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Search, Sparkles } from 'lucide-react';
import { AssetPrediction } from '../../shared/types';
import { apiClient } from '../api/client';
import { InfoTooltip } from '../components/InfoTooltip';
import {
  AssetTypeBadge,
  fmtCurrency,
  fmtPct,
  FreshnessBadge,
  RiskBadge,
} from '../components/MetricBadge';

interface ExplorePageProps {
  onDrillDown: (ticker: string) => void;
}

type SortKey = 'overallScore' | 'short' | 'medium' | 'long' | 'outperformanceProbability' | 'riskScore';

export const ExplorePage: React.FC<ExplorePageProps> = ({ onDrillDown }) => {
  const [assets, setAssets] = useState<AssetPrediction[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [assetType, setAssetType] = useState('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('overallScore');
  const [sortDesc, setSortDesc] = useState(true);
  const [remoteMatches, setRemoteMatches] = useState<
    Array<{ ticker: string; name: string; assetType: string; exchange: string }>
  >([]);
  const [searchingRemote, setSearchingRemote] = useState(false);

  useEffect(() => {
    setLoading(true);
    apiClient
      .getAssets()
      .then((res) => setAssets(res.items))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemoteMatches([]);
      return;
    }
    const timer = setTimeout(() => {
      setSearchingRemote(true);
      apiClient
        .searchSymbols(trimmed)
        .then((res) => setRemoteMatches(res.matches))
        .catch(() => setRemoteMatches([]))
        .finally(() => setSearchingRemote(false));
    }, 320);
    return () => clearTimeout(timer);
  }, [query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = assets.filter((a) => {
      if (assetType !== 'ALL' && a.assetType !== assetType) return false;
      if (!q) return true;
      return (
        a.ticker.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.sector.toLowerCase().includes(q)
      );
    });

    const getVal = (a: AssetPrediction): number => {
      switch (sortBy) {
        case 'short':
          return a.predictions.short.expectedReturnPct;
        case 'medium':
          return a.predictions.medium.expectedReturnPct;
        case 'long':
          return a.predictions.long.expectedReturnPct;
        case 'outperformanceProbability':
          return a.outperformanceProbability;
        case 'riskScore':
          return a.riskScore;
        default:
          return a.overallScore;
      }
    };

    return [...list].sort((a, b) => (sortDesc ? getVal(b) - getVal(a) : getVal(a) - getVal(b)));
  }, [assets, assetType, query, sortBy, sortDesc]);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDesc(!sortDesc);
    } else {
      setSortBy(key);
      setSortDesc(key !== 'riskScore');
    }
  };

  const handleAnalyzeCustomTicker = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = query.trim().toUpperCase();
    if (/^[A-Z0-9.\-^]{1,10}$/.test(cleaned)) {
      onDrillDown(cleaned);
    }
  };

  return (
    <>
      <div className="section-header">
        <div>
          <h2 className="section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            Explore & Analyze Any Stock, ETF, Index Fund, or Mutual Fund
            <InfoTooltip
              title="How Explore Works"
              content="Filter and compare all tracked stocks and funds side by side, or enter any valid US ticker symbol to fetch its split- and dividend-adjusted history and score it on demand with the same walk-forward factor model."
              align="left"
            />
          </h2>
          <p className="section-sub">
            Screen the full tracked universe or enter any US ticker (e.g., TSLA, AMD, VIG, SWPPX) for instant on-demand quantitative analysis.
          </p>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 700 }}>
            Search & On-Demand Analysis
            <InfoTooltip
              title="On-Demand Ticker Lookup"
              content="Typing filters the tracked universe immediately and queries live symbol search. Clicking 'Analyze Ticker' pulls multi-year prices and fundamentals for any external stock or fund and opens its full breakdown modal."
              align="left"
            />
          </div>
        </div>

        <form onSubmit={handleAnalyzeCustomTicker} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 280px' }}>
            <Search
              size={16}
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              className="input"
              style={{ paddingLeft: 36 }}
              placeholder="Search ticker, company, fund name, or sector (e.g., MSFT, SCHD, FXAIX, TSLA)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!query.trim() || !/^[A-Za-z0-9.\-^]{1,10}$/.test(query.trim())}
          >
            <Sparkles size={14} /> Analyze Ticker "{query.trim().toUpperCase() || '...'}"
          </button>
        </form>

        {/* Live symbol lookup suggestions */}
        {query.trim().length >= 2 && remoteMatches.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {searchingRemote ? 'Searching...' : 'Quick Analyze:'}
            </span>
            {remoteMatches.slice(0, 8).map((m) => (
              <button
                key={m.ticker}
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => onDrillDown(m.ticker)}
              >
                <strong className="text-sky">{m.ticker}</strong>
                <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>
                  {m.name.length > 26 ? `${m.name.slice(0, 24)}…` : m.name}
                </span>
              </button>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="pill-group">
              {(
                [
                  ['ALL', 'All Assets'],
                  ['STOCK', 'Stocks'],
                  ['ETF', 'ETFs'],
                  ['INDEX_FUND', 'Index Funds'],
                  ['MUTUAL_FUND', 'Mutual Funds'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  className={`pill-tab ${assetType === k ? 'active' : ''}`}
                  onClick={() => setAssetType(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <InfoTooltip
              title="Asset Categories Explained"
              content="Stocks are individual company shares; ETFs are exchange-traded baskets; Index Funds passively track broad benchmarks at low fees; Mutual Funds are actively or balanced-managed pooled funds."
              align="left"
            />
          </div>
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            Showing {filtered.length} of {assets.length} scored securities
          </span>
        </div>
      </div>

      {/* Ranked Screener Table */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <h3 className="section-title">Quantitative Screener Results</h3>
            <InfoTooltip
              title="How to Read This Table"
              content="Click any column header to sort securities by score, horizon forecast, benchmark-beat probability, or risk. Click any row to open the full drill-down modal with charts, fundamentals, and indicator reasoning."
              align="left"
            />
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Click any row for full chart, fundamentals & factor breakdown
          </span>
        </div>

        {loading ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-secondary)' }}>
            Loading quantitative screener...
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Rank
                      <InfoTooltip
                        title="Universe Rank"
                        content="Overall rank across all currently screened stocks and funds based on Composite Quant Score."
                        align="left"
                      />
                    </span>
                  </th>
                  <th>Security</th>
                  <th>Price</th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('overallScore')}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Quant Score <ArrowUpDown size={12} />
                      <InfoTooltip
                        title="Composite Quant Score (0–100)"
                        content="Blended multi-horizon predictive score combining 15 empirically backtested technical, fundamental, quality, and sentiment indicators. Higher indicates stronger statistical upside signals—not lower risk."
                      />
                    </span>
                  </th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('short')}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Short-Term <ArrowUpDown size={12} />
                      <InfoTooltip
                        title="Short-Term Expected Return"
                        content="Model point-estimate total return over your configured Short-Term horizon (default 1–3 months), weighted toward momentum, trend, earnings revisions, and volatility stability."
                      />
                    </span>
                  </th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('medium')}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Med-Term <ArrowUpDown size={12} />
                      <InfoTooltip
                        title="Medium-Term Expected Return"
                        content="Model point-estimate total return over your configured Medium-Term horizon (default 6–12 months), blending momentum, revisions, quality, growth, and valuation."
                      />
                    </span>
                  </th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('long')}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Long-Term <ArrowUpDown size={12} />
                      <InfoTooltip
                        title="Long-Term Expected Return"
                        content="Model point-estimate cumulative return over your configured Long-Term horizon (default 3–5 years), driven primarily by valuation discipline, ROIC quality, free cash flow, and growth."
                      />
                    </span>
                  </th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('outperformanceProbability')}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Beat Bench <ArrowUpDown size={12} />
                      <InfoTooltip
                        title="Outperformance Probability (%)"
                        content="Calibrated probability from out-of-sample logistic regression that this security will beat its benchmark (e.g., SPY or QQQ). 50% is neutral; higher values indicate stronger historical odds, never certainty."
                      />
                    </span>
                  </th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('riskScore')}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Risk Rating <ArrowUpDown size={12} />
                      <InfoTooltip
                        title="Risk Rating & Score (0–100)"
                        content="Measures downside loss risk from realized volatility, 1-year maximum drawdown, beta, downside semideviation, and leverage. Kept strictly separate from Quant Score so high-return/high-risk picks are always flagged."
                      />
                    </span>
                  </th>
                  <th>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Confidence
                      <InfoTooltip
                        title="Model Confidence (%)"
                        content="Reflects how complete and fresh the security's data is, how strongly the 15 factors agree with each other, and how consistent the model's historical accuracy has been in the current market regime."
                        align="right"
                      />
                    </span>
                  </th>
                  <th>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      Data
                      <InfoTooltip
                        title="Data Source & Freshness"
                        content="Indicates whether prices are LIVE, DELAYED (real Yahoo Finance feeds), CACHED locally in SQLite, or OFFLINE FALLBACK if upstream APIs could not be reached."
                        align="right"
                      />
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((a) => (
                  <tr key={a.ticker} className="clickable" onClick={() => onDrillDown(a.ticker)}>
                    <td className="tabular text-muted">#{a.rank}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <strong className="text-sky">{a.ticker}</strong>
                        <AssetTypeBadge type={a.assetType} />
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {a.name} · {a.sector}
                      </div>
                    </td>
                    <td className="tabular">
                      <div style={{ fontWeight: 600 }}>{fmtCurrency(a.currentPrice)}</div>
                      <div className={a.dailyChangePct >= 0 ? 'text-pos' : 'text-neg'} style={{ fontSize: 11.5 }}>
                        {fmtPct(a.dailyChangePct)}
                      </div>
                    </td>
                    <td className="tabular text-sky" style={{ fontSize: 15, fontWeight: 800 }}>
                      {a.overallScore.toFixed(1)}
                    </td>
                    <td className={`tabular ${a.predictions.short.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}`}>
                      {fmtPct(a.predictions.short.expectedReturnPct)}
                    </td>
                    <td className={`tabular ${a.predictions.medium.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}`} style={{ fontWeight: 700 }}>
                      {fmtPct(a.predictions.medium.expectedReturnPct)}
                    </td>
                    <td className={`tabular ${a.predictions.long.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}`}>
                      {fmtPct(a.predictions.long.expectedReturnPct)}
                    </td>
                    <td className="tabular text-sky" style={{ fontWeight: 600 }}>
                      {a.outperformanceProbability.toFixed(1)}%
                    </td>
                    <td>
                      <RiskBadge level={a.riskRating} score={a.riskScore} />
                    </td>
                    <td className="tabular">{a.confidenceScore}%</td>
                    <td>
                      <FreshnessBadge freshness={a.priceProvenance.freshness} source={a.priceProvenance.source} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
};
