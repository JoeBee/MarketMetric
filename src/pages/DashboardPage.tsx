import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Newspaper,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  AssetPrediction,
  HorizonKey,
  HorizonPrediction,
  QualitativeAssetScore,
  QualitativeScoresFile,
  RiskLevel,
} from '../../shared/types';
import { apiClient } from '../api/client';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { AssetTypeBadge, fmtPct } from '../components/MetricBadge';
import { loadSavedSearchTickers, persistSearchTickers } from '../utils/searchTickers';

interface DashboardPageProps {
  picks: AssetPrediction[];
  loading: boolean;
  lastUpdated: string | null;
  onViewDetails: (ticker: string) => void;
  onOpenHistory: () => void;
}

function getOutlook(hp: HorizonPrediction): { label: string; tone: 'pos' | 'warn' | 'neg' } {
  const ret = hp.expectedReturnPct;
  if (ret >= 10) return { label: 'Strong Growth', tone: 'pos' };
  if (ret >= 4) return { label: 'Positive', tone: 'pos' };
  if (ret >= 0) return { label: 'Modest Gain', tone: 'warn' };
  return { label: 'Cautious', tone: 'neg' };
}

function riskLabel(level: RiskLevel): { text: string; cls: string; summary: string } {
  switch (level) {
    case 'LOW':
      return {
        text: 'Low Risk',
        cls: 'badge-emerald',
        summary: 'Steady price history with smaller swings and shallower drops than the market.',
      };
    case 'MODERATE':
      return {
        text: 'Moderate Risk',
        cls: 'badge-sky',
        summary: 'Typical blue-chip swings—generally moves in line with the broader stock market.',
      };
    case 'ELEVATED':
      return {
        text: 'Elevated Risk',
        cls: 'badge-amber',
        summary: 'Noticeably bigger price swings or steeper pullbacks than the average stock.',
      };
    case 'HIGH':
      return {
        text: 'High Risk',
        cls: 'badge-rose',
        summary: 'Sharp price swings and deeper drops—higher reward potential comes with more volatility.',
      };
  }
}

function fmtMarketCap(billions: number | null): string {
  if (billions == null || !Number.isFinite(billions)) return '—';
  if (billions >= 1000) return `$${(billions / 1000).toFixed(2)}T`;
  return `$${billions.toFixed(0)}B`;
}

function fmtRatio(val: number | null, suffix = ''): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(1)}${suffix}`;
}

const METRIC_DESCRIPTIONS = {
  pe: 'Price-to-Earnings: how many dollars you pay for each $1 of profit the company made over the past year. Lower can mean a better bargain.',
  fwdPe: 'Price compared to expected profits over the next 12 months. Lower than P/E suggests analysts expect earnings to grow.',
  marketCap: 'The total dollar value of all the company’s shares combined—a quick measure of how big the company is.',
  divYield: 'The percentage of the stock price paid back to you each year in cash dividends.',
  revGrowth: 'How fast the company’s total sales grew over the past year compared to the year before.',
  expenseRatio: 'The annual fee charged by the fund as a percentage of what you invest. Lower fees mean you keep more of your returns.',
  beta: 'How much the stock or fund tends to swing compared to the overall market. 1.0 moves with the market; below 1 is calmer, above 1 is more volatile.',
} as const;

const MetricLabel: React.FC<{ label: string; description: string; align?: 'left' | 'center' | 'right' }> = ({
  label,
  description,
  align = 'center',
}) => (
  <span className="metric-tip-wrap" tabIndex={0}>
    <span className="metric-chip-label metric-label-hover">{label}</span>
    <span className={`metric-tip-popover metric-tip-${align}`} role="tooltip">
      <strong>{label}</strong>
      <span>{description}</span>
    </span>
  </span>
);

const HORIZON_META: Array<{ key: HorizonKey; title: string; fallbackRange: string }> = [
  { key: 'short', title: 'Short-Term', fallbackRange: '1–3 Months' },
  { key: 'medium', title: 'Medium-Term', fallbackRange: '6–12 Months' },
  { key: 'long', title: 'Long-Term', fallbackRange: '3–5 Years' },
];

function fmtSigned(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  const text = Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
  return rounded > 0 ? `+${text}` : text;
}

function hasRealAiScore(qual?: QualitativeAssetScore): qual is QualitativeAssetScore {
  if (!qual) return false;
  if (qual.source === 'Neutral Baseline' || qual.source.includes('Unscored')) return false;
  return true;
}

function getCombinedScore(quantScore: number, qual?: QualitativeAssetScore): number {
  const delta = hasRealAiScore(qual) ? qual.score : 0;
  return Math.max(0, Math.min(100, quantScore + delta));
}

function aiScoreTone(score: number): 'pos' | 'neg' | 'neutral' {
  if (score >= 1) return 'pos';
  if (score <= -1) return 'neg';
  return 'neutral';
}

function aiScoreLabel(score: number): string {
  if (score >= 5) return 'Strong Tailwind';
  if (score >= 1.5) return 'Positive Catalyst';
  if (score > 0.2) return 'Slight Tailwind';
  if (score <= -5) return 'Strong Headwind';
  if (score <= -1.5) return 'Negative Headwind';
  if (score < -0.2) return 'Slight Drag';
  return 'Neutral';
}

function aiBadgeClass(score: number): string {
  if (score >= 1) return 'badge-emerald';
  if (score <= -1) return 'badge-amber';
  return 'badge-slate';
}

const AiSignalTile: React.FC<{ qual?: QualitativeAssetScore }> = ({ qual }) => {
  const isUnscored = qual?.source.includes('Unscored') ?? false;
  const hasScore = hasRealAiScore(qual);
  const score = hasScore ? qual.score : 0;
  const tone = hasScore ? aiScoreTone(score) : 'neutral';
  const strength = hasScore ? aiScoreLabel(score) : 'Unavailable';
  const valueText = hasScore ? fmtSigned(score) : '—';
  const rationale = hasScore
    ? qual.rationale
    : isUnscored
    ? 'Recent headlines were collected, but AI scoring has not run for this asset yet. No placeholder score is applied.'
    : 'AI news data was not fetched for this asset yet. Check back after the next refresh—no placeholder score is applied.';

  return (
    <div
      className={`ai-score-tile ai-tile-${tone} score-tip-wrap`}
      tabIndex={0}
      onClick={(e) => e.stopPropagation()}
      aria-label={
        hasScore
          ? `AI News & Policy modifier ${valueText} (${strength})`
          : 'AI News & Policy score unavailable'
      }
    >
      <span className="ai-tile-label">
        <Newspaper size={10} />
        <span>AI News</span>
      </span>
      <span className="ai-tile-value tabular">{valueText}</span>
      <span className="ai-tile-sub">{hasScore ? '±10 scale' : 'No data'}</span>

      <span className="score-tip-popover ai-tile-popover" role="tooltip">
        <strong>
          {hasScore ? `AI News & Policy: ${valueText} (${strength})` : 'AI News & Policy: Not fetched yet'}
        </strong>
        <span>{rationale}</span>
        {hasScore && (
          <span className="ai-tip-scale">
            <strong>What this number means:</strong> Scored from <strong>-10</strong> (major headwind:
            tariffs, lawsuits, negative shocks) through <strong>0</strong> (routine/neutral news) to{' '}
            <strong>+10</strong> (major tailwind: policy boosts, breakthroughs, upbeat sentiment).
            Values like <strong>-0.6</strong> or <strong>+2.2</strong> are modest nudges—not a
            replacement for the numerical Quant Score.
          </span>
        )}
        {hasScore && (
          <span className="text-muted">
            Raw AI score: {fmtSigned(qual.rawScore)} · Recency weight:{' '}
            {Math.round(qual.timeWeight * 100)}% ({qual.source})
          </span>
        )}
      </span>
    </div>
  );
};

const AiCatalystsPanel: React.FC<{ ticker: string; qual?: QualitativeAssetScore }> = ({
  ticker,
  qual,
}) => {
  const isUnscored = qual?.source.includes('Unscored') ?? false;
  const hasScore = hasRealAiScore(qual);
  const score = hasScore ? qual.score : 0;
  return (
    <div className="ai-catalyst-box">
      <div className="ai-catalyst-header">
        <span className="ai-catalyst-title">
          <Newspaper size={14} />
          <span>AI News &amp; Policy Catalysts</span>
          {hasScore ? (
            <span className={`badge tabular ${aiBadgeClass(score)}`}>
              {fmtSigned(score)} / ±10 · {aiScoreLabel(score)}
            </span>
          ) : (
            <span className="badge badge-slate">No AI data fetched yet</span>
          )}
        </span>
        {qual && hasScore && (
          <span className="ai-catalyst-source">
            {qual.source} · {qual.updatedAt.slice(0, 10)}
          </span>
        )}
      </div>
      <p className="ai-catalyst-rationale">
        {hasScore
          ? qual.rationale
          : isUnscored
          ? `Recent headlines were collected for ${ticker}, but AI scoring hasn't completed yet. No placeholder score is shown.`
          : `No live AI news data was fetched for ${ticker} yet. Check back after the next refresh—no placeholder score is applied.`}
      </p>
      {qual && qual.catalysts.length > 0 && (
        <ul className="ai-catalyst-list">
          {qual.catalysts.slice(0, 3).map((c, idx) => (
            <li key={idx}>
              {c.url ? (
                <a
                  href={c.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ai-catalyst-link"
                >
                  {c.headline}
                </a>
              ) : (
                <span>{c.headline}</span>
              )}
              <span className="ai-catalyst-meta tabular">
                {c.source ? `${c.source} · ` : ''}
                {c.date}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const DashboardPage: React.FC<DashboardPageProps> = ({
  picks,
  loading,
  lastUpdated,
  onViewDetails,
  onOpenHistory,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [hoveredTicker, setHoveredTicker] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState<boolean>(false);
  const [symbolsOpen, setSymbolsOpen] = useState<boolean>(false);
  const [trackedAssets, setTrackedAssets] = useState<AssetPrediction[]>([]);
  const [includeAiNews, setIncludeAiNews] = useState<boolean>(false);
  const [basketOpen, setBasketOpen] = useState<boolean>(false);
  const [topFiveOpen, setTopFiveOpen] = useState<boolean>(true);
  const [qualData, setQualData] = useState<QualitativeScoresFile | null>(null);

  useEffect(() => {
    let active = true;
    apiClient
      .getQualitativeScores()
      .then((res) => {
        if (active) setQualData(res);
      })
      .catch(() => {
        if (active) setQualData(null);
      });
    return () => {
      active = false;
    };
  }, [lastUpdated]);

  useEffect(() => {
    let active = true;
    apiClient
      .getAssets()
      .then((res) => {
        if (active) setTrackedAssets(res.items);
      })
      .catch(() => {
        if (active) setTrackedAssets([]);
      });
    return () => {
      active = false;
    };
  }, []);

  // Automatically restore & look up saved searched tickers from localStorage on load
  useEffect(() => {
    const savedTickers = loadSavedSearchTickers();
    if (savedTickers.length === 0) return;
    let active = true;
    Promise.allSettled(savedTickers.map((t) => apiClient.getAssetDetail(t))).then((results) => {
      if (!active) return;
      const loaded: AssetPrediction[] = [];
      const validTickers: string[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value?.prediction) {
          loaded.push(r.value.prediction);
          validTickers.push(r.value.prediction.ticker);
        }
      }
      if (loaded.length > 0) {
        setSearchedPicks(loaded);
      }
      if (validTickers.length !== savedTickers.length) {
        persistSearchTickers(validTickers);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Ticker / fund search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ ticker: string; name: string; assetType: string; exchange: string; sector?: string }>
  >([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchedPicks, setSearchedPicks] = useState<AssetPrediction[]>([]);
  // Session-only overall rank captured when a ticker is newly added to My Basket (never persisted)
  const [newlyAddedRanks, setNewlyAddedRanks] = useState<Record<string, number>>({});
  const [loadingSearchedPick, setLoadingSearchedPick] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [failedSearchTicker, setFailedSearchTicker] = useState<string | null>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      apiClient
        .searchSymbols(q)
        .then((res) => {
          if (cancelled) return;
          setSearchResults(res.matches ?? []);
          setSearchOpen(true);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectSymbol = async (ticker: string) => {
    const clean = ticker.trim().toUpperCase();
    if (!clean) return;
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
    setFailedSearchTicker(null);
    setLoadingSearchedPick(true);
    try {
      const detail = await apiClient.getAssetDetail(clean);
      const next = detail.prediction;
      setSearchedPicks((prev) => {
        const updated = [next, ...prev.filter((p) => p.ticker !== next.ticker)];
        persistSearchTickers(updated.map((p) => p.ticker));
        return updated;
      });
      setNewlyAddedRanks((prev) => {
        if (next.rank > 0) {
          return { ...prev, [next.ticker]: next.rank };
        }
        if (!(next.ticker in prev)) return prev;
        const copy = { ...prev };
        delete copy[next.ticker];
        return copy;
      });
      // Expand My Basket and the newly searched card right away
      setBasketOpen(true);
      setExpanded((prev) => ({ ...prev, [next.ticker]: true }));
    } catch (err) {
      const reason =
        err instanceof Error && err.message ? err.message : '';
      const friendlyDetail = /no yahoo finance price history|insufficient trading history/i.test(reason)
        ? `No active price history was found for "${clean}" (it may be delisted, renamed, or invalid).`
        : /cors|proxy|reach|fetch|abort|timeout/i.test(reason)
        ? `Live price lookup for "${clean}" is temporarily unavailable because the browser data proxy didn't respond in time.`
        : `We couldn't load full data for "${clean}" right now.`;
      setSearchError(
        `${friendlyDetail} Try another active ticker (for example AMD, SOXX, UBER, or COR) or check back shortly.`
      );
      setFailedSearchTicker(clean);
    } finally {
      setLoadingSearchedPick(false);
    }
  };

  const handleRemoveSearchedPick = (ticker: string) => {
    setSearchedPicks((prev) => {
      const updated = prev.filter((p) => p.ticker !== ticker);
      persistSearchTickers(updated.map((p) => p.ticker));
      return updated;
    });
    setNewlyAddedRanks((prev) => {
      if (!(ticker in prev)) return prev;
      const copy = { ...prev };
      delete copy[ticker];
      return copy;
    });
  };

  const handleClearSearchedPicks = () => {
    setSearchedPicks([]);
    setNewlyAddedRanks({});
    persistSearchTickers([]);
  };

  if (loading) {
    return <LoadingSpinner size="lg" message="Loading top 5 picks…" />;
  }

  if (picks.length === 0) {
    return (
      <div className="simple-empty">
        No picks available right now. Click Refresh above to load market data.
      </div>
    );
  }

  const updatedText = lastUpdated
    ? new Date(lastUpdated).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : null;

  const anyExpanded = picks.some((p) => Boolean(expanded[p.ticker]));
  const toggleAll = () => {
    if (anyExpanded) {
      setExpanded({});
    } else {
      const next: Record<string, boolean> = {};
      for (const p of picks) next[p.ticker] = true;
      setExpanded(next);
    }
  };

  const jumpToHowItWorks = () => {
    setAboutOpen(true);
    setTimeout(() => {
      document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const toggleOne = (ticker: string) => {
    setExpanded((prev) => ({ ...prev, [ticker]: !prev[ticker] }));
  };

  return (
    <div className="simple-page">
      <div className="simple-page-header">
        <div>
          <h1 className="simple-title">Top 5 Picks</h1>
          <p className="simple-subtitle">
            Top stocks &amp; funds with short, medium, and long-term outlook
            {updatedText ? ` · Updated ${updatedText}` : ''}
            {' · Refreshed daily after US market close'}
          </p>
        </div>

        <div className="header-actions-row">
          <div className="pill-group ai-mode-toggle" role="group" aria-label="Scoring mode">
            <button
              type="button"
              className={`pill-tab ${!includeAiNews ? 'active' : ''}`}
              onClick={() => setIncludeAiNews(false)}
            >
              Quant Only
            </button>
            <button
              type="button"
              className={`pill-tab ${includeAiNews ? 'active' : ''}`}
              onClick={() => setIncludeAiNews(true)}
            >
              Quant + AI
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={toggleAll}>
            {anyExpanded ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
            <span>{anyExpanded ? 'Collapse All Picks' : 'Expand All Picks'}</span>
          </button>
          <a
            href="#how-it-works"
            className="btn btn-sm btn-ghost"
            onClick={(e) => {
              e.preventDefault();
              jumpToHowItWorks();
            }}
          >
            <span>How it works</span>
          </a>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenHistory}>
            <span>See past results</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      {/* Search any stock or fund to check how Market Metric scores it */}
      <div className="dash-search-wrap" ref={searchWrapRef}>
        <div className="dash-search-box">
          <Search size={16} className="dash-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="dash-search-input"
            value={searchQuery}
            placeholder="Search any stock or fund to see how Market Metric scores it (e.g. AAPL, SPY, MSFT)…"
            aria-label="Search any stock or fund"
            onFocus={() => {
              if (searchQuery.trim()) setSearchOpen(true);
            }}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setSearchOpen(false);
              } else if (e.key === 'Enter' && searchQuery.trim()) {
                e.preventDefault();
                const target =
                  searchResults[0]?.ticker ?? searchQuery.trim().toUpperCase().split(/\s+/)[0];
                handleSelectSymbol(target);
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="dash-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setSearchQuery('');
                setSearchResults([]);
                setSearchOpen(false);
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>

        {searchOpen && searchQuery.trim() && (
          <div className="dash-search-dropdown" role="listbox">
            {searching ? (
              <div className="dash-search-empty">
                <LoadingSpinner variant="inline" size="sm" message="Searching…" />
              </div>
            ) : searchResults.length > 0 ? (
              searchResults.map((m) => (
                <button
                  key={`${m.ticker}-${m.exchange}`}
                  type="button"
                  className="dash-search-item"
                  onClick={() => handleSelectSymbol(m.ticker)}
                >
                  <div className="dash-search-item-main">
                    <span className="dash-search-ticker">{m.ticker}</span>
                    <span className="dash-search-name">{m.name}</span>
                  </div>
                  <div className="dash-search-item-meta">
                    <span className="badge badge-slate">{m.assetType.replace('_', ' ')}</span>
                  </div>
                </button>
              ))
            ) : (
              <button
                type="button"
                className="dash-search-item"
                onClick={() => handleSelectSymbol(searchQuery.trim().toUpperCase())}
              >
                <div className="dash-search-item-main">
                  <span className="dash-search-ticker">
                    {searchQuery.trim().toUpperCase()}
                  </span>
                  <span className="dash-search-name">Look up and score this ticker</span>
                </div>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="pick-list">
        {loadingSearchedPick && (
          <LoadingSpinner
            size="md"
            message="Scoring ticker and calculating outlook…"
            className="search-result-loading"
          />
        )}

        {searchError && (
          <div className="search-error-banner">
            <span>{searchError}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              {failedSearchTicker && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={loadingSearchedPick}
                  onClick={() => handleSelectSymbol(failedSearchTicker)}
                >
                  Retry {failedSearchTicker}
                </button>
              )}
              <button
                type="button"
                className="dash-search-clear"
                aria-label="Dismiss error"
                onClick={() => {
                  setSearchError(null);
                  setFailedSearchTicker(null);
                }}
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        {searchedPicks.length > 0 && (
          <CollapsibleSection
            title="My Basket"
            badge={<span className="badge badge-sky tabular">{searchedPicks.length}</span>}
            isOpen={basketOpen}
            onToggle={setBasketOpen}
            rightActions={
              <button
                type="button"
                className="search-result-dismiss"
                onClick={handleClearSearchedPicks}
              >
                <X size={13} /> Clear {searchedPicks.length > 1 ? 'All' : ''}
              </button>
            }
          >
            {searchedPicks.map((stock) => {
              const risk = riskLabel(stock.riskRating);
              const isCollapsed = !expanded[stock.ticker];
              const isTipOpen = hoveredTicker === stock.ticker;
              const reasons = stock.supportingReasons.slice(0, 3);
              const qual = qualData?.scores?.[stock.ticker];
              const aiDelta = qual?.score ?? 0;
              const displayScore = includeAiNews
                ? getCombinedScore(stock.overallScore, qual)
                : stock.overallScore;
              return (
                <article
                  key={`search-${stock.ticker}`}
                  className={`pick-card search-result-card ${isCollapsed ? 'is-collapsed' : ''}`}
                >
                  <button
                    type="button"
                    className="search-card-remove"
                    aria-label={`Remove ${stock.ticker}`}
                    title={`Remove ${stock.ticker}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveSearchedPick(stock.ticker);
                    }}
                  >
                    <X size={13} />
                  </button>
                  <div
                    className="pick-card-top pick-card-toggle"
                    onClick={() => toggleOne(stock.ticker)}
                    role="button"
                    tabIndex={0}
                    aria-expanded={!isCollapsed}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleOne(stock.ticker);
                      }
                    }}
                  >
                    <div className="pick-identity">
                      <span className="expand-chevron" aria-hidden="true">
                        {isCollapsed ? <ChevronRight size={18} /> : <ChevronDown size={18} />}
                      </span>
                      {newlyAddedRanks[stock.ticker] > 0 && (
                        <div
                          className="pick-rank search-rank score-tip-wrap"
                          tabIndex={0}
                          onClick={(e) => e.stopPropagation()}
                        >
                          #{newlyAddedRanks[stock.ticker]}
                          <span className="score-tip-popover search-rank-tip" role="tooltip">
                            <strong>Overall Rank #{newlyAddedRanks[stock.ticker]}</strong>
                            <span>
                              {stock.ticker} ranks <strong>#{newlyAddedRanks[stock.ticker]}</strong> across all tracked
                              stocks and funds in Market Metric based on its model score (
                              {stock.overallScore.toFixed(1)}/100).
                            </span>
                          </span>
                        </div>
                      )}
                      <div className="pick-identity-text">
                        <div className="pick-ticker-row">
                          <span className="pick-ticker">{stock.ticker}</span>
                          <AssetTypeBadge type={stock.assetType} />
                          {stock.modelVersion === 'MM-BrowserTech-v1' && (
                            <span
                              className="badge"
                              style={{
                                background: 'rgba(245, 158, 11, 0.16)',
                                color: '#fcd34d',
                                border: '1px solid rgba(245, 158, 11, 0.45)',
                                fontWeight: 700,
                              }}
                              title="Live browser price & technical estimate only — not ranked or scored with fundamentals or AI news."
                            >
                              Partial Live Lookup
                            </span>
                          )}
                          <div
                            className="risk-tip-wrap"
                            tabIndex={0}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`${risk.text} explanation for ${stock.ticker}`}
                          >
                            <span className={`badge risk-badge-interactive ${risk.cls}`}>
                              {risk.text}
                            </span>
                            <div className="risk-tip-popover" role="tooltip">
                              <div className="risk-tip-title">
                                {risk.text} ({stock.riskScore}/100)
                              </div>
                              <p className="risk-tip-summary">{risk.summary}</p>
                              <div className="risk-tip-stats tabular">
                                <div>
                                  <span className="risk-tip-stat-label">Volatility</span>
                                  <span className="risk-tip-stat-val">
                                    {stock.annualizedVolatilityPct.toFixed(0)}%
                                  </span>
                                </div>
                                <div>
                                  <span className="risk-tip-stat-label">1Y Max Drop</span>
                                  <span className="risk-tip-stat-val">
                                    {stock.maxDrawdown1YPct.toFixed(0)}%
                                  </span>
                                </div>
                                <div>
                                  <span className="risk-tip-stat-label">Beta</span>
                                  <span className="risk-tip-stat-val">
                                    {stock.fundamentals.beta != null
                                      ? stock.fundamentals.beta.toFixed(2)
                                      : '—'}
                                  </span>
                                </div>
                              </div>
                              {stock.riskFactors[0] && (
                                <p className="risk-tip-factor">Key factor: {stock.riskFactors[0]}</p>
                              )}
                            </div>
                          </div>

                          <div
                            className="why-buy-wrap"
                            onMouseEnter={() => setHoveredTicker(stock.ticker)}
                            onMouseLeave={() =>
                              setHoveredTicker((prev) => (prev === stock.ticker ? null : prev))
                            }
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="why-buy-trigger"
                              aria-label={`Why ${stock.ticker} is ranked here`}
                              onFocus={() => setHoveredTicker(stock.ticker)}
                              onBlur={() =>
                                setHoveredTicker((prev) => (prev === stock.ticker ? null : prev))
                              }
                            >
                              <Sparkles size={13} />
                              <span>Why buy?</span>
                            </button>

                            {isTipOpen && (
                              <div className="why-buy-popover" role="tooltip">
                                <div className="why-buy-title">
                                  Why {stock.ticker} looks strong
                                </div>
                                <div className="ai-breakdown-box tabular">
                                  <div className="ai-breakdown-row">
                                    <span>Numerical (Quant)</span>
                                    <strong>{stock.overallScore.toFixed(1)}</strong>
                                  </div>
                                  <div className="ai-breakdown-row">
                                    <span>AI News &amp; Policy</span>
                                    <strong
                                      className={
                                        !hasRealAiScore(qual)
                                          ? 'text-muted'
                                          : aiDelta > 0
                                          ? 'text-pos'
                                          : aiDelta < 0
                                          ? 'text-warn'
                                          : 'text-muted'
                                      }
                                    >
                                      {hasRealAiScore(qual) ? fmtSigned(aiDelta) : 'Not available'}
                                    </strong>
                                  </div>
                                  <div className="ai-breakdown-row ai-breakdown-row-total">
                                    <span>Combined Score</span>
                                    <strong>{getCombinedScore(stock.overallScore, qual).toFixed(1)}</strong>
                                  </div>
                                </div>
                                {reasons.length > 0 ? (
                                  <ul className="why-buy-list">
                                    {reasons.map((r, i) => (
                                      <li key={i}>{r}</li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="why-buy-empty">
                                    Multi-factor score ({stock.overallScore.toFixed(0)}/100) in{' '}
                                    {stock.sector}.
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="pick-name">{stock.name}</div>
                      </div>
                    </div>

                    <div className="pick-right-summary">
                      {isCollapsed && (
                        <div className="pick-compact-outlook">
                          {HORIZON_META.map(({ key, title, fallbackRange }) => {
                            const hp = stock.predictions[key];
                            const shortLabel = title.split('-')[0];
                            const windowRange = hp.label || fallbackRange;
                            return (
                              <span
                                key={key}
                                className="compact-horizon-pill score-tip-wrap tabular"
                                tabIndex={0}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className="compact-horizon-key">{shortLabel}:</span>{' '}
                                <strong
                                  className={hp.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}
                                >
                                  {fmtPct(hp.expectedReturnPct)}
                                </strong>
                                <span className="score-tip-popover" role="tooltip">
                                  <strong>
                                    {title} ({windowRange})
                                  </strong>
                                  <span>
                                    Estimated return of{' '}
                                    <strong
                                      className={
                                        hp.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'
                                      }
                                    >
                                      {fmtPct(hp.expectedReturnPct)}
                                    </strong>{' '}
                                    over the next {windowRange.toLowerCase()}, with a{' '}
                                    <strong>{Math.round(hp.outperformanceProbability)}%</strong>{' '}
                                    chance of beating {stock.benchmarkTicker}.
                                  </span>
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      <div className="pick-score-pair">
                        {stock.modelVersion !== 'MM-BrowserTech-v1' && <AiSignalTile qual={qual} />}
                        <div className="pick-price-block">
                        <div
                          className="score-tip-wrap"
                          tabIndex={0}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="pick-score tabular text-sky">
                            {displayScore.toFixed(0)}
                            <span className="pick-score-denom">/100</span>
                          </div>
                          {includeAiNews && (
                            <div className="ai-delta-line tabular">
                              Quant {stock.overallScore.toFixed(0)} · AI {fmtSigned(aiDelta)}
                            </div>
                          )}
                          <span className="score-tip-popover" role="tooltip">
                            <strong>
                              {includeAiNews
                                ? `Combined Score (${displayScore.toFixed(1)}/100)`
                                : `Model Score (${stock.overallScore.toFixed(1)}/100)`}
                            </strong>
                            <span>
                              {includeAiNews
                                ? `Pure numerical quant score (${stock.overallScore.toFixed(1)}) plus time-decayed AI news & policy modifier (${fmtSigned(aiDelta)}). Clamped between 0 and 100.`
                                : 'Combines 15 factors—momentum, trend, valuation, quality, growth, income, and volatility—into one ranking. Higher means stronger historical odds of beating the benchmark, not a guarantee.'}
                            </span>
                            {!includeAiNews && (
                              <span className="ai-tip-scale">
                                AI does not factor into this calculation
                              </span>
                            )}
                          </span>
                        </div>

                        {(stock.modelVersion !== 'MM-BrowserTech-v1' ||
                          stock.fundamentals.peRatio != null ||
                          stock.fundamentals.expenseRatio != null) && (
                          <div
                            className="score-tip-wrap"
                            tabIndex={0}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="pick-change tabular text-muted score-sub-hover">
                              {stock.fundamentals.peRatio != null
                                ? `P/E ${stock.fundamentals.peRatio.toFixed(1)}`
                                : stock.fundamentals.expenseRatio != null
                                ? `Fee ${stock.fundamentals.expenseRatio.toFixed(2)}%`
                                : 'Quant Score'}
                            </div>
                            <span className="score-tip-popover" role="tooltip">
                              <strong>
                                {stock.fundamentals.peRatio != null
                                  ? 'P/E Ratio'
                                  : stock.fundamentals.expenseRatio != null
                                  ? 'Expense Ratio'
                                  : 'Quant Score'}
                              </strong>
                              <span>
                                {stock.fundamentals.peRatio != null
                                  ? METRIC_DESCRIPTIONS.pe
                                  : stock.fundamentals.expenseRatio != null
                                  ? METRIC_DESCRIPTIONS.expenseRatio
                                  : 'Composite multi-factor ranking score out of 100.'}
                              </span>
                            </span>
                          </div>
                        )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <>
                      {stock.modelVersion === 'MM-BrowserTech-v1' && (
                        <div
                          className="search-error-banner"
                          style={{
                            background: 'rgba(245, 158, 11, 0.12)',
                            border: '1px solid rgba(245, 158, 11, 0.48)',
                            color: '#fde68a',
                            fontSize: 13,
                            marginBottom: 12,
                          }}
                        >
                          <span>
                            <strong style={{ color: '#fef3c7' }}>Partial Live Lookup — Different Methodology:</strong>{' '}
                            {stock.ticker} isn&apos;t in the 100 tracked symbols, so this card shows live{' '}
                            <strong>price &amp; technical estimates only</strong> fetched in your browser. It is
                            not ranked, does not include fundamentals (P/E, cash flow) or AI news scores, and
                            uses simplified technical weights instead of the server&apos;s walk-forward ML model.
                          </span>
                        </div>
                      )}
                      <div className="prognosis-grid">
                        {HORIZON_META.map(({ key, title, fallbackRange }) => {
                          const hp = stock.predictions[key];
                          const outlook = getOutlook(hp);
                          return (
                            <div key={key} className="prognosis-box">
                              <div className="prognosis-header">
                                <span className="prognosis-title">{title}</span>
                                <span className="prognosis-range">
                                  {hp.label || fallbackRange}
                                </span>
                              </div>
                              <div
                                className={`prognosis-return tabular ${
                                  hp.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'
                                }`}
                              >
                                {fmtPct(hp.expectedReturnPct)}
                              </div>
                              <div className="prognosis-meta">
                                <span className={`outlook-pill outlook-${outlook.tone}`}>
                                  {outlook.label}
                                </span>
                                <span className="prognosis-prob tabular">
                                  {Math.round(hp.outperformanceProbability)}% beat odds
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="key-metrics-strip">
                        {(stock.modelVersion !== 'MM-BrowserTech-v1' || stock.fundamentals.peRatio != null) && (
                          <div className="metric-chip">
                            <MetricLabel
                              label="P/E Ratio"
                              description={METRIC_DESCRIPTIONS.pe}
                              align="left"
                            />
                            <span className="metric-chip-value tabular">
                              {fmtRatio(stock.fundamentals.peRatio)}
                            </span>
                          </div>
                        )}
                        {(stock.modelVersion !== 'MM-BrowserTech-v1' || stock.fundamentals.forwardPe != null) && (
                          <div className="metric-chip">
                            <MetricLabel
                              label="Forward P/E"
                              description={METRIC_DESCRIPTIONS.fwdPe}
                            />
                            <span className="metric-chip-value tabular">
                              {fmtRatio(stock.fundamentals.forwardPe)}
                            </span>
                          </div>
                        )}
                        {(stock.modelVersion !== 'MM-BrowserTech-v1' || stock.fundamentals.marketCapBillions != null) && (
                          <div className="metric-chip">
                            <MetricLabel
                              label="Market Cap"
                              description={METRIC_DESCRIPTIONS.marketCap}
                            />
                            <span className="metric-chip-value tabular">
                              {fmtMarketCap(stock.fundamentals.marketCapBillions)}
                            </span>
                          </div>
                        )}
                        {(stock.modelVersion !== 'MM-BrowserTech-v1' || stock.fundamentals.dividendYield != null) && (
                          <div className="metric-chip">
                            <MetricLabel
                              label="Div. Yield"
                              description={METRIC_DESCRIPTIONS.divYield}
                            />
                            <span className="metric-chip-value tabular">
                              {stock.fundamentals.dividendYield != null
                                ? `${stock.fundamentals.dividendYield.toFixed(2)}%`
                                : '—'}
                            </span>
                          </div>
                        )}
                        {(stock.modelVersion !== 'MM-BrowserTech-v1' ||
                          (stock.assetType !== 'STOCK' && stock.fundamentals.expenseRatio != null) ||
                          stock.fundamentals.revenueGrowthYoY != null) && (
                          <div className="metric-chip">
                            {stock.assetType !== 'STOCK' && stock.fundamentals.expenseRatio != null ? (
                              <>
                                <MetricLabel
                                  label="Expense Ratio"
                                  description={METRIC_DESCRIPTIONS.expenseRatio}
                                />
                                <span className="metric-chip-value tabular">
                                  {stock.fundamentals.expenseRatio.toFixed(2)}%
                                </span>
                              </>
                            ) : (
                              <>
                                <MetricLabel
                                  label="Rev. Growth"
                                  description={METRIC_DESCRIPTIONS.revGrowth}
                                />
                                <span
                                  className={`metric-chip-value tabular ${
                                    (stock.fundamentals.revenueGrowthYoY ?? 0) >= 0
                                      ? 'text-pos'
                                      : 'text-neg'
                                  }`}
                                >
                                  {fmtPct(stock.fundamentals.revenueGrowthYoY)}
                                </span>
                              </>
                            )}
                          </div>
                        )}
                        {(stock.modelVersion !== 'MM-BrowserTech-v1' || stock.fundamentals.beta != null) && (
                          <div className="metric-chip">
                            <MetricLabel
                              label="Beta"
                              description={METRIC_DESCRIPTIONS.beta}
                              align="right"
                            />
                            <span className="metric-chip-value tabular">
                              {stock.fundamentals.beta != null
                                ? stock.fundamentals.beta.toFixed(2)
                                : '—'}
                            </span>
                          </div>
                        )}
                      </div>

                      {stock.modelVersion !== 'MM-BrowserTech-v1' && (
                        <AiCatalystsPanel ticker={stock.ticker} qual={qual} />
                      )}

                      <div className="pick-card-footer">
                        <span className="pick-reason">
                          {stock.supportingReasons[0] ??
                            `${stock.sector} · Score ${stock.overallScore.toFixed(0)}/100`}
                        </span>
                        <button
                          type="button"
                          className="pick-detail-link"
                          onClick={() => onViewDetails(stock.ticker)}
                        >
                          Details <ChevronRight size={15} />
                        </button>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </CollapsibleSection>
        )}
        <CollapsibleSection
          title="Today's Top 5"
          isOpen={topFiveOpen}
          onToggle={setTopFiveOpen}
        >
        {picks.map((stock, idx) => {
          const risk = riskLabel(stock.riskRating);
          const isCollapsed = !expanded[stock.ticker];
          const isTipOpen = hoveredTicker === stock.ticker;
          const reasons = stock.supportingReasons.slice(0, 3);
          const qual = qualData?.scores?.[stock.ticker];
          const aiDelta = qual?.score ?? 0;
          const displayScore = includeAiNews
            ? getCombinedScore(stock.overallScore, qual)
            : stock.overallScore;

          return (
            <article key={stock.ticker} className={`pick-card ${isCollapsed ? 'is-collapsed' : ''}`}>
              <div
                className="pick-card-top pick-card-toggle"
                onClick={() => toggleOne(stock.ticker)}
                role="button"
                tabIndex={0}
                aria-expanded={!isCollapsed}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggleOne(stock.ticker);
                  }
                }}
              >
                <div className="pick-identity">
                  <span className="expand-chevron" aria-hidden="true">
                    {isCollapsed ? <ChevronRight size={18} /> : <ChevronDown size={18} />}
                  </span>
                  <div className="pick-rank">{idx + 1}</div>
                  <div className="pick-identity-text">
                    <div className="pick-ticker-row">
                      <span className="pick-ticker">{stock.ticker}</span>
                      <AssetTypeBadge type={stock.assetType} />
                      <div
                        className="risk-tip-wrap"
                        tabIndex={0}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`${risk.text} explanation for ${stock.ticker}`}
                      >
                        <span className={`badge risk-badge-interactive ${risk.cls}`}>
                          {risk.text}
                        </span>
                        <div className="risk-tip-popover" role="tooltip">
                          <div className="risk-tip-title">
                            {risk.text} ({stock.riskScore}/100)
                          </div>
                          <p className="risk-tip-summary">{risk.summary}</p>
                          <div className="risk-tip-stats tabular">
                            <div>
                              <span className="risk-tip-stat-label">Volatility</span>
                              <span className="risk-tip-stat-val">
                                {stock.annualizedVolatilityPct.toFixed(0)}%
                              </span>
                            </div>
                            <div>
                              <span className="risk-tip-stat-label">1Y Max Drop</span>
                              <span className="risk-tip-stat-val">
                                {stock.maxDrawdown1YPct.toFixed(0)}%
                              </span>
                            </div>
                            <div>
                              <span className="risk-tip-stat-label">Beta</span>
                              <span className="risk-tip-stat-val">
                                {stock.fundamentals.beta != null
                                  ? stock.fundamentals.beta.toFixed(2)
                                  : '—'}
                              </span>
                            </div>
                          </div>
                          {stock.riskFactors[0] && (
                            <p className="risk-tip-factor">Key factor: {stock.riskFactors[0]}</p>
                          )}
                        </div>
                      </div>

                      <div
                        className="why-buy-wrap"
                        onMouseEnter={() => setHoveredTicker(stock.ticker)}
                        onMouseLeave={() =>
                          setHoveredTicker((prev) => (prev === stock.ticker ? null : prev))
                        }
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="why-buy-trigger"
                          aria-label={`Why ${stock.ticker} is a good buy`}
                          onFocus={() => setHoveredTicker(stock.ticker)}
                          onBlur={() =>
                            setHoveredTicker((prev) => (prev === stock.ticker ? null : prev))
                          }
                        >
                          <Sparkles size={13} />
                          <span>Why buy?</span>
                        </button>

                        {isTipOpen && (
                          <div className="why-buy-popover" role="tooltip">
                            <div className="why-buy-title">
                              Why {stock.ticker} looks strong
                            </div>
                            <div className="ai-breakdown-box tabular">
                              <div className="ai-breakdown-row">
                                <span>Numerical (Quant)</span>
                                <strong>{stock.overallScore.toFixed(1)}</strong>
                              </div>
                              <div className="ai-breakdown-row">
                                <span>AI News &amp; Policy</span>
                                <strong
                                  className={
                                    !hasRealAiScore(qual)
                                      ? 'text-muted'
                                      : aiDelta > 0
                                      ? 'text-pos'
                                      : aiDelta < 0
                                      ? 'text-warn'
                                      : 'text-muted'
                                  }
                                >
                                  {hasRealAiScore(qual) ? fmtSigned(aiDelta) : 'Not available'}
                                </strong>
                              </div>
                              <div className="ai-breakdown-row ai-breakdown-row-total">
                                <span>Combined Score</span>
                                <strong>{getCombinedScore(stock.overallScore, qual).toFixed(1)}</strong>
                              </div>
                            </div>
                            {reasons.length > 0 ? (
                              <ul className="why-buy-list">
                                {reasons.map((r, i) => (
                                  <li key={i}>{r}</li>
                                ))}
                              </ul>
                            ) : (
                              <p className="why-buy-empty">
                                High multi-factor score ({stock.overallScore.toFixed(0)}/100) in{' '}
                                {stock.sector}.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="pick-name">{stock.name}</div>
                  </div>
                </div>

                <div className="pick-right-summary">
                  {isCollapsed && (
                    <div className="pick-compact-outlook">
                      {HORIZON_META.map(({ key, title, fallbackRange }) => {
                        const hp = stock.predictions[key];
                        const shortLabel = title.split('-')[0];
                        const windowRange = hp.label || fallbackRange;
                        return (
                          <span
                            key={key}
                            className="compact-horizon-pill score-tip-wrap tabular"
                            tabIndex={0}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="compact-horizon-key">{shortLabel}:</span>{' '}
                            <strong
                              className={hp.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}
                            >
                              {fmtPct(hp.expectedReturnPct)}
                            </strong>
                            <span className="score-tip-popover" role="tooltip">
                              <strong>
                                {title} ({windowRange})
                              </strong>
                              <span>
                                Estimated return of{' '}
                                <strong
                                  className={hp.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}
                                >
                                  {fmtPct(hp.expectedReturnPct)}
                                </strong>{' '}
                                over the next {windowRange.toLowerCase()}, with a{' '}
                                <strong>{Math.round(hp.outperformanceProbability)}%</strong> chance
                                of beating {stock.benchmarkTicker}.
                              </span>
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <div className="pick-score-pair">
                    <AiSignalTile qual={qual} />
                    <div className="pick-price-block">
                    <div
                      className="score-tip-wrap"
                      tabIndex={0}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="pick-score tabular text-sky">
                        {displayScore.toFixed(0)}
                        <span className="pick-score-denom">/100</span>
                      </div>
                      {includeAiNews && (
                        <div className="ai-delta-line tabular">
                          Quant {stock.overallScore.toFixed(0)} · AI {fmtSigned(aiDelta)}
                        </div>
                      )}
                      <span className="score-tip-popover" role="tooltip">
                        <strong>
                          {includeAiNews
                            ? `Combined Score (${displayScore.toFixed(1)}/100)`
                            : `Model Score (${stock.overallScore.toFixed(1)}/100)`}
                        </strong>
                        <span>
                          {includeAiNews
                            ? `Pure numerical quant score (${stock.overallScore.toFixed(1)}) plus time-decayed AI news & policy modifier (${fmtSigned(aiDelta)}). Clamped between 0 and 100.`
                            : 'Combines 15 factors—momentum, trend, valuation, quality, growth, income, and volatility—into one ranking. Higher means stronger historical odds of beating the benchmark, not a guarantee.'}
                        </span>
                        {!includeAiNews && (
                          <span className="ai-tip-scale">
                            AI does not factor into this calculation
                          </span>
                        )}
                      </span>
                    </div>

                    <div
                      className="score-tip-wrap"
                      tabIndex={0}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="pick-change tabular text-muted score-sub-hover">
                        {stock.fundamentals.peRatio != null
                          ? `P/E ${stock.fundamentals.peRatio.toFixed(1)}`
                          : stock.fundamentals.expenseRatio != null
                          ? `Fee ${stock.fundamentals.expenseRatio.toFixed(2)}%`
                          : 'Quant Score'}
                      </div>
                      <span className="score-tip-popover" role="tooltip">
                        <strong>
                          {stock.fundamentals.peRatio != null
                            ? 'P/E Ratio'
                            : stock.fundamentals.expenseRatio != null
                            ? 'Expense Ratio'
                            : 'Quant Score'}
                        </strong>
                        <span>
                          {stock.fundamentals.peRatio != null
                            ? METRIC_DESCRIPTIONS.pe
                            : stock.fundamentals.expenseRatio != null
                            ? METRIC_DESCRIPTIONS.expenseRatio
                            : 'Composite multi-factor ranking score out of 100.'}
                        </span>
                      </span>
                    </div>
                    </div>
                  </div>
                </div>
              </div>

              {!isCollapsed && (
                <>
                  <div className="prognosis-grid">
                    {HORIZON_META.map(({ key, title, fallbackRange }) => {
                      const hp = stock.predictions[key];
                      const outlook = getOutlook(hp);
                      return (
                        <div key={key} className="prognosis-box">
                          <div className="prognosis-header">
                            <span className="prognosis-title">{title}</span>
                            <span className="prognosis-range">{hp.label || fallbackRange}</span>
                          </div>
                          <div
                            className={`prognosis-return tabular ${
                              hp.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'
                            }`}
                          >
                            {fmtPct(hp.expectedReturnPct)}
                          </div>
                          <div className="prognosis-meta">
                            <span className={`outlook-pill outlook-${outlook.tone}`}>
                              {outlook.label}
                            </span>
                            <span className="prognosis-prob tabular">
                              {Math.round(hp.outperformanceProbability)}% beat odds
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="key-metrics-strip">
                    <div className="metric-chip">
                      <MetricLabel label="P/E Ratio" description={METRIC_DESCRIPTIONS.pe} align="left" />
                      <span className="metric-chip-value tabular">
                        {fmtRatio(stock.fundamentals.peRatio)}
                      </span>
                    </div>
                    <div className="metric-chip">
                      <MetricLabel label="Forward P/E" description={METRIC_DESCRIPTIONS.fwdPe} />
                      <span className="metric-chip-value tabular">
                        {fmtRatio(stock.fundamentals.forwardPe)}
                      </span>
                    </div>
                    <div className="metric-chip">
                      <MetricLabel label="Market Cap" description={METRIC_DESCRIPTIONS.marketCap} />
                      <span className="metric-chip-value tabular">
                        {fmtMarketCap(stock.fundamentals.marketCapBillions)}
                      </span>
                    </div>
                    <div className="metric-chip">
                      <MetricLabel label="Div. Yield" description={METRIC_DESCRIPTIONS.divYield} />
                      <span className="metric-chip-value tabular">
                        {stock.fundamentals.dividendYield != null
                          ? `${stock.fundamentals.dividendYield.toFixed(2)}%`
                          : '—'}
                      </span>
                    </div>
                    <div className="metric-chip">
                      {stock.assetType !== 'STOCK' && stock.fundamentals.expenseRatio != null ? (
                        <>
                          <MetricLabel
                            label="Expense Ratio"
                            description={METRIC_DESCRIPTIONS.expenseRatio}
                          />
                          <span className="metric-chip-value tabular">
                            {stock.fundamentals.expenseRatio.toFixed(2)}%
                          </span>
                        </>
                      ) : (
                        <>
                          <MetricLabel
                            label="Rev. Growth"
                            description={METRIC_DESCRIPTIONS.revGrowth}
                          />
                          <span
                            className={`metric-chip-value tabular ${
                              (stock.fundamentals.revenueGrowthYoY ?? 0) >= 0 ? 'text-pos' : 'text-neg'
                            }`}
                          >
                            {fmtPct(stock.fundamentals.revenueGrowthYoY)}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="metric-chip">
                      <MetricLabel label="Beta" description={METRIC_DESCRIPTIONS.beta} align="right" />
                      <span className="metric-chip-value tabular">
                        {stock.fundamentals.beta != null ? stock.fundamentals.beta.toFixed(2) : '—'}
                      </span>
                    </div>
                  </div>

                  <AiCatalystsPanel ticker={stock.ticker} qual={qual} />

                  <div className="pick-card-footer">
                    <span className="pick-reason">
                      {stock.supportingReasons[0] ??
                        `${stock.sector} · Score ${stock.overallScore.toFixed(0)}/100`}
                    </span>
                    <button
                      type="button"
                      className="pick-detail-link"
                      onClick={() => onViewDetails(stock.ticker)}
                    >
                      Details <ChevronRight size={15} />
                    </button>
                  </div>
                </>
              )}
            </article>
          );
        })}
        </CollapsibleSection>
      </div>

      {/* Collapsible "How Market Metric Works" card (collapsed by default) */}
      <section id="how-it-works" className="about-card">
        <button
          type="button"
          className="about-card-toggle"
          onClick={() => setAboutOpen((prev) => !prev)}
          aria-expanded={aboutOpen}
        >
          <span className="expand-chevron" aria-hidden="true">
            {aboutOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
          </span>
          <div className="about-card-titles">
            <span className="about-card-title">How Market Metric Works</span>
            <span className="about-card-sub">
              What this app does and how it makes its predictions
            </span>
          </div>
        </button>

        {aboutOpen && (
          <div className="about-card-body">
            <div className="about-grid">
              <div className="about-block">
                <h3 className="about-heading">What This App Does</h3>
                <p className="about-text">
                  Market Metric scans individual stocks, ETFs, index funds, and mutual funds using
                  historical market prices and financial fundamentals, then highlights the{' '}
                  <strong>Top 5 Picks</strong> with plain-English short, medium, and long-term
                  outlooks. Every day it saves those picks as locked snapshots so you can verify how
                  they actually performed on the <strong>Prediction History</strong> page.
                </p>
              </div>

              <div className="about-block">
                <h3 className="about-heading">How Predictions Are Made</h3>
                <ul className="about-list">
                  <li>
                    <strong>15 evidence-based factors:</strong> Scores each stock or fund on price
                    momentum, trend strength, valuation (P/E, cash flow), business quality, growth,
                    dividends, and volatility.
                  </li>
                  <li>
                    <strong>No peeking ahead:</strong> Models are trained using walk-forward testing
                    on past data only, adjusting for whether the market is bullish, bearish,
                    sideways, or volatile.
                  </li>
                  <li>
                    <strong>Return &amp; risk kept separate:</strong> Estimates expected return and
                    the odds of beating its benchmark (like SPY) separately from downside risk.
                  </li>
                  <li>
                    <strong>Numerical vs. AI news kept separate:</strong> The quant score stays pure,
                    while an optional bounded AI modifier (-10 to +10) tracks time-decayed news and
                    policy catalysts. Toggle between <em>Quant Only</em> and <em>Quant + AI</em> above.
                  </li>
                </ul>
              </div>
            </div>

            <p className="about-note">
              <strong>Where benchmarks come from:</strong> Each pick is matched to a market
              benchmark—such as <strong>SPY</strong> (S&amp;P 500) for broad US stocks &amp; funds,{' '}
              <strong>QQQ</strong> (Nasdaq-100) for tech/growth stocks, or <strong>BND</strong> for
              bond funds—using split- and dividend-adjusted total-return prices from{' '}
              <strong>Yahoo Finance</strong>. You can hover over any <em>Beat / Trailed</em> badge
              in <strong>Prediction History</strong> to see the exact benchmark comparison.
            </p>

            <p className="about-note">
              Data comes from Yahoo Finance total-return price history and FRED macroeconomic
              indicators (falling back to cached history when offline). All forecasts are
              probability-based estimates—not guarantees or financial advice.
            </p>
          </div>
        )}
      </section>

      {trackedAssets.length > 0 && (
        <section className="about-card" id="tracked-symbols">
          <button
            type="button"
            className="about-card-toggle"
            onClick={() => setSymbolsOpen((prev) => !prev)}
            aria-expanded={symbolsOpen}
          >
            <div className="about-card-title-row">
              <span className="about-card-title">
                View all {trackedAssets.length} tracked symbols (full fundamentals &amp; AI news)
              </span>
            </div>
            {symbolsOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
          </button>

          {symbolsOpen && (
            <div className="about-card-body">
              <p className="about-note" style={{ marginTop: 0, marginBottom: 14 }}>
                Every symbol below is pre-analyzed each weekday with full fundamentals and AI news
                scores. Click any ticker to load its card above. Symbols outside this list use live
                browser price &amp; technical lookup.
              </p>
              {(
                [
                  ['STOCK', 'Stocks'],
                  ['ETF', 'ETFs'],
                  ['INDEX_FUND', 'Index Funds'],
                  ['MUTUAL_FUND', 'Mutual Funds'],
                ] as const
              ).map(([typeKey, label]) => {
                const group = trackedAssets
                  .filter((a) => a.assetType === typeKey)
                  .sort((a, b) => a.ticker.localeCompare(b.ticker));
                if (group.length === 0) return null;
                return (
                  <div key={typeKey} style={{ marginBottom: 14 }}>
                    <h3 className="about-heading" style={{ marginBottom: 8 }}>
                      {label} ({group.length})
                    </h3>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {group.map((asset) => (
                        <button
                          key={asset.ticker}
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{
                            padding: '4px 9px',
                            fontSize: 12,
                            border: '1px solid var(--border)',
                            borderRadius: 6,
                          }}
                          title={`${asset.name} — Score ${asset.overallScore.toFixed(0)}/100`}
                          onClick={() => {
                            handleSelectSymbol(asset.ticker);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        >
                          <strong className="text-sky">{asset.ticker}</strong>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
