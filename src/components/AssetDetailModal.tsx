import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Info,
  Loader2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AssetDetailResponse, HorizonKey } from '../../shared/types';
import { apiClient } from '../api/client';
import { InfoTooltip } from './InfoTooltip';
import {
  AssetTypeBadge,
  fmtCurrency,
  fmtPct,
  fmtTimestamp,
  FreshnessBadge,
  RiskBadge,
} from './MetricBadge';

interface AssetDetailModalProps {
  ticker: string | null;
  onClose: () => void;
  onSnapshotSaved?: (msg: string) => void;
}

export const AssetDetailModal: React.FC<AssetDetailModalProps> = ({
  ticker,
  onClose,
  onSnapshotSaved,
}) => {
  const [detail, setDetail] = useState<AssetDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingSnap, setSavingSnap] = useState(false);
  const [contribHorizon, setContribHorizon] = useState<HorizonKey>('medium');

  useEffect(() => {
    if (!ticker) {
      setDetail(null);
      return;
    }
    let active = true;
    setDetail(null);
    setLoading(true);
    setError(null);
    apiClient
      .getAssetDetail(ticker)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load asset details');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [ticker]);

  if (!ticker) return null;

  const handleSaveSnapshot = async () => {
    if (!detail) return;
    setSavingSnap(true);
    try {
      const res = await apiClient.saveSnapshot(detail.prediction.ticker);
      onSnapshotSaved?.(res.message);
      const updated = await apiClient.getAssetDetail(detail.prediction.ticker);
      setDetail(updated);
    } catch (err) {
      onSnapshotSaved?.(err instanceof Error ? err.message : 'Could not save snapshot');
    } finally {
      setSavingSnap(false);
    }
  };

  const p = detail?.prediction;
  const f = p?.fundamentals;

  const factorChartData = p
    ? [...p.indicators]
        .filter((ind) => ind.rawValue !== null)
        .sort((a, b) => Math.abs(b.contribution[contribHorizon]) - Math.abs(a.contribution[contribHorizon]))
        .slice(0, 10)
        .map((ind) => ({
          name: ind.name.length > 26 ? `${ind.name.slice(0, 24)}…` : ind.name,
          contribution: ind.contribution[contribHorizon],
          zScore: ind.zScore,
          formatted: ind.formattedValue,
        }))
    : [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        {/* Top Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>{p?.ticker ?? ticker}</h2>
              {p && <AssetTypeBadge type={p.assetType} />}
              {p && <RiskBadge level={p.riskRating} score={p.riskScore} />}
              {p && <FreshnessBadge freshness={p.priceProvenance.freshness} source={p.priceProvenance.source} />}
            </div>
            <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--text-secondary)' }}>
              {p?.name ?? 'Loading security analysis...'} {p ? `· ${p.sector} · Benchmark: ${p.benchmarkTicker}` : ''}
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {p && (
              <button className="btn btn-sm" onClick={handleSaveSnapshot} disabled={savingSnap}>
                {savingSnap ? <Loader2 size={14} className="spin" /> : <BookmarkPlus size={14} />}
                Save Immutable Snapshot
              </button>
            )}
            <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        {loading && (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--text-secondary)' }}>
            <Loader2 size={28} className="spin" style={{ marginBottom: 10 }} />
            <div>Running quantitative indicator decomposition for {ticker}...</div>
          </div>
        )}

        {error && (
          <div className="disclaimer-box" style={{ color: '#fda4af', borderColor: 'rgba(244,63,94,0.35)' }}>
            <AlertTriangle size={18} />
            <div>{error}</div>
          </div>
        )}

        {detail && p && f && (
          <>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>{detail.description}</p>

            {/* Key Summary Bar */}
            <div className="grid-4">
              <div className="card-elevated">
                <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span>Current Market Price</span>
                  <InfoTooltip
                    title="Market Price & Freshness"
                    content={`Latest closing/market price from ${p.priceProvenance.source} as of ${p.priceProvenance.asOfDate}.`}
                    align="left"
                  />
                </div>
                <div className="kpi-value tabular">{fmtCurrency(p.currentPrice)}</div>
                <div className={`kpi-sub tabular ${p.dailyChangePct >= 0 ? 'text-pos' : 'text-neg'}`}>
                  {fmtPct(p.dailyChangePct)} daily · As of {p.priceProvenance.asOfDate}
                </div>
              </div>
              <div className="card-elevated">
                <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span>Composite Quant Score</span>
                  <InfoTooltip
                    title="Composite Quant Score"
                    content="0–100 multi-horizon predictive score combining 15 empirically backtested factors. Separate from risk."
                  />
                </div>
                <div className="kpi-value tabular text-sky">{p.overallScore.toFixed(1)} / 100</div>
                <div className="kpi-sub">Rank #{p.rank} in analyzed universe</div>
              </div>
              <div className="card-elevated">
                <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span>Risk & Downside Profile</span>
                  <InfoTooltip
                    title="Risk & Drawdown Profile"
                    content="Computed from realized volatility, 1-year worst peak-to-trough drawdown, downside semideviation, beta, and leverage."
                  />
                </div>
                <div className="kpi-value tabular">{p.riskRating} ({p.riskScore})</div>
                <div className="kpi-sub tabular">
                  Ann. Vol {p.annualizedVolatilityPct.toFixed(1)}% · 1Y DD {p.maxDrawdown1YPct.toFixed(1)}%
                </div>
              </div>
              <div className="card-elevated">
                <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span>Model Confidence</span>
                  <InfoTooltip
                    title="Model Confidence (%)"
                    content="Reflects data completeness, freshness, agreement across factors, and empirical model strength in the current market regime."
                    align="right"
                  />
                </div>
                <div className="kpi-value tabular">{p.confidenceScore}%</div>
                <div className="kpi-sub">Beat {p.benchmarkTicker} Prob: {p.outperformanceProbability.toFixed(1)}%</div>
              </div>
            </div>

            {/* Price Chart vs SMA50, SMA200, Benchmark */}
            <div className="card-elevated">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14.5, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    Adjusted Total Return Price History vs {p.benchmarkTicker} (Split & Dividend Adjusted)
                    <InfoTooltip
                      title="Total Return vs. Moving Averages"
                      content="Plots split- and dividend-adjusted price against its 50-day and 200-day moving averages and its benchmark indexed to the same starting value."
                      align="left"
                    />
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Source: {p.priceProvenance.source} · Includes 50-day & 200-day moving averages
                  </div>
                </div>
              </div>
              <div style={{ width: '100%', height: 270 }}>
                <ResponsiveContainer>
                  <LineChart data={detail.priceHistory} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis
                      dataKey="date"
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      minTickGap={36}
                    />
                    <YAxis
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      domain={['auto', 'auto']}
                      tickFormatter={(v) => `$${v}`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: '1px solid rgba(148,163,184,0.28)',
                        borderRadius: 10,
                        fontSize: 12,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="adjClose" name={`${p.ticker} Adj Price`} stroke="#38bdf8" strokeWidth={2.2} dot={false} />
                    <Line type="monotone" dataKey="sma50" name="50D SMA" stroke="#10b981" strokeWidth={1.4} strokeDasharray="4 3" dot={false} />
                    <Line type="monotone" dataKey="sma200" name="200D SMA" stroke="#f59e0b" strokeWidth={1.4} strokeDasharray="5 5" dot={false} />
                    <Line type="monotone" dataKey="benchmarkNormalized" name={`${p.benchmarkTicker} (Indexed)`} stroke="#94a3b8" strokeWidth={1.3} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Multi-Horizon Predictions Table */}
            <div className="card-elevated">
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                Horizon-Specific Forecasts & Uncertainty Intervals
                <InfoTooltip
                  title="Multi-Horizon Forecasts"
                  content="Each horizon uses its own empirically trained model weights. The 15th–85th percentile range illustrates typical historical return dispersion around the point estimate."
                  align="left"
                />
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Horizon</th>
                      <th>Expected Return</th>
                      <th>15th–85th %ile Range</th>
                      <th>Benchmark ({p.benchmarkTicker})</th>
                      <th>Expected Alpha</th>
                      <th>Beat-Benchmark Prob.</th>
                      <th>Confidence</th>
                      <th>Backtest Hit Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['short', 'medium', 'long'] as HorizonKey[]).map((h) => {
                      const hp = p.predictions[h];
                      return (
                        <tr key={h}>
                          <td style={{ fontWeight: 600 }}>
                            {h === 'short' ? 'Short' : h === 'medium' ? 'Medium' : 'Long'} ({hp.label})
                          </td>
                          <td className={`tabular ${hp.expectedReturnPct >= 0 ? 'text-pos' : 'text-neg'}`} style={{ fontWeight: 700 }}>
                            {fmtPct(hp.expectedReturnPct)}
                          </td>
                          <td className="tabular text-muted">
                            {fmtPct(hp.returnRangeLowPct)} to {fmtPct(hp.returnRangeHighPct)}
                          </td>
                          <td className="tabular">{fmtPct(hp.benchmarkExpectedReturnPct)}</td>
                          <td className={`tabular ${hp.expectedAlphaPct >= 0 ? 'text-pos' : 'text-neg'}`}>
                            {fmtPct(hp.expectedAlphaPct)}
                          </td>
                          <td className="tabular text-sky" style={{ fontWeight: 700 }}>
                            {hp.outperformanceProbability.toFixed(1)}%
                          </td>
                          <td className="tabular">{hp.confidenceScore}%</td>
                          <td className="tabular">{hp.historicalHitRatePct.toFixed(1)}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Indicator Contributions Chart + Fundamentals */}
            <div className="grid-2">
              <div className="card-elevated">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ fontWeight: 700, fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    Factor Contributions (%)
                    <InfoTooltip
                      title="Factor Attribution"
                      content="Shows how much each indicator adds to (green) or subtracts from (red) the asset's expected excess return for the selected horizon."
                      align="left"
                    />
                  </div>
                  <div className="pill-group">
                    {(['short', 'medium', 'long'] as HorizonKey[]).map((h) => (
                      <button
                        key={h}
                        className={`pill-tab ${contribHorizon === h ? 'active' : ''}`}
                        onClick={() => setContribHorizon(h)}
                      >
                        {h.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
                <div style={{ width: '100%', height: 260 }}>
                  <ResponsiveContainer>
                    <BarChart data={factorChartData} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                      <XAxis type="number" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                      <YAxis type="category" dataKey="name" width={145} tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                      <ReferenceLine x={0} stroke="#64748b" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          border: '1px solid rgba(148,163,184,0.28)',
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="contribution" name="Model Alpha Contrib (%)">
                        {factorChartData.map((entry, idx) => (
                          <Cell key={idx} fill={entry.contribution >= 0 ? '#10b981' : '#f43f5e'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="card-elevated">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    Underlying Fundamental Metrics
                    <InfoTooltip
                      title="Reported Fundamentals"
                      content="Valuation multiples, cash flow yield, capital efficiency (ROIC), growth, leverage, dividend yield, analyst revisions, and fund expense ratios used by the factor engine."
                    />
                  </div>
                  <FreshnessBadge freshness={f.provenance.freshness} source={f.provenance.source} />
                </div>
                <div className="grid-2" style={{ gap: 10 }}>
                  {(() => {
                    const rows = (
                      [
                        ['Trailing P/E', f.peRatio != null ? `${f.peRatio.toFixed(1)}x` : null],
                        ['Forward P/E', f.forwardPe != null ? `${f.forwardPe.toFixed(1)}x` : null],
                        ['Price / Sales', f.priceToSales != null ? `${f.priceToSales.toFixed(2)}x` : null],
                        ['Price / Book', f.priceToBook != null ? `${f.priceToBook.toFixed(2)}x` : null],
                        ['Free Cash Flow Yield', f.fcfYield != null ? `${f.fcfYield.toFixed(2)}%` : null],
                        ['ROIC (Capital Return)', f.roic != null ? `${f.roic.toFixed(1)}%` : null],
                        ['Revenue Growth YoY', f.revenueGrowthYoY != null ? fmtPct(f.revenueGrowthYoY) : null],
                        ['Earnings Growth YoY', f.earningsGrowthYoY != null ? fmtPct(f.earningsGrowthYoY) : null],
                        ['Debt / Equity', f.debtToEquity != null ? `${f.debtToEquity.toFixed(2)}x` : null],
                        ['Dividend Yield', f.dividendYield != null ? `${f.dividendYield.toFixed(2)}%` : null],
                        ['3M Analyst EPS Rev.', f.analystRevision3M != null ? fmtPct(f.analystRevision3M) : null],
                        ['Expense Ratio (Funds)', f.expenseRatio != null ? `${f.expenseRatio.toFixed(3)}%` : null],
                      ] as Array<[string, string | null]>
                    ).filter((row): row is [string, string] => row[1] !== null);

                    if (rows.length === 0) {
                      return (
                        <div
                          className="text-muted"
                          style={{ gridColumn: '1 / -1', fontSize: 12.5, padding: '8px 2px' }}
                        >
                          Fundamentals were not fetched for this on-demand browser lookup.
                        </div>
                      );
                    }

                    return rows.map(([label, value]) => (
                      <div
                        key={label}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          padding: '7px 10px',
                          borderRadius: 8,
                          background: 'var(--bg-base)',
                          fontSize: 12.5,
                        }}
                      >
                        <span className="text-muted">{label}</span>
                        <span className="tabular" style={{ fontWeight: 600 }}>{value}</span>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            </div>

            {/* Plain-English Indicators Table */}
            <div className="card-elevated">
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                All Predictive Indicators & Empirical Information Coefficients (IC)
                <InfoTooltip
                  title="Peer Z-Scores & Historical IC"
                  content="Peer Z-Score shows how many standard deviations this security sits above (+) or below (-) the universe average. Historical IC shows each indicator's past rank correlation with future excess returns."
                  align="left"
                />
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Indicator</th>
                      <th>Value</th>
                      <th>Peer Z-Score</th>
                      <th>Hist. IC (S / M / L)</th>
                      <th>Plain-English Interpretation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.indicators.map((ind) => (
                      <tr key={ind.id}>
                        <td style={{ fontWeight: 600 }}>{ind.name}</td>
                        <td className="tabular">{ind.formattedValue}</td>
                        <td
                          className={`tabular ${
                            ind.zScore >= 0.25 ? 'text-pos' : ind.zScore <= -0.25 ? 'text-neg' : 'text-muted'
                          }`}
                          style={{ fontWeight: 700 }}
                        >
                          {ind.zScore >= 0 ? `+${ind.zScore.toFixed(2)}` : ind.zScore.toFixed(2)}
                        </td>
                        <td className="tabular text-muted">
                          {ind.historicalIC.short.toFixed(2)} / {ind.historicalIC.medium.toFixed(2)} / {ind.historicalIC.long.toFixed(2)}
                        </td>
                        <td style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{ind.plainEnglish}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Bull vs Bear Thesis */}
            <div className="grid-2">
              <div className="card-elevated">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#6ee7b7', fontWeight: 700, marginBottom: 8 }}>
                  <CheckCircle2 size={16} /> Supporting Evidence
                </div>
                <ul className="reason-list">
                  {p.supportingReasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
              <div className="card-elevated">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fda4af', fontWeight: 700, marginBottom: 8 }}>
                  <AlertTriangle size={16} /> Downside & Model Risks
                </div>
                <ul className="reason-list">
                  {p.riskFactors.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Historical Immutable Snapshots for this Asset */}
            {detail.historicalSnapshots.length > 0 && (
              <div className="card-elevated">
                <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 8 }}>
                  Immutable Snapshot History for {p.ticker} ({detail.historicalSnapshots.length})
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Type</th>
                        <th>Orig. Price</th>
                        <th>Orig. Score</th>
                        <th>Med. Forecast</th>
                        <th>Actual (Current)</th>
                        <th>Alpha vs {p.benchmarkTicker}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.historicalSnapshots.slice(0, 8).map((s) => {
                        const ev = s.evaluations.CURRENT;
                        return (
                          <tr key={s.id}>
                            <td className="tabular">{s.recommendationDate}</td>
                            <td>
                              <span className="badge badge-slate">
                                {s.snapshotType === 'LIVE_SNAPSHOT' ? 'LIVE' : 'WALK-FWD'}
                              </span>
                            </td>
                            <td className="tabular">{fmtCurrency(s.originalPrice)}</td>
                            <td className="tabular text-sky">{s.originalScore.toFixed(1)}</td>
                            <td className="tabular">{fmtPct(s.mediumPredictedReturnPct)}</td>
                            <td className={`tabular ${(ev?.actualTotalReturnPct ?? 0) >= 0 ? 'text-pos' : 'text-neg'}`}>
                              {ev ? fmtPct(ev.actualTotalReturnPct) : 'Pending'}
                            </td>
                            <td className={`tabular ${(ev?.actualAlphaPct ?? 0) >= 0 ? 'text-pos' : 'text-neg'}`}>
                              {ev ? fmtPct(ev.actualAlphaPct) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="disclaimer-box">
              <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                Analyzed {fmtTimestamp(p.analyzedAt)} using model <strong>{p.modelVersion}</strong>. Probabilistic forecasts are based on historical statistical patterns and are <strong>not guarantees</strong> of future returns.
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
