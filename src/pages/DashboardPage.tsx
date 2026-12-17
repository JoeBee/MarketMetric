import React, { useState } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  ChevronsDownUp,
  ChevronsUpDown,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { DashboardResponse, HorizonKey } from '../../shared/types';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { InfoTooltip } from '../components/InfoTooltip';
import { fmtPct, fmtTimestamp, RegimeBadge } from '../components/MetricBadge';
import { OpportunityCard } from '../components/OpportunityCard';

interface DashboardPageProps {
  data: DashboardResponse | null;
  loading: boolean;
  onDrillDown: (ticker: string) => void;
  onNavigate: (tab: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  data,
  loading,
  onDrillDown,
  onNavigate,
}) => {
  const [selectedHorizon, setSelectedHorizon] = useState<HorizonKey>('medium');
  const [openSections, setOpenSections] = useState({
    disclaimer: true,
    kpis: true,
    opportunities: true,
    verification: true,
  });
  const [collapsedCards, setCollapsedCards] = useState<Record<string, boolean>>({});

  if (loading && !data) {
    return (
      <div className="card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-secondary)' }}>
        Running walk-forward backtest and scoring stocks, ETFs, index funds, and mutual funds...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="card" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
        Unable to load dashboard data. Please click Refresh Data above.
      </div>
    );
  }

  const { top5, marketRegime, modelSummary, dataStatus, settings } = data;
  const stockCount = top5.filter((t) => t.assetType === 'STOCK').length;
  const fundCount = top5.length - stockCount;

  const allSectionsOpen = Object.values(openSections).every(Boolean);
  const toggleAllSections = () => {
    const next = !allSectionsOpen;
    setOpenSections({
      disclaimer: next,
      kpis: next,
      opportunities: next,
      verification: next,
    });
  };

  const anyCardExpanded = top5.some((t) => !collapsedCards[t.ticker]);
  const toggleAllCards = () => {
    if (anyCardExpanded) {
      const next: Record<string, boolean> = {};
      for (const t of top5) next[t.ticker] = true;
      setCollapsedCards(next);
    } else {
      setCollapsedCards({});
    }
  };

  return (
    <>
      {/* Top Controls Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
          Click any section header or opportunity chevron to collapse or expand details.
        </div>
        <button type="button" className="btn btn-sm btn-ghost" onClick={toggleAllSections}>
          {allSectionsOpen ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
          {allSectionsOpen ? 'Collapse All Sections' : 'Expand All Sections'}
        </button>
      </div>

      {/* Section 1: Research Disclosure (Collapsible) */}
      <CollapsibleSection
        title="Transparency & Risk Notice"
        badge={<span className="badge badge-amber">Not Financial Advice</span>}
        isOpen={openSections.disclaimer}
        onToggle={(v) => setOpenSections((s) => ({ ...s, disclaimer: v }))}
      >
        <div className="disclaimer-box">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>
            <strong>Evidence-Based Research — Not Financial Advice or Guaranteed Returns:</strong> Rankings reflect empirical historical relationships across 15 backtested indicators. Always review <em>Expected Return</em>, <em>Outperformance Probability</em>, <em>Risk Rating</em>, and <em>Confidence</em> separately before making investment decisions.
          </div>
        </div>
      </CollapsibleSection>

      {/* Section 2: Executive KPI Overview (Collapsible) */}
      <CollapsibleSection
        title="Market & Model Summary"
        subtitle={`Model ${modelSummary.modelVersion} · ${modelSummary.universeAnalyzed} securities screened`}
        badge={<RegimeBadge regime={marketRegime.current} />}
        isOpen={openSections.kpis}
        onToggle={(v) => setOpenSections((s) => ({ ...s, kpis: v }))}
      >
        <div className="grid-4">
          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Activity size={14} className="text-sky" /> Current Market Regime
              </span>
              <InfoTooltip
                title="Market Regime"
                content="Classifies broad market conditions (Bull, Bear, High Volatility, or Sideways) using S&P 500 trend vs. 200-day moving average, VIX volatility, and Treasury credit spreads."
                align="left"
              />
            </div>
            <div style={{ marginTop: 4 }}>
              <RegimeBadge regime={marketRegime.current} />
            </div>
            <div className="kpi-sub">
              {marketRegime.confidencePct}% regime confidence · VIX {marketRegime.vixLevel}
            </div>
          </div>

          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <BarChart3 size={14} className="text-pos" /> Backtested Hit Rate (Med)
              </span>
              <InfoTooltip
                title="Walk-Forward Hit Rate"
                content="Percentage of historical out-of-sample rebalance periods where the model's Top 5 beat the benchmark over the medium-term window, without look-ahead bias."
              />
            </div>
            <div className="kpi-value tabular text-pos">
              {modelSummary.mediumHorizonHitRatePct.toFixed(1)}%
            </div>
            <div className="kpi-sub">
              Out-of-sample beat {settings.defaultBenchmark} ({fmtPct(modelSummary.mediumHorizonAlphaPct)} ann. alpha)
            </div>
          </div>

          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={14} className="text-sky" /> Top 5 Mix
              </span>
              <InfoTooltip
                title="Balanced Stock & Fund Selection"
                content="The Top 5 engine screens individual stocks, ETFs, index funds, and mutual funds and guarantees both stocks and funds are represented when both are enabled in Settings."
              />
            </div>
            <div className="kpi-value tabular">
              {stockCount} Stocks · {fundCount} Funds
            </div>
            <div className="kpi-sub">
              Selected from {modelSummary.universeAnalyzed} screened securities
            </div>
          </div>

          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={14} className="text-sky" /> Data Provenance
              </span>
              <InfoTooltip
                title="Data Source & Freshness"
                content="Shows how many securities are powered by live/delayed Yahoo Finance total-return feeds versus cached SQLite history or offline fallback data."
                align="right"
              />
            </div>
            <div className="kpi-value tabular" style={{ fontSize: 17, marginTop: 4 }}>
              {dataStatus.liveCount + dataStatus.delayedCount > 0
                ? `${dataStatus.liveCount + dataStatus.delayedCount} Live / Delayed`
                : dataStatus.cachedCount > 0
                ? `${dataStatus.cachedCount} Cached`
                : `${dataStatus.fallbackCount} Offline Fallback`}
            </div>
            <div className="kpi-sub">
              Refreshed {fmtTimestamp(dataStatus.lastRefreshAt)}
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* Section 3: Top 5 Investment Opportunities (Collapsible section + Collapsible cards) */}
      <CollapsibleSection
        title="Top 5 Investment Opportunities (Stocks & Funds)"
        subtitle={
          <>
            Ranked by empirically weighted multi-horizon factor models · Risk tolerance profile:{' '}
            <strong>{settings.riskTolerance}</strong>
          </>
        }
        isOpen={openSections.opportunities}
        onToggle={(v) => setOpenSections((s) => ({ ...s, opportunities: v }))}
        rightActions={
          <>
            <button type="button" className="btn btn-sm btn-ghost" onClick={toggleAllCards}>
              {anyCardExpanded ? 'Compact Cards' : 'Expand Cards'}
            </button>
            <div className="pill-group">
              {(
                [
                  ['short', `Short (${settings.horizons.shortMinMonths}–${settings.horizons.shortMaxMonths}M)`],
                  ['medium', `Medium (${settings.horizons.mediumMinMonths}–${settings.horizons.mediumMaxMonths}M)`],
                  ['long', `Long (${settings.horizons.longMinYears}–${settings.horizons.longMaxYears}Y)`],
                ] as [HorizonKey, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`pill-tab ${selectedHorizon === key ? 'active' : ''}`}
                  onClick={() => setSelectedHorizon(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {top5.map((item, idx) => (
            <OpportunityCard
              key={item.ticker}
              item={item}
              displayRank={idx + 1}
              selectedHorizon={selectedHorizon}
              onDrillDown={onDrillDown}
              isExpanded={!collapsedCards[item.ticker]}
              onToggleExpand={() =>
                setCollapsedCards((prev) => ({ ...prev, [item.ticker]: !prev[item.ticker] }))
              }
            />
          ))}
        </div>
      </CollapsibleSection>

      {/* Section 4: Verification & Audit Quick Links (Collapsible) */}
      <CollapsibleSection
        title="Audit & Historical Verification"
        subtitle="Verify past predictions against actual split- and dividend-adjusted market performance"
        isOpen={openSections.verification}
        onToggle={(v) => setOpenSections((s) => ({ ...s, verification: v }))}
      >
        <div
          className="card"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 14.5 }}>
              Want to verify how past Top 5 picks actually performed?
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Every recommendation is stored as an immutable historical snapshot and tracked against actual split- and dividend-adjusted returns.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => onNavigate('history')}>
              View Prediction History
            </button>
            <button className="btn btn-primary" onClick={() => onNavigate('model')}>
              Audit Model Accuracy
            </button>
          </div>
        </div>
      </CollapsibleSection>
    </>
  );
};
