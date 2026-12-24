import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  IndexPerformanceItem,
  PredictionEvaluation,
  PredictionSnapshotRecord,
  RiskLevel,
} from '../../shared/types';
import { apiClient } from '../api/client';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { fmtCurrency, fmtPct } from '../components/MetricBadge';
import { loadSavedSearchTickers } from '../utils/searchTickers';

interface HistoryPageProps {
  currentTop5Tickers?: string[];
  onDrillDown: (ticker: string) => void;
}

const INDEX_DESCRIPTIONS: Record<string, string> = {
  SPY: 'Tracks the 500 largest US public companies—the most widely used benchmark for the overall US stock market.',
  QQQ: 'Tracks the 100 largest non-financial companies on the Nasdaq, heavily tilted toward technology and growth stocks.',
  IWM: 'Tracks 2,000 smaller US companies (small-caps), reflecting domestic economic trends with bigger swings.',
  DIA: 'Tracks 30 prominent blue-chip US companies across major industries (the Dow Jones Industrial Average).',
  BND: 'Tracks the broad US investment-grade bond market, including Treasuries, corporate, and mortgage-backed bonds.',
};

type ViewMode = 'stock' | 'date';
type RunFilter = 'ALL' | 'LIVE_SNAPSHOT';
type RangeFilter = '30D' | '90D' | '1Y' | 'ALL';

const RANGE_DAYS: Record<RangeFilter, number | null> = {
  '30D': 30,
  '90D': 90,
  '1Y': 365,
  ALL: null,
};

const INITIAL_DATE_GROUPS_LIMIT = 15;
const INITIAL_DRAWER_ROWS_LIMIT = 10;

function formatShortDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function formatDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatRelativeAge(dateStr: string, daysElapsed?: number): string {
  let days = daysElapsed;
  if (days === undefined) {
    const parsed = new Date(`${dateStr}T00:00:00Z`).getTime();
    if (!Number.isNaN(parsed)) {
      days = Math.max(0, Math.round((Date.now() - parsed) / (24 * 60 * 60 * 1000)));
    }
  }
  if (days === undefined || days === 0) return 'Today';
  if (days === 1) return '1 day ago';
  if (days < 14) return `${days} days ago`;
  if (days < 60) {
    const weeks = Math.round(days / 7);
    return weeks === 1 ? '1 week ago' : `${weeks} weeks ago`;
  }
  const months = Math.round(days / 30);
  if (months < 12) return months === 1 ? '1 month ago' : `${months} months ago`;
  const years = (days / 365).toFixed(1).replace(/\.0$/, '');
  return years === '1' ? '1 year ago' : `${years} years ago`;
}

function getSinceThenEval(s: PredictionSnapshotRecord): PredictionEvaluation | undefined {
  return (
    s.evaluations['CURRENT'] ??
    s.evaluations['1Y'] ??
    s.evaluations['6M'] ??
    s.evaluations['3M'] ??
    s.evaluations['1M']
  );
}

function annualizeReturnPct(totalReturnPct: number, daysElapsed: number): number | null {
  if (!Number.isFinite(totalReturnPct) || !Number.isFinite(daysElapsed) || daysElapsed <= 0) {
    return null;
  }
  const growth = 1 + totalReturnPct / 100;
  if (growth <= 0) return -100;
  const ann = (Math.pow(growth, 365 / daysElapsed) - 1) * 100;
  return Number.isFinite(ann) ? ann : null;
}

function fmtAnnualizedPct(val: number): string {
  const abs = Math.abs(val);
  const sign = val > 0 ? '+' : '';
  if (abs >= 1000) {
    return `${sign}${Math.round(val).toLocaleString()}%`;
  }
  return `${sign}${val.toFixed(1)}%`;
}

function getOriginalPe(s: PredictionSnapshotRecord): number | null {
  if (s.originalPeRatio != null && Number.isFinite(s.originalPeRatio) && s.originalPeRatio > 0) {
    return s.originalPeRatio;
  }
  const ey = s.supportingIndicators?.find((ind) => ind.id === 'earnings_yield');
  if (ey?.formattedValue) {
    const match = ey.formattedValue.match(/(\d+(?:\.\d+)?)x\s*P\/E/i);
    if (match) {
      const parsed = Number.parseFloat(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

const RISK_META: Record<RiskLevel, { text: string; cls: string }> = {
  LOW: { text: 'Low', cls: 'badge-emerald' },
  MODERATE: { text: 'Moderate', cls: 'badge-sky' },
  ELEVATED: { text: 'Elevated', cls: 'badge-amber' },
  HIGH: { text: 'High', cls: 'badge-rose' },
};

const RiskAtTimeBadge: React.FC<{
  rating: RiskLevel;
  riskFactors: string[];
}> = ({ rating, riskFactors }) => {
  const meta = RISK_META[rating] ?? { text: rating, cls: 'badge-slate' };
  const factors = riskFactors.slice(0, 3);
  return (
    <span
      className="risk-tip-wrap history-risk-tip-wrap"
      tabIndex={0}
      onClick={(e) => e.stopPropagation()}
      aria-label={`${meta.text} risk at time of prediction`}
    >
      <span className={`badge risk-badge-interactive ${meta.cls}`}>{meta.text}</span>
      <span className="risk-tip-popover history-risk-popover" role="tooltip">
        <span className="risk-tip-title">{meta.text} Risk (At Pick Time)</span>
        {factors.length > 0 ? (
          <ul className="history-risk-list">
            {factors.map((rf, idx) => (
              <li key={idx}>{rf}</li>
            ))}
          </ul>
        ) : (
          <span className="risk-tip-summary">No specific risk factors recorded.</span>
        )}
      </span>
    </span>
  );
};

const AiRatingCell: React.FC<{ score?: number; rationale?: string }> = ({ score, rationale }) => {
  if (score === undefined) {
    return <span className="text-muted">—</span>;
  }
  const cls = score > 0 ? 'text-pos' : score < 0 ? 'text-warn' : 'text-muted';
  return (
    <span className={`strong ${cls}`} title={rationale ?? ''}>
      {score > 0 ? `+${score.toFixed(1)}` : score.toFixed(1)}
    </span>
  );
};

const ColHeaderTip: React.FC<{
  label: string;
  title: string;
  description: string;
  align?: 'left' | 'right';
}> = ({ label, title, description, align = 'right' }) => (
  <span className="stat-tip-wrap th-tip-wrap" tabIndex={0}>
    <span className="stat-label-hover">{label}</span>
    <span
      className={`stat-tip-popover th-tip-popover ${align === 'right' ? 'stat-tip-right' : ''}`}
      role="tooltip"
    >
      <strong>{title}</strong>
      <span>{description}</span>
    </span>
  </span>
);

const VsMarketBadge: React.FC<{
  ticker: string;
  benchmark: string;
  ev: PredictionEvaluation;
}> = ({ ticker, benchmark, ev }) => {
  const beat = ev.outperformedBenchmark;
  const days = ev.daysElapsed;
  const periodLabel = days === 1 ? '1 day' : `${days} days`;
  return (
    <span className="vs-tip-wrap" tabIndex={0} onClick={(e) => e.stopPropagation()}>
      <span className={`badge vs-badge-interactive ${beat ? 'badge-emerald' : 'badge-rose'}`}>
        {beat ? 'Beat' : 'Trailed'} {fmtPct(ev.actualAlphaPct)}
      </span>
      <span className="vs-tip-popover" role="tooltip">
        <strong className={beat ? 'text-pos' : 'text-neg'}>
          {beat ? 'Beat' : 'Trailed'} {benchmark} by {fmtPct(ev.actualAlphaPct)}
        </strong>
        <span>
          <strong>{ticker}</strong> returned{' '}
          <strong className={ev.actualTotalReturnPct >= 0 ? 'text-pos' : 'text-neg'}>
            {fmtPct(ev.actualTotalReturnPct)}
          </strong>{' '}
          while <strong>{benchmark}</strong> returned{' '}
          <strong className={ev.benchmarkReturnPct >= 0 ? 'text-pos' : 'text-neg'}>
            {fmtPct(ev.benchmarkReturnPct)}
          </strong>{' '}
          over the same {periodLabel}.
        </span>
      </span>
    </span>
  );
};

interface StockGroup {
  ticker: string;
  name: string;
  isStock: boolean;
  items: PredictionSnapshotRecord[];
  firstDate: string;
  latestDate: string;
  latestPrice: number | null;
  totalReturnSinceFirstPct: number | null;
  annualizedReturnSinceFirstPct: number | null;
  firstPickDaysElapsed: number | null;
  beatCount: number;
  evaluatedCount: number;
}

interface DateGroup {
  date: string;
  isLive: boolean;
  daysElapsed: number;
  items: PredictionSnapshotRecord[];
  avgReturnPct: number | null;
  beatCount: number;
  evaluatedCount: number;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  currentTop5Tickers = [],
  onDrillDown,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('stock');
  const [runFilter, setRunFilter] = useState<RunFilter>('ALL');
  const [rangeFilter, setRangeFilter] = useState<RangeFilter>('90D');
  const [stocksOnly, setStocksOnly] = useState<boolean>(false);
  const [expandedTickers, setExpandedTickers] = useState<Record<string, boolean>>({});
  const [expandedDrawersAll, setExpandedDrawersAll] = useState<Record<string, boolean>>({});
  const [visibleDateCount, setVisibleDateCount] = useState<number>(INITIAL_DATE_GROUPS_LIMIT);
  const [snapshots, setSnapshots] = useState<PredictionSnapshotRecord[]>([]);
  const [indices, setIndices] = useState<IndexPerformanceItem[]>([]);
  const [dailyChangeByTicker, setDailyChangeByTicker] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [picksOpen, setPicksOpen] = useState(true);
  const [indicesOpen, setIndicesOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      apiClient.getHistory('ALL'),
      apiClient.getMarketOverview().catch(() => null),
      apiClient.getAssets().catch(() => null),
    ])
      .then(([histRes, marketRes, assetsRes]) => {
        if (cancelled) return;
        setSnapshots(histRes.snapshots);
        if (marketRes?.indices) setIndices(marketRes.indices);
        if (assetsRes?.items) {
          const map: Record<string, number> = {};
          for (const item of assetsRes.items) {
            if (typeof item.dailyChangePct === 'number' && Number.isFinite(item.dailyChangePct)) {
              map[item.ticker.toUpperCase()] = item.dailyChangePct;
            }
          }
          setDailyChangeByTicker(map);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const allowedTickers = useMemo(() => {
    const allowed = new Set<string>();
    // Include current Top 5 tickers
    for (const t of currentTop5Tickers) {
      if (t) allowed.add(t.toUpperCase());
    }
    // Include tickers currently tracked under Search
    for (const t of loadSavedSearchTickers()) {
      allowed.add(t.toUpperCase());
    }
    // Include tickers that ranked Top 5 by model score on any recorded date in history
    const byDate = new Map<string, PredictionSnapshotRecord[]>();
    for (const s of snapshots) {
      const list = byDate.get(s.recommendationDate) ?? [];
      list.push(s);
      byDate.set(s.recommendationDate, list);
    }
    for (const list of byDate.values()) {
      const top5OnDate = [...list]
        .sort((a, b) => b.originalScore - a.originalScore)
        .slice(0, 5);
      for (const item of top5OnDate) {
        allowed.add(item.ticker.toUpperCase());
      }
    }
    return allowed;
  }, [snapshots, currentTop5Tickers]);

  const filtered = useMemo(() => {
    const daysLimit = RANGE_DAYS[rangeFilter];
    const cutoffIso =
      daysLimit !== null
        ? new Date(Date.now() - daysLimit * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
        : null;
    return snapshots.filter((s) => {
      if (!allowedTickers.has(s.ticker.toUpperCase())) return false;
      if (runFilter === 'LIVE_SNAPSHOT' && s.snapshotType !== 'LIVE_SNAPSHOT') return false;
      if (stocksOnly && s.assetType !== 'STOCK') return false;
      if (cutoffIso && s.recommendationDate < cutoffIso) return false;
      return true;
    });
  }, [snapshots, allowedTickers, runFilter, stocksOnly, rangeFilter]);

  const stockGroups = useMemo<StockGroup[]>(() => {
    const map = new Map<string, PredictionSnapshotRecord[]>();
    for (const s of filtered) {
      const list = map.get(s.ticker) ?? [];
      list.push(s);
      map.set(s.ticker, list);
    }

    return Array.from(map.entries())
      .map(([ticker, rawItems]) => {
        const items = [...rawItems].sort((a, b) =>
          b.recommendationDate.localeCompare(a.recommendationDate)
        );
        const evals = items
          .map((i) => getSinceThenEval(i))
          .filter((e): e is PredictionEvaluation => Boolean(e));
        const moved = evals.filter((e) => e.daysElapsed > 0);
        const latestEval = evals[0];
        const firstItem = items[items.length - 1];
        const firstEval = getSinceThenEval(firstItem);
        const totalReturnSinceFirstPct =
          firstEval && firstEval.daysElapsed > 0 ? firstEval.actualTotalReturnPct : null;
        const firstPickDaysElapsed =
          firstEval && firstEval.daysElapsed > 0 ? firstEval.daysElapsed : null;
        const annualizedReturnSinceFirstPct =
          totalReturnSinceFirstPct !== null && firstPickDaysElapsed !== null
            ? annualizeReturnPct(totalReturnSinceFirstPct, firstPickDaysElapsed)
            : null;
        const beatCount = moved.filter((e) => e.outperformedBenchmark).length;

        return {
          ticker,
          name: items[0].name,
          isStock: items[0].assetType === 'STOCK',
          items,
          firstDate: firstItem.recommendationDate,
          latestDate: items[0].recommendationDate,
          latestPrice: latestEval?.actualPrice ?? items[0].originalPrice,
          totalReturnSinceFirstPct,
          annualizedReturnSinceFirstPct,
          firstPickDaysElapsed,
          beatCount,
          evaluatedCount: moved.length,
        };
      })
      .sort((a, b) => {
        const aRet = a.annualizedReturnSinceFirstPct ?? Number.NEGATIVE_INFINITY;
        const bRet = b.annualizedReturnSinceFirstPct ?? Number.NEGATIVE_INFINITY;
        if (bRet !== aRet) return bRet - aRet;
        if (b.items.length !== a.items.length) return b.items.length - a.items.length;
        return a.ticker.localeCompare(b.ticker);
      });
  }, [filtered]);

  const dateGroups = useMemo<DateGroup[]>(() => {
    const map = new Map<string, PredictionSnapshotRecord[]>();
    for (const s of filtered) {
      const list = map.get(s.recommendationDate) ?? [];
      list.push(s);
      map.set(s.recommendationDate, list);
    }

    return Array.from(map.keys())
      .sort((a, b) => b.localeCompare(a))
      .map((date) => {
        const items = (map.get(date) ?? []).sort((a, b) => b.originalScore - a.originalScore);
        const isLive = items.some((i) => i.snapshotType === 'LIVE_SNAPSHOT');
        const evals = items
          .map((i) => getSinceThenEval(i))
          .filter((e): e is PredictionEvaluation => Boolean(e));
        const elapsed = evals.length > 0 ? Math.max(...evals.map((e) => e.daysElapsed)) : 0;
        const moved = evals.filter((e) => e.daysElapsed > 0);
        const avgReturnPct =
          moved.length > 0
            ? moved.reduce((sum, e) => sum + e.actualTotalReturnPct, 0) / moved.length
            : null;
        const beatCount = moved.filter((e) => e.outperformedBenchmark).length;

        return {
          date,
          isLive,
          daysElapsed: elapsed,
          items,
          avgReturnPct,
          beatCount,
          evaluatedCount: moved.length,
        };
      });
  }, [filtered]);

  const overallStats = useMemo(() => {
    const movedEvals = filtered
      .map((s) => getSinceThenEval(s))
      .filter((e): e is PredictionEvaluation => Boolean(e && e.daysElapsed > 0));
    const total = movedEvals.length;
    const beatPct =
      total > 0 ? (movedEvals.filter((e) => e.outperformedBenchmark).length / total) * 100 : 0;
    const avgRet =
      total > 0 ? movedEvals.reduce((sum, e) => sum + e.actualTotalReturnPct, 0) / total : 0;

    // Top 5 unique picks ranked by average excess return (alpha) vs their benchmark
    const topPerformers = stockGroups
      .map((group) => {
        const moved = group.items
          .map((i) => getSinceThenEval(i))
          .filter((e): e is PredictionEvaluation => Boolean(e && e.daysElapsed > 0));
        if (moved.length === 0) return null;
        const avgAlphaPct = moved.reduce((sum, e) => sum + e.actualAlphaPct, 0) / moved.length;
        const avgDays = Math.round(moved.reduce((sum, e) => sum + e.daysElapsed, 0) / moved.length);
        return {
          ticker: group.ticker,
          name: group.name,
          benchmark: group.items[0].benchmarkTicker,
          avgAlphaPct,
          avgDays,
          count: moved.length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x && x.avgAlphaPct > 0))
      .sort((a, b) => b.avgAlphaPct - a.avgAlphaPct)
      .slice(0, 5);

    const movedDates = filtered
      .filter((s) => {
        const ev = getSinceThenEval(s);
        return Boolean(ev && ev.daysElapsed > 0);
      })
      .map((s) => s.recommendationDate)
      .sort();
    const earliestDate = movedDates[0] ?? null;
    const avgDaysElapsed =
      total > 0
        ? Math.round(movedEvals.reduce((sum, e) => sum + e.daysElapsed, 0) / total)
        : null;

    return {
      uniqueCount: stockGroups.length,
      evaluatedCount: total,
      beatPct,
      avgRet,
      avgDaysElapsed,
      topPerformers,
      earliestDate,
    };
  }, [filtered, stockGroups]);

  const toggleTicker = (ticker: string) => {
    setExpandedTickers((prev) => ({ ...prev, [ticker]: !prev[ticker] }));
  };

  return (
    <div className="simple-page">
      <div className="simple-page-header">
        <div>
          <h1 className="simple-title">Prediction History</h1>
          <p className="simple-subtitle">
            Only shows picks that ranked Top 5 on a recorded date or are currently tracked from search
          </p>
        </div>

        <div className="history-controls">
          <div className="pill-group" role="tablist" aria-label="Grouping mode">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'stock'}
              className={`pill-tab ${viewMode === 'stock' ? 'active' : ''}`}
              onClick={() => setViewMode('stock')}
            >
              By Stock
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'date'}
              className={`pill-tab ${viewMode === 'date' ? 'active' : ''}`}
              onClick={() => setViewMode('date')}
            >
              By Date
            </button>
          </div>

          <div className="pill-group" role="tablist" aria-label="Filter prediction runs">
            <button
              type="button"
              role="tab"
              aria-selected={runFilter === 'ALL'}
              className={`pill-tab ${runFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => setRunFilter('ALL')}
            >
              All History
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={runFilter === 'LIVE_SNAPSHOT'}
              className={`pill-tab ${runFilter === 'LIVE_SNAPSHOT' ? 'active' : ''}`}
              onClick={() => setRunFilter('LIVE_SNAPSHOT')}
            >
              Live Runs
            </button>
          </div>

          <div className="pill-group" role="tablist" aria-label="Date range">
            {(['30D', '90D', '1Y', 'ALL'] as RangeFilter[]).map((rng) => (
              <button
                key={rng}
                type="button"
                role="tab"
                aria-selected={rangeFilter === rng}
                className={`pill-tab ${rangeFilter === rng ? 'active' : ''}`}
                onClick={() => {
                  setRangeFilter(rng);
                  setVisibleDateCount(INITIAL_DATE_GROUPS_LIMIT);
                }}
              >
                {rng === 'ALL' ? 'All Dates' : rng}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`filter-chip ${stocksOnly ? 'active' : ''}`}
            onClick={() => setStocksOnly((prev) => !prev)}
          >
            Stocks Only
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingSpinner message="Loading prediction history…" size="lg" />
      ) : (
      <>
      <div className="simple-stats-row history-stats-4">
        <div className="simple-stat stat-tip-wrap" tabIndex={0}>
          <div className="simple-stat-label stat-label-hover">Unique Picks</div>
          <div className="simple-stat-value tabular">{overallStats.uniqueCount}</div>
          <span className="stat-tip-popover" role="tooltip">
            <strong>Unique Picks</strong>
            <span>
              The total number of distinct stocks and funds tracked in the current view (even if a
              pick was recommended on multiple dates).
            </span>
          </span>
        </div>

        <div className="simple-stat stat-tip-wrap" tabIndex={0}>
          <div className="simple-stat-label stat-label-hover">Average Change Since Pick</div>
          <div
            className={`simple-stat-value tabular ${
              overallStats.avgRet >= 0 ? 'text-pos' : 'text-neg'
            }`}
          >
            {overallStats.evaluatedCount > 0 ? fmtPct(overallStats.avgRet) : '—'}
          </div>
          {overallStats.earliestDate && (
            <div className="simple-stat-sub">
              Since {formatShortDate(overallStats.earliestDate)}
              {overallStats.avgDaysElapsed !== null
                ? ` · ${overallStats.avgDaysElapsed}d avg`
                : ''}
            </div>
          )}
          <span className="stat-tip-popover" role="tooltip">
            <strong>Average Change Since Pick</strong>
            <span>
              The average percentage gain or loss across all past picks from the price on the day
              each pick was made up to today (including splits and dividends). Today&apos;s new picks
              aren&apos;t counted until a full day has passed.
            </span>
          </span>
        </div>

        <div className="simple-stat stat-tip-wrap" tabIndex={0}>
          <div className="simple-stat-label stat-label-hover">Beat the Market</div>
          <div className="simple-stat-value tabular text-pos">
            {overallStats.evaluatedCount > 0 ? `${overallStats.beatPct.toFixed(0)}%` : '—'}
          </div>
          <span className="stat-tip-popover" role="tooltip">
            <strong>Beat the Market (Cumulative Since Each Pick)</strong>
            <span>
              The percentage of individual past picks that gained more (or lost less) than their
              assigned benchmark—such as SPY or QQQ—cumulatively from each pick&apos;s date up to
              today. This is NOT daily, monthly, or a 3-horizon average; same-day picks aren&apos;t
              counted until a full day has passed.
            </span>
          </span>
        </div>

        <div className="simple-stat top-performers-stat stat-tip-wrap" tabIndex={0}>
          <div className="top-performers-header">
            <div className="simple-stat-label stat-label-hover">Top 5 Performing Picks</div>
            {overallStats.earliestDate && (
              <span className="top-performers-period">
                Since {formatDate(overallStats.earliestDate)}
              </span>
            )}
          </div>
          {overallStats.topPerformers.length > 0 ? (
            <div className="top-performers-list">
              {overallStats.topPerformers.map((p) => (
                <button
                  key={p.ticker}
                  type="button"
                  className="top-performer-row"
                  onClick={() => onDrillDown(p.ticker)}
                  title={`${p.name}: beat ${p.benchmark} by ${fmtPct(p.avgAlphaPct)} on average across ${p.count} ${p.count === 1 ? 'pick' : 'picks'}`}
                >
                  <span className="top-performer-ticker">{p.ticker}</span>
                  <span className="top-performer-alpha tabular text-pos">
                    {fmtPct(p.avgAlphaPct)} vs {p.benchmark}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="simple-stat-value tabular text-muted">—</div>
          )}
          <span className="stat-tip-popover stat-tip-right" role="tooltip">
            <strong>Top 5 Performing Picks</strong>
            <span>
              The top 5 picks ranked by how much they outperformed their benchmark on average
              {overallStats.earliestDate
                ? ` since ${formatDate(overallStats.earliestDate)}`
                : ''}
              . Click any ticker to open its chart and details.
            </span>
          </span>
        </div>
      </div>

      <section className="history-section-card">
        <button
          type="button"
          className="history-section-toggle"
          onClick={() => setPicksOpen((prev) => !prev)}
          aria-expanded={picksOpen}
        >
          <span className="expand-chevron" aria-hidden="true">
            {picksOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
          </span>
          <div className="history-section-toggle-titles">
            <span className="history-indices-title">Tracked Predictions</span>
            <span className="history-indices-sub">
              {overallStats.uniqueCount} unique picks across {dateGroups.length} dates · Lighter rows tracked &lt; 1 month
            </span>
          </div>
        </button>

        {picksOpen && (filtered.length === 0 ? (
        <div className="simple-empty">No matching predictions recorded yet.</div>
      ) : viewMode === 'stock' ? (
        <div className="simple-table-card">
          <div className="table-wrap">
            <table className="simple-table">
              <thead>
                <tr>
                  <th>Pick</th>
                  <th className="num">
                    <ColHeaderTip
                      label="Times Picked"
                      title="Times Picked"
                      description="Number of separate dates this stock or fund was recorded in history (as a Top 5 pick or a tracked search result)."
                    />
                  </th>
                  <th className="num">
                    <ColHeaderTip
                      label="Today %"
                      title="Today's Gain / Loss (%)"
                      description="The percentage price gain or loss for this stock or fund during the most recent trading day compared to the previous market close."
                    />
                  </th>
                  <th className="num">
                    <ColHeaderTip
                      label="Total Return (Ann.)"
                      title="Annualized Total Return Since First Pick"
                      description="Cumulative total return (including splits and dividends) from the very first date each stock or fund was picked, annualized to a 365-day rate. Tracked predictions are sorted highest to lowest by this value. Note: picks tracked less than 1 month are shaded lighter because short windows exaggerate annualized rates."
                    />
                    {overallStats.earliestDate && (
                      <div className="th-sub-date">
                        since {formatShortDate(overallStats.earliestDate)}
                      </div>
                    )}
                  </th>
                  <th className="num">
                    <ColHeaderTip
                      label="Beat Market"
                      title="Beat the Market (Cumulative Since Each Pick)"
                      description="Counts how many individual past pick dates outperformed the asset's benchmark (such as SPY or QQQ) cumulatively from that pick date up to today. This is NOT daily, monthly, or a 3-horizon check—for example, '1 of 2' means 1 of 2 past picks beat the market so far. Same-day picks aren't counted yet."
                    />
                  </th>
                </tr>
              </thead>
              <tbody>
                {stockGroups.map((group) => {
                  const isOpen = Boolean(expandedTickers[group.ticker]);
                  const isUnderMonth =
                    group.firstPickDaysElapsed === null || group.firstPickDaysElapsed < 30;
                  return (
                    <React.Fragment key={group.ticker}>
                      <tr
                        className={`clickable ${isUnderMonth ? 'is-under-month' : ''}`}
                        onClick={() => toggleTicker(group.ticker)}
                      >
                        <td>
                          <div className="stock-expand-cell">
                            <span className="expand-chevron" aria-hidden="true">
                              {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            </span>
                            <div>
                              <div className="pick-inline-row">
                                <span className="table-ticker">{group.ticker}</span>
                                {!group.isStock && (
                                  <span className="mini-type-tag">
                                    {group.items[0].assetType === 'ETF'
                                      ? 'ETF'
                                      : group.items[0].assetType === 'INDEX_FUND'
                                      ? 'INDEX'
                                      : 'FUND'}
                                  </span>
                                )}
                              </div>
                              <div className="table-name">{group.name}</div>
                            </div>
                          </div>
                        </td>
                        <td className="num tabular">
                          <span className="strong">{group.items.length}</span>
                          <span className="table-sub-inline">
                            {group.items.length === 1 ? ' pick' : ' picks'}
                          </span>
                        </td>
                        <td
                          className={`num tabular strong ${
                            dailyChangeByTicker[group.ticker.toUpperCase()] !== undefined
                              ? dailyChangeByTicker[group.ticker.toUpperCase()] >= 0
                                ? 'text-pos'
                                : 'text-neg'
                              : 'text-muted'
                          }`}
                        >
                          {dailyChangeByTicker[group.ticker.toUpperCase()] !== undefined
                            ? fmtPct(dailyChangeByTicker[group.ticker.toUpperCase()])
                            : '—'}
                        </td>
                        <td
                          className={`num tabular strong ${
                            group.annualizedReturnSinceFirstPct !== null
                              ? group.annualizedReturnSinceFirstPct >= 0
                                ? 'text-pos'
                                : 'text-neg'
                              : 'text-muted'
                          }`}
                        >
                          <div>
                            {group.annualizedReturnSinceFirstPct !== null
                              ? fmtAnnualizedPct(group.annualizedReturnSinceFirstPct)
                              : '—'}
                          </div>
                          {group.totalReturnSinceFirstPct !== null && (
                            <div className="table-sub-period">
                              {fmtPct(group.totalReturnSinceFirstPct)} since {formatShortDate(group.firstDate)}
                            </div>
                          )}
                        </td>
                        <td className="num tabular">
                          {group.evaluatedCount > 0 ? (
                            <span
                              className={`badge ${
                                group.beatCount * 2 >= group.evaluatedCount
                                  ? 'badge-emerald'
                                  : 'badge-rose'
                              }`}
                            >
                              {group.beatCount} of {group.evaluatedCount}
                            </span>
                          ) : (
                            <span className="badge badge-slate">Today</span>
                          )}
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="stock-history-drawer">
                          <td colSpan={5}>
                            <div className="drawer-inner">
                              <div className="drawer-header">
                                <span className="drawer-title">
                                  All past predictions for {group.ticker}
                                </span>
                                <button
                                  type="button"
                                  className="pick-detail-link"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDrillDown(group.ticker);
                                  }}
                                >
                                  View chart & details →
                                </button>
                              </div>
                              <div className="table-wrap">
                                <table className="drawer-table">
                                  <thead>
                                    <tr>
                                      <th>Date Picked</th>
                                      <th className="num">Price Then</th>
                                      <th className="num">Change Since</th>
                                      <th className="num" title="Model score at the time of prediction">
                                        Score
                                      </th>
                                      <th className="num" title="AI news & policy rating at the time of prediction">
                                        AI
                                      </th>
                                      <th className="num" title="Price-to-Earnings ratio at the time of prediction">
                                        P/E
                                      </th>
                                      <th title="Risk rating and factors at the time of prediction">
                                        Risk
                                      </th>
                                      <th className="num">Forecast (S / M / L)</th>
                                      <th>vs Market</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {(expandedDrawersAll[group.ticker]
                                      ? group.items
                                      : group.items.slice(0, INITIAL_DRAWER_ROWS_LIMIT)
                                    ).map((s) => {
                                      const ev = getSinceThenEval(s);
                                      const hasMoved = Boolean(ev && ev.daysElapsed > 0);
                                      const isRowUnderMonth = !ev || ev.daysElapsed < 30;
                                      const origPe = getOriginalPe(s);
                                      return (
                                        <tr key={s.id} className={isRowUnderMonth ? 'is-under-month' : ''}>
                                          <td>
                                            <span className="drawer-date">
                                              {formatDate(s.recommendationDate)}
                                            </span>
                                            <span className="drawer-age">
                                              {formatRelativeAge(
                                                s.recommendationDate,
                                                ev?.daysElapsed
                                              )}
                                            </span>
                                            {s.snapshotType === 'LIVE_SNAPSHOT' && (
                                              <span className="mini-live-tag">Live</span>
                                            )}
                                          </td>
                                          <td className="num tabular">
                                            {fmtCurrency(s.originalPrice)}
                                          </td>
                                          <td
                                            className={`num tabular strong ${
                                              hasMoved && ev
                                                ? ev.actualTotalReturnPct >= 0
                                                  ? 'text-pos'
                                                  : 'text-neg'
                                                : 'text-muted'
                                            }`}
                                          >
                                            {hasMoved && ev ? fmtPct(ev.actualTotalReturnPct) : '—'}
                                          </td>
                                          <td
                                            className="num tabular strong text-sky"
                                            title={`Model score at pick time (${s.originalConfidence}% confidence)`}
                                          >
                                            {s.originalScore.toFixed(1)}
                                          </td>
                                          <td className="num tabular">
                                            <AiRatingCell
                                              score={s.aiNewsScore}
                                              rationale={s.aiNewsRationale}
                                            />
                                          </td>
                                          <td className="num tabular">
                                            {origPe !== null ? `${origPe.toFixed(1)}x` : (
                                              <span className="text-muted">—</span>
                                            )}
                                          </td>
                                          <td>
                                            <RiskAtTimeBadge
                                              rating={s.originalRiskRating}
                                              riskFactors={s.riskFactors}
                                            />
                                          </td>
                                          <td className="num tabular forecast-trio">
                                            {fmtPct(s.shortPredictedReturnPct)} /{' '}
                                            {fmtPct(s.mediumPredictedReturnPct)} /{' '}
                                            {fmtPct(s.longPredictedReturnPct)}
                                          </td>
                                          <td>
                                            {hasMoved && ev ? (
                                              <VsMarketBadge
                                                ticker={s.ticker}
                                                benchmark={s.benchmarkTicker}
                                                ev={ev}
                                              />
                                            ) : (
                                              <span className="badge badge-slate">Today</span>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                              {group.items.length > INITIAL_DRAWER_ROWS_LIMIT && (
                                <div className="history-show-more-row">
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-ghost"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedDrawersAll((prev) => ({
                                        ...prev,
                                        [group.ticker]: !prev[group.ticker],
                                      }));
                                    }}
                                  >
                                    {expandedDrawersAll[group.ticker]
                                      ? 'Show fewer'
                                      : `Show all ${group.items.length} picks`}
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="history-groups">
          {dateGroups.slice(0, visibleDateCount).map((group) => {
            const isToday = group.daysElapsed === 0;
            return (
              <section key={group.date} className="history-group-card">
                <div className="history-group-header">
                  <div className="history-group-title-row">
                    <h2 className="history-group-date">{formatDate(group.date)}</h2>
                    <span className="history-group-age">
                      {formatRelativeAge(group.date, group.daysElapsed)}
                    </span>
                    <span className={`badge ${group.isLive ? 'badge-emerald' : 'badge-slate'}`}>
                      {group.isLive ? 'Live App Run' : 'Backtested'}
                    </span>
                  </div>

                  {!isToday && group.avgReturnPct !== null ? (
                    <div className="history-group-summary">
                      <span
                        className={`tabular strong ${
                          group.avgReturnPct >= 0 ? 'text-pos' : 'text-neg'
                        }`}
                      >
                        Avg {fmtPct(group.avgReturnPct)}
                      </span>
                      <span className="history-group-sep">·</span>
                      <span className="history-group-muted">
                        {group.beatCount}/{group.evaluatedCount} beat market
                      </span>
                    </div>
                  ) : (
                    <div className="history-group-muted">Baseline saved — tracking starts now</div>
                  )}
                </div>

                <div className="table-wrap">
                  <table className="simple-table">
                    <thead>
                      <tr>
                        <th>Pick</th>
                        <th className="num">Price Then</th>
                        <th className="num">
                          <ColHeaderTip
                            label="Today %"
                            title="Today's Gain / Loss (%)"
                            description="The percentage price gain or loss for this stock or fund during the most recent trading day compared to the previous market close."
                          />
                        </th>
                        <th className="num">Change Since</th>
                        <th className="num" title="Model score at the time of prediction">
                          Score
                        </th>
                        <th className="num" title="AI news & policy rating at the time of prediction">
                          AI
                        </th>
                        <th className="num" title="Price-to-Earnings ratio at the time of prediction">
                          P/E
                        </th>
                        <th title="Risk rating and factors at the time of prediction">
                          Risk
                        </th>
                        <th className="num">Forecast (S / M / L)</th>
                        <th>vs Market</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.items.map((s) => {
                        const ev = getSinceThenEval(s);
                        const hasMoved = Boolean(ev && ev.daysElapsed > 0);
                        const isRowUnderMonth = !ev || ev.daysElapsed < 30;
                        const origPe = getOriginalPe(s);
                        return (
                          <tr
                            key={s.id}
                            className={`clickable ${isRowUnderMonth ? 'is-under-month' : ''}`}
                            onClick={() => onDrillDown(s.ticker)}
                          >
                            <td>
                              <div className="pick-inline-row">
                                <span className="table-ticker">{s.ticker}</span>
                                {s.assetType !== 'STOCK' && (
                                  <span className="mini-type-tag">
                                    {s.assetType === 'ETF'
                                      ? 'ETF'
                                      : s.assetType === 'INDEX_FUND'
                                      ? 'INDEX'
                                      : 'FUND'}
                                  </span>
                                )}
                              </div>
                              <div className="table-name">{s.name}</div>
                            </td>
                            <td className="num tabular">{fmtCurrency(s.originalPrice)}</td>
                            <td
                              className={`num tabular strong ${
                                dailyChangeByTicker[s.ticker.toUpperCase()] !== undefined
                                  ? dailyChangeByTicker[s.ticker.toUpperCase()] >= 0
                                    ? 'text-pos'
                                    : 'text-neg'
                                  : 'text-muted'
                              }`}
                            >
                              {dailyChangeByTicker[s.ticker.toUpperCase()] !== undefined
                                ? fmtPct(dailyChangeByTicker[s.ticker.toUpperCase()])
                                : '—'}
                            </td>
                            <td
                              className={`num tabular strong ${
                                hasMoved && ev
                                  ? ev.actualTotalReturnPct >= 0
                                    ? 'text-pos'
                                    : 'text-neg'
                                  : 'text-muted'
                              }`}
                            >
                              {hasMoved && ev ? fmtPct(ev.actualTotalReturnPct) : '—'}
                            </td>
                            <td
                              className="num tabular strong text-sky"
                              title={`Model score at pick time (${s.originalConfidence}% confidence)`}
                            >
                              {s.originalScore.toFixed(1)}
                            </td>
                            <td className="num tabular">
                              <AiRatingCell
                                score={s.aiNewsScore}
                                rationale={s.aiNewsRationale}
                              />
                            </td>
                            <td className="num tabular">
                              {origPe !== null ? `${origPe.toFixed(1)}x` : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                            <td>
                              <RiskAtTimeBadge
                                rating={s.originalRiskRating}
                                riskFactors={s.riskFactors}
                              />
                            </td>
                            <td className="num tabular forecast-trio">
                              {fmtPct(s.shortPredictedReturnPct)} /{' '}
                              {fmtPct(s.mediumPredictedReturnPct)} /{' '}
                              {fmtPct(s.longPredictedReturnPct)}
                            </td>
                            <td>
                              {hasMoved && ev ? (
                                <VsMarketBadge
                                  ticker={s.ticker}
                                  benchmark={s.benchmarkTicker}
                                  ev={ev}
                                />
                              ) : (
                                <span className="badge badge-slate">Today</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
          {dateGroups.length > visibleDateCount && (
            <div className="history-show-more-row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setVisibleDateCount((prev) => prev + INITIAL_DATE_GROUPS_LIMIT)}
              >
                Show {Math.min(INITIAL_DATE_GROUPS_LIMIT, dateGroups.length - visibleDateCount)} more{' '}
                {dateGroups.length - visibleDateCount === 1 ? 'date' : 'dates'} ({dateGroups.length - visibleDateCount} remaining)
              </button>
            </div>
          )}
        </div>
      ))}
      </section>

      {indices.length > 0 && (
        <section className="history-indices-section">
          <button
            type="button"
            className="history-section-toggle"
            onClick={() => setIndicesOpen((prev) => !prev)}
            aria-expanded={indicesOpen}
          >
            <span className="expand-chevron" aria-hidden="true">
              {indicesOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
            </span>
            <div className="history-section-toggle-titles">
              <span className="history-indices-title">Major Market Indices</span>
              <span className="history-indices-sub">
                How the broader market benchmarks have performed for comparison
              </span>
            </div>
          </button>

          {indicesOpen && (
          <div className="simple-table-card">
            <div className="table-wrap">
              <table className="simple-table">
                <thead>
                  <tr>
                    <th>Index</th>
                    <th className="num">1 Month</th>
                    <th className="num">3 Months</th>
                    <th className="num">YTD</th>
                    <th className="num">1 Year</th>
                  </tr>
                </thead>
                <tbody>
                  {indices.map((idx) => (
                    <tr
                      key={idx.ticker}
                      className="clickable"
                      onClick={() => onDrillDown(idx.ticker)}
                    >
                      <td>
                        <div className="index-tip-wrap" tabIndex={0}>
                          <span className="table-ticker index-tip-name">{idx.ticker}</span>
                          <span className="table-name">
                            {idx.name.replace(` (${idx.ticker})`, '')}
                          </span>
                          <span className="index-tip-popover" role="tooltip">
                            <strong>{idx.name}</strong>
                            <span>
                              {INDEX_DESCRIPTIONS[idx.ticker] ??
                                'Major market benchmark index tracked for comparison.'}
                            </span>
                          </span>
                        </div>
                      </td>
                      <td
                        className={`num tabular strong ${
                          idx.change1MPct >= 0 ? 'text-pos' : 'text-neg'
                        }`}
                      >
                        {fmtPct(idx.change1MPct)}
                      </td>
                      <td
                        className={`num tabular strong ${
                          idx.change3MPct >= 0 ? 'text-pos' : 'text-neg'
                        }`}
                      >
                        {fmtPct(idx.change3MPct)}
                      </td>
                      <td
                        className={`num tabular strong ${
                          idx.changeYTDPct >= 0 ? 'text-pos' : 'text-neg'
                        }`}
                      >
                        {fmtPct(idx.changeYTDPct)}
                      </td>
                      <td
                        className={`num tabular strong ${
                          idx.change1YPct >= 0 ? 'text-pos' : 'text-neg'
                        }`}
                      >
                        {fmtPct(idx.change1YPct)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          )}
        </section>
      )}
      </>
      )}
    </div>
  );
};
