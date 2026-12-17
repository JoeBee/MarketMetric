import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Lock, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { HistoryAnalyticsSummary, PredictionSnapshotRecord } from '../../shared/types';
import { apiClient } from '../api/client';
import { InfoTooltip } from '../components/InfoTooltip';
import {
  AssetTypeBadge,
  assetTypeLabel,
  fmtCurrency,
  fmtPct,
  RegimeBadge,
  RiskBadge,
} from '../components/MetricBadge';

interface HistoryPageProps {
  onDrillDown: (ticker: string) => void;
}

const WINDOWS = ['ALL', '1M', '3M', '6M', '1Y', '3Y'] as const;

export const HistoryPage: React.FC<HistoryPageProps> = ({ onDrillDown }) => {
  const [windowFilter, setWindowFilter] = useState<string>('ALL');
  const [snapshots, setSnapshots] = useState<PredictionSnapshotRecord[]>([]);
  const [analytics, setAnalytics] = useState<HistoryAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'LIVE_SNAPSHOT' | 'BACKFILLED_WALK_FORWARD'>('ALL');

  const load = async (win: string) => {
    setLoading(true);
    try {
      const res = await apiClient.getHistory(win);
      setSnapshots(res.snapshots);
      setAnalytics(res.analytics);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(windowFilter);
  }, [windowFilter]);

  const filteredSnapshots = snapshots.filter((s) =>
    typeFilter === 'ALL' ? true : s.snapshotType === typeFilter
  );

  const getSelectedEval = (s: PredictionSnapshotRecord) => {
    if (windowFilter !== 'ALL' && s.evaluations[windowFilter]) {
      return s.evaluations[windowFilter];
    }
    return (
      s.evaluations['1Y'] ??
      s.evaluations['6M'] ??
      s.evaluations['3M'] ??
      s.evaluations['1M'] ??
      s.evaluations['CURRENT']
    );
  };

  const horizonChartData =
    analytics?.byHorizon.map((h) => ({
      window: h.window,
      Predicted: h.avgPredictedPct,
      Actual: h.avgActualPct,
      Alpha: h.avgAlphaPct,
    })) ?? [];

  return (
    <>
      <div className="section-header">
        <div>
          <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Lock size={17} className="text-sky" />
            Immutable Prediction History & Outcome Audit
            <InfoTooltip
              title="Why Immutable History Matters"
              content="Every recommendation is permanently frozen when created (price, score, forecasts, and indicators). Actual market performance is then tracked over 1M, 3M, 6M, 1Y, and 3Y windows to objectively measure whether the engine adds real value."
              align="left"
            />
          </h2>
          <p className="section-sub">
            Snapshots are locked in SQLite via immutability triggers so past forecasts cannot be altered retroactively. Actual returns are corporate-action adjusted.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="pill-group">
            {WINDOWS.map((w) => (
              <button
                key={w}
                className={`pill-tab ${windowFilter === w ? 'active' : ''}`}
                onClick={() => setWindowFilter(w)}
              >
                {w === 'ALL' ? 'All Matured' : w}
              </button>
            ))}
          </div>
          <button className="btn btn-sm" onClick={() => load(windowFilter)} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} /> Reload
          </button>
        </div>
      </div>

      {/* Summary Statistics Tiles (each with quick info tooltip) */}
      {analytics && (
        <div className="grid-5">
          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>Outperformed Benchmark</span>
              <InfoTooltip
                title="Outperformed Benchmark (%)"
                content="The share of matured recommendations whose actual split- and dividend-adjusted total return beat their assigned benchmark (such as SPY or QQQ) over the exact same calendar window."
                align="left"
              />
            </div>
            <div className="kpi-value tabular text-pos">{analytics.overallBeatBenchmarkPct.toFixed(1)}%</div>
            <div className="kpi-sub">{analytics.maturedEvaluationsCount} matured evaluations</div>
          </div>

          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>Directional Accuracy</span>
              <InfoTooltip
                title="Directional Accuracy"
                content="How often the predicted direction (positive vs. negative return) matched the security's actual realized return over the evaluated time window."
              />
            </div>
            <div className="kpi-value tabular text-sky">{analytics.overallDirectionAccuracyPct.toFixed(1)}%</div>
            <div className="kpi-sub">Correct sign vs realized return</div>
          </div>

          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>Avg Predicted vs Actual</span>
              <InfoTooltip
                title="Predicted vs. Actual Return & MAE"
                content="Compares the average return originally forecasted by the model against what actually happened. Mean Absolute Error (MAE) measures the average percentage-point gap between forecast and reality—smaller is more accurate."
              />
            </div>
            <div className="kpi-value tabular" style={{ fontSize: 19 }}>
              {fmtPct(analytics.avgPredictedReturnPct)}{' '}
              <span style={{ color: 'var(--text-muted)', fontSize: 14 }}>vs</span>{' '}
              <span className={analytics.avgActualReturnPct >= 0 ? 'text-pos' : 'text-neg'}>
                {fmtPct(analytics.avgActualReturnPct)}
              </span>
            </div>
            <div className="kpi-sub">Mean Abs. Error: {analytics.meanAbsoluteErrorPct.toFixed(1)}%</div>
          </div>

          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>Avg Realized Alpha</span>
              <InfoTooltip
                title="Realized Alpha"
                content="Average excess return relative to the benchmark (Actual Security Return minus Benchmark Return). Positive alpha means recommendations outperformed passive benchmark holding."
              />
            </div>
            <div className={`kpi-value tabular ${analytics.avgAlphaPct >= 0 ? 'text-pos' : 'text-neg'}`}>
              {fmtPct(analytics.avgAlphaPct)}
            </div>
            <div className="kpi-sub">Excess total return vs benchmark</div>
          </div>

          <div className="card">
            <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>Immutable Snapshots</span>
              <InfoTooltip
                title="What Are Immutable Historical Snapshots?"
                content="An immutable snapshot is a permanent, read-only record of a recommendation's original date, price, quant score, forecasts, and indicators. SQLite database triggers block any edits or deletions so historical track records stay 100% honest."
                align="right"
              />
            </div>
            <div className="kpi-value tabular">{analytics.totalSnapshots}</div>
            <div className="kpi-sub">Append-only SQLite audit trail</div>
          </div>
        </div>
      )}

      {/* Predicted vs Actual by Horizon Chart + Category/Regime Tables */}
      {analytics && (
        <div className="grid-2">
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
              <h3 className="section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                Predicted vs Actual Average Return by Horizon
                <InfoTooltip
                  title="Horizon Accuracy Comparison"
                  content="Groups matured snapshots by holding period (1M, 3M, 6M, 1Y, 3Y) to compare the original forecasted return (blue), actual total return (green), and benchmark-relative alpha (indigo)."
                  align="left"
                />
              </h3>
            </div>
            <p className="section-sub" style={{ marginBottom: 14 }}>
              Compares original point-in-time forecast against realized split/dividend-adjusted return.
            </p>
            {horizonChartData.length > 0 ? (
              <div style={{ width: '100%', height: 245 }}>
                <ResponsiveContainer>
                  <BarChart data={horizonChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis dataKey="window" tick={{ fill: '#94a3b8', fontSize: 12 }} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={(v) => `${v}%`} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: '1px solid rgba(148,163,184,0.28)',
                        borderRadius: 10,
                        fontSize: 12,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="Predicted" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Actual" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Alpha" fill="#818cf8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
                Awaiting matured milestone windows (1M / 3M / 6M / 1Y).
              </div>
            )}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <h3
                className="section-title"
                style={{ marginBottom: 8, display: 'inline-flex', alignItems: 'center', gap: 7 }}
              >
                Performance by Investment Category
                <InfoTooltip
                  title="Category Attribution"
                  content="Breaks down real-world accuracy separately across Stocks, ETFs, Index Funds, and Mutual Funds so you can see which asset classes the predictive model forecasts most reliably."
                  align="right"
                />
              </h3>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Category</th>
                      <th>Count</th>
                      <th>Beat Bench</th>
                      <th>Avg Pred</th>
                      <th>Avg Actual</th>
                      <th>Alpha</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.byCategory.map((c) => (
                      <tr key={c.category}>
                        <td style={{ fontWeight: 600 }}>{assetTypeLabel(c.category)}</td>
                        <td className="tabular">{c.count}</td>
                        <td className="tabular text-sky">{c.beatBenchmarkPct.toFixed(1)}%</td>
                        <td className="tabular">{fmtPct(c.avgPredictedPct)}</td>
                        <td className={`tabular ${c.avgActualPct >= 0 ? 'text-pos' : 'text-neg'}`}>
                          {fmtPct(c.avgActualPct)}
                        </td>
                        <td className={`tabular ${c.avgAlphaPct >= 0 ? 'text-pos' : 'text-neg'}`}>
                          {fmtPct(c.avgAlphaPct)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3
                className="section-title"
                style={{ marginBottom: 8, display: 'inline-flex', alignItems: 'center', gap: 7 }}
              >
                Performance by Market Regime
                <InfoTooltip
                  title="Regime Attribution"
                  content="Tracks how well recommendations performed depending on the macro environment (Bull, Bear, High Volatility, or Sideways) present on the day each prediction was made."
                  align="right"
                />
              </h3>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Regime at Forecast</th>
                      <th>Count</th>
                      <th>Beat Bench</th>
                      <th>Avg Actual</th>
                      <th>Avg Alpha</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.byRegime.map((r) => (
                      <tr key={r.regime}>
                        <td><RegimeBadge regime={r.regime} /></td>
                        <td className="tabular">{r.count}</td>
                        <td className="tabular text-sky">{r.beatBenchmarkPct.toFixed(1)}%</td>
                        <td className={`tabular ${r.avgActualPct >= 0 ? 'text-pos' : 'text-neg'}`}>
                          {fmtPct(r.avgActualPct)}
                        </td>
                        <td className={`tabular ${r.avgAlphaPct >= 0 ? 'text-pos' : 'text-neg'}`}>
                          {fmtPct(r.avgAlphaPct)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full Immutable Snapshot Audit Table */}
      <div className="card">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <div>
            <h3
              className="section-title"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}
            >
              Immutable Historical Snapshots ({filteredSnapshots.length})
              <InfoTooltip
                title="Immutable Historical Snapshots Explained"
                content="Each row is a tamper-proof snapshot saved in SQLite (database triggers forbid updating or deleting original predictions). 'LIVE' rows were recorded in real time; 'WALK-FWD' rows were generated strictly point-in-time on past dates without using future data."
                align="left"
              />
            </h3>
            <p className="section-sub">
              Click a row to inspect the original supporting indicators preserved at recommendation time.
            </p>
          </div>
          <div className="pill-group">
            {(
              [
                ['ALL', 'All Snapshots'],
                ['LIVE_SNAPSHOT', 'Live Captured'],
                ['BACKFILLED_WALK_FORWARD', 'Walk-Forward Seeded'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                className={`pill-tab ${typeFilter === k ? 'active' : ''}`}
                onClick={() => setTypeFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Rec. Date</th>
                <th>Security</th>
                <th>Origin</th>
                <th>Orig. Price</th>
                <th>Score / Risk</th>
                <th>Orig. Forecast (S / M / L)</th>
                <th>Eval Window</th>
                <th>Actual Return</th>
                <th>vs Benchmark</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredSnapshots.map((s) => {
                const ev = getSelectedEval(s);
                const isExpanded = expandedId === s.id;
                return (
                  <React.Fragment key={s.id}>
                    <tr
                      className="clickable"
                      onClick={() => setExpandedId(isExpanded ? null : s.id)}
                    >
                      <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          {s.recommendationDate}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <strong
                            className="text-sky"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDrillDown(s.ticker);
                            }}
                            style={{ cursor: 'pointer' }}
                          >
                            {s.ticker}
                          </strong>
                          <AssetTypeBadge type={s.assetType} />
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{s.name}</div>
                      </td>
                      <td>
                        <span className={`badge ${s.snapshotType === 'LIVE_SNAPSHOT' ? 'badge-emerald' : 'badge-indigo'}`}>
                          {s.snapshotType === 'LIVE_SNAPSHOT' ? 'LIVE' : 'WALK-FWD'}
                        </span>
                      </td>
                      <td className="tabular">{fmtCurrency(s.originalPrice)}</td>
                      <td>
                        <div className="tabular" style={{ fontWeight: 700 }}>{s.originalScore.toFixed(1)}</div>
                        <div style={{ marginTop: 3 }}><RiskBadge level={s.originalRiskRating} /></div>
                      </td>
                      <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                        {fmtPct(s.shortPredictedReturnPct)} / {fmtPct(s.mediumPredictedReturnPct)} / {fmtPct(s.longPredictedReturnPct)}
                      </td>
                      <td className="tabular">
                        {ev ? (
                          <span className="badge badge-slate">
                            {ev.windowLabel} ({ev.daysElapsed}d)
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td
                        className={`tabular ${
                          ev ? (ev.actualTotalReturnPct >= 0 ? 'text-pos' : 'text-neg') : 'text-muted'
                        }`}
                        style={{ fontWeight: 700 }}
                      >
                        {ev ? fmtPct(ev.actualTotalReturnPct) : 'Pending'}
                      </td>
                      <td
                        className={`tabular ${
                          ev ? (ev.actualAlphaPct >= 0 ? 'text-pos' : 'text-neg') : 'text-muted'
                        }`}
                      >
                        {ev ? `${fmtPct(ev.actualAlphaPct)} (${s.benchmarkTicker})` : '—'}
                      </td>
                      <td>
                        {ev ? (
                          ev.isMatured ? (
                            <span className={`badge ${ev.outperformedBenchmark ? 'badge-emerald' : 'badge-rose'}`}>
                              {ev.outperformedBenchmark ? 'BEAT BENCH' : 'TRAILED'}
                            </span>
                          ) : (
                            <span className="badge badge-slate">IN PROGRESS</span>
                          )
                        ) : (
                          <span className="badge badge-slate">NEW</span>
                        )}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={10} style={{ background: 'var(--bg-base)', padding: 16 }}>
                          <div className="grid-2" style={{ gap: 14 }}>
                            <div>
                              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-sky)', marginBottom: 6 }}>
                                Original Supporting Indicators Preserved on {s.recommendationDate}
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {s.supportingIndicators.map((ind) => (
                                  <span key={ind.id} className="badge badge-slate">
                                    {ind.name}: {ind.formattedValue} (z={ind.zScore >= 0 ? '+' : ''}
                                    {ind.zScore.toFixed(1)})
                                  </span>
                                ))}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 10 }}>
                                <strong>Milestone Evaluations:</strong>{' '}
                                {Object.values(s.evaluations)
                                  .map(
                                    (e) =>
                                      `${e.windowLabel}: Actual ${fmtPct(e.actualTotalReturnPct)} vs Pred ${fmtPct(
                                        e.predictedReturnPct
                                      )} (Alpha ${fmtPct(e.actualAlphaPct)})`
                                  )
                                  .join(' · ')}
                              </div>
                            </div>
                            <div>
                              <div style={{ fontSize: 12, fontWeight: 700, color: '#6ee7b7', marginBottom: 4 }}>
                                Original Thesis & Risk Notes ({s.modelVersion})
                              </div>
                              <ul className="reason-list">
                                {s.supportingReasons.slice(0, 2).map((r, i) => (
                                  <li key={`s-${i}`}>{r}</li>
                                ))}
                                {s.riskFactors.slice(0, 2).map((r, i) => (
                                  <li key={`r-${i}`} style={{ color: '#fda4af' }}>
                                    Risk: {r}
                                  </li>
                                ))}
                              </ul>
                            </div>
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
    </>
  );
};
