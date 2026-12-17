import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { AssetPrediction, HorizonKey } from '../../shared/types';
import { InfoTooltip } from './InfoTooltip';
import {
  AssetTypeBadge,
  fmtCurrency,
  fmtPct,
  fmtTimestamp,
  FreshnessBadge,
  RiskBadge,
} from './MetricBadge';

interface OpportunityCardProps {
  item: AssetPrediction;
  displayRank: number;
  selectedHorizon: HorizonKey;
  onDrillDown: (ticker: string) => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

export const OpportunityCard: React.FC<OpportunityCardProps> = ({
  item,
  displayRank,
  selectedHorizon,
  onDrillDown,
  isExpanded,
  onToggleExpand,
}) => {
  const [internalExpanded, setInternalExpanded] = useState(true);
  const expanded = isExpanded !== undefined ? isExpanded : internalExpanded;
  const toggle = () => {
    if (onToggleExpand) onToggleExpand();
    else setInternalExpanded((prev) => !prev);
  };

  const activePred = item.predictions[selectedHorizon];
  const highScoreHighRisk =
    item.overallScore >= 65 && (item.riskRating === 'ELEVATED' || item.riskRating === 'HIGH');

  return (
    <article className="opp-card">
      {/* Header Row (always visible; clickable to collapse/expand card details) */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 14,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0, flex: '1 1 320px' }}>
          <button
            type="button"
            className="collapsible-chevron"
            onClick={toggle}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${item.ticker} details` : `Expand ${item.ticker} details`}
            title={expanded ? 'Collapse details' : 'Expand details'}
            style={{ marginTop: 4, cursor: 'pointer' }}
          >
            {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
          <div className="opp-rank-circle">#{displayRank}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span
                style={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.02em', cursor: 'pointer' }}
                onClick={toggle}
              >
                {item.ticker}
              </span>
              <AssetTypeBadge type={item.assetType} />
              <RiskBadge level={item.riskRating} score={item.riskScore} />
              <FreshnessBadge freshness={item.priceProvenance.freshness} source={item.priceProvenance.source} />
            </div>
            <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginTop: 3 }}>
              {item.name}{' '}
              <span style={{ color: 'var(--text-muted)' }}>
                · {item.sector} · Benchmark: {item.benchmarkTicker}
              </span>
            </div>
            {!expanded && (
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 6, fontSize: 12.5 }}>
                <span>
                  Est. ({activePred.label}):{' '}
                  <strong className={`tabular ${activePred.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}`}>
                    {fmtPct(activePred.expectedReturnPct)}
                  </strong>
                </span>
                <span>
                  Beat {item.benchmarkTicker}:{' '}
                  <strong className="tabular text-sky">{activePred.outperformanceProbability.toFixed(1)}%</strong>
                </span>
                <span>
                  Confidence: <strong className="tabular">{activePred.confidenceScore}%</strong>
                </span>
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ textAlign: 'right' }}>
            <div className="tabular" style={{ fontSize: 22, fontWeight: 800 }}>
              {fmtCurrency(item.currentPrice)}
            </div>
            <div
              className={`tabular ${item.dailyChangePct >= 0 ? 'text-pos' : 'text-neg'}`}
              style={{ fontSize: 12.5, fontWeight: 600 }}
            >
              {fmtPct(item.dailyChangePct)} today
            </div>
          </div>

          <div
            style={{
              background: 'rgba(56, 189, 248, 0.1)',
              border: '1px solid rgba(56, 189, 248, 0.3)',
              borderRadius: 12,
              padding: '8px 14px',
              textAlign: 'center',
              minWidth: 96,
            }}
          >
            <div
              style={{
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--text-secondary)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              Quant Score
              <InfoTooltip
                title="Composite Quant Score (0–100)"
                content="Blended multi-horizon predictive score from 15 empirically backtested factors. Higher reflects stronger historical upside odds—it is strictly separate from risk of loss."
                align="right"
              />
            </div>
            <div className="tabular text-sky" style={{ fontSize: 24, fontWeight: 800, lineHeight: 1.15 }}>
              {item.overallScore.toFixed(1)}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>out of 100</div>
          </div>

          {!expanded && (
            <button className="btn btn-primary btn-sm" onClick={() => onDrillDown(item.ticker)}>
              Inspect <ArrowUpRight size={13} />
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <>
          {/* Explicit warning when high score coexists with elevated/high risk */}
          {highScoreHighRisk && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                color: '#fcd34d',
                background: 'rgba(245, 158, 11, 0.08)',
                border: '1px solid rgba(245, 158, 11, 0.24)',
                borderRadius: 9,
                padding: '7px 11px',
              }}
            >
              <ShieldAlert size={15} style={{ flexShrink: 0 }} />
              <span>
                <strong>High Score ≠ Low Risk:</strong> Strong multi-factor return signals coexist with{' '}
                {item.riskRating.toLowerCase()} downside volatility ({item.annualizedVolatilityPct.toFixed(1)}% ann. vol,{' '}
                {item.maxDrawdown1YPct.toFixed(1)}% 1Y max drawdown).
              </span>
            </div>
          )}

          {/* Four Distinct Transparency Pillars */}
          <div className="four-pillars">
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <span>Expected Return ({activePred.label})</span>
                <InfoTooltip
                  title="Expected Return & Uncertainty Band"
                  content="Model point-estimate total return over this horizon alongside its 15th–85th percentile uncertainty range based on asset volatility and historical forecast error."
                  align="left"
                />
              </div>
              <div
                className={`tabular ${activePred.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}`}
                style={{ fontSize: 18, fontWeight: 700 }}
              >
                {fmtPct(activePred.expectedReturnPct)}
              </div>
              <div className="tabular" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                Est. range: {fmtPct(activePred.returnRangeLowPct)} to {fmtPct(activePred.returnRangeHighPct)}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <span>Prob. of Beating {item.benchmarkTicker}</span>
                <InfoTooltip
                  title="Outperformance Probability"
                  content={`Calibrated logistic-regression probability that ${item.ticker} outperforms ${item.benchmarkTicker} over this horizon. 50% is coin-flip neutral; never a guarantee.`}
                />
              </div>
              <div className="tabular text-sky" style={{ fontSize: 18, fontWeight: 700 }}>
                {activePred.outperformanceProbability.toFixed(1)}%
              </div>
              <div className="meter-track" style={{ marginTop: 6 }}>
                <div
                  className="meter-fill"
                  style={{ width: `${activePred.outperformanceProbability}%`, background: 'var(--accent-sky)' }}
                />
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <span>Risk of Loss / Volatility</span>
                <InfoTooltip
                  title="Downside Risk Rating"
                  content="Measures potential loss magnitude using annualized volatility, 1-year maximum drawdown, beta, downside deviation, and leverage—completely independent of expected return."
                />
              </div>
              <div className="tabular" style={{ fontSize: 18, fontWeight: 700 }}>
                {item.riskRating}{' '}
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 500 }}>
                  ({item.riskScore}/100)
                </span>
              </div>
              <div className="meter-track" style={{ marginTop: 6 }}>
                <div
                  className="meter-fill"
                  style={{
                    width: `${item.riskScore}%`,
                    background:
                      item.riskScore < 30
                        ? 'var(--accent-emerald)'
                        : item.riskScore < 55
                        ? 'var(--accent-sky)'
                        : item.riskScore < 74
                        ? 'var(--accent-amber)'
                        : 'var(--accent-rose)',
                  }}
                />
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <span>Prediction Confidence</span>
                <InfoTooltip
                  title="Prediction Confidence (%)"
                  content="Reflects data completeness, feed freshness, agreement across the 15 indicators, and historical model reliability in the current market regime."
                  align="right"
                />
              </div>
              <div className="tabular" style={{ fontSize: 18, fontWeight: 700 }}>
                {activePred.confidenceScore}%
              </div>
              <div className="meter-track" style={{ marginTop: 6 }}>
                <div
                  className="meter-fill"
                  style={{ width: `${activePred.confidenceScore}%`, background: 'var(--accent-indigo)' }}
                />
              </div>
            </div>
          </div>

          {/* 3-Horizon Forecast Strip */}
          <div className="horizon-strip">
            {(['short', 'medium', 'long'] as HorizonKey[]).map((h) => {
              const hp = item.predictions[h];
              const isSelected = h === selectedHorizon;
              return (
                <div key={h} className={`horizon-box ${isSelected ? 'highlighted' : ''}`}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 4,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: isSelected ? 'var(--accent-sky)' : 'var(--text-secondary)',
                      }}
                    >
                      {h === 'short' ? 'Short-Term' : h === 'medium' ? 'Medium-Term' : 'Long-Term'} · {hp.label}
                    </span>
                    <span className="tabular" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Beat {item.benchmarkTicker}: {hp.outperformanceProbability.toFixed(0)}%
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <span
                      className={`tabular ${hp.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}`}
                      style={{ fontSize: 17, fontWeight: 700 }}
                    >
                      {fmtPct(hp.expectedReturnPct)}
                    </span>
                    <span className="tabular" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Alpha {fmtPct(hp.expectedAlphaPct)}
                    </span>
                  </div>
                  <div className="tabular" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                    Band: {fmtPct(hp.returnRangeLowPct)} to {fmtPct(hp.returnRangeHighPct)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Reasons Supporting & Risk Factors */}
          <div className="grid-2" style={{ gap: 14 }}>
            <div className="card-elevated" style={{ padding: 13 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: '#6ee7b7',
                  marginBottom: 8,
                }}
              >
                <CheckCircle2 size={15} />
                Key Reasons Supporting Prediction
              </div>
              <ul className="reason-list">
                {item.supportingReasons.slice(0, 3).map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>

            <div className="card-elevated" style={{ padding: 13 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: '#fda4af',
                  marginBottom: 8,
                }}
              >
                <AlertTriangle size={15} />
                Key Factors That Could Negatively Affect Performance
              </div>
              <ul className="reason-list">
                {item.riskFactors.slice(0, 3).map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Footer Metadata + Drilldown CTA */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
              paddingTop: 4,
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                flexWrap: 'wrap',
                fontSize: 11.5,
                color: 'var(--text-muted)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Clock size={13} /> Analyzed: {fmtTimestamp(item.analyzedAt)}
              </span>
              <span>
                Source: {item.priceProvenance.source} (as of {item.priceProvenance.asOfDate})
              </span>
            </div>

            <button className="btn btn-primary btn-sm" onClick={() => onDrillDown(item.ticker)}>
              <TrendingUp size={14} />
              Inspect Data & Factor Breakdown
              <ArrowUpRight size={14} />
            </button>
          </div>
        </>
      )}
    </article>
  );
};
