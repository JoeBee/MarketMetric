import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Cpu, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { HorizonKey, ModelPerformanceReport } from '../../shared/types';
import { apiClient } from '../api/client';
import { InfoTooltip } from '../components/InfoTooltip';
import { fmtPct, fmtTimestamp, RegimeBadge } from '../components/MetricBadge';

interface ModelPerformancePageProps {
  onRetrained?: () => void;
}

export const ModelPerformancePage: React.FC<ModelPerformancePageProps> = ({ onRetrained }) => {
  const [report, setReport] = useState<ModelPerformanceReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const r = await apiClient.getModelPerformance();
      setReport(r);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleRetrain = async () => {
    setRetraining(true);
    try {
      await apiClient.retrainModel(true);
      await load();
      onRetrained?.();
    } finally {
      setRetraining(false);
    }
  };

  if (loading && !report) {
    return (
      <div className="card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-secondary)' }}>
        Loading walk-forward backtest diagnostics and empirical factor evidence...
      </div>
    );
  }

  if (!report) return null;

  const icChartData = report.indicatorEvidence.slice(0, 10).map((ind) => ({
    name: ind.name.length > 22 ? `${ind.name.slice(0, 20)}…` : ind.name,
    ShortIC: ind.shortIC,
    MediumIC: ind.mediumIC,
    LongIC: ind.longIC,
  }));

  return (
    <>
      <div className="section-header">
        <div>
          <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={18} className="text-sky" /> Model Performance, Backtest Validation & Bias Audit
            <InfoTooltip
              title="Walk-Forward Backtest Audit"
              content="Documents how accurately the predictive models and each individual indicator performed out-of-sample across historical market cycles, explicitly checking for look-ahead bias, survivorship bias, and probability calibration."
              align="left"
            />
          </h2>
          <p className="section-sub">
            Model <strong>{report.modelVersion}</strong> · Last calibrated {fmtTimestamp(report.lastTrainedAt)} · Window: {report.backtestPeriod.startDate} to {report.backtestPeriod.endDate} ({report.backtestPeriod.rebalanceCount} monthly out-of-sample rebalances)
          </p>
        </div>

        <button className="btn btn-primary" onClick={handleRetrain} disabled={retraining}>
          <RefreshCw size={14} className={retraining ? 'spin' : ''} />
          {retraining ? 'Refreshing & Re-Calibrating...' : 'Refresh Data & Retrain Model'}
        </button>
      </div>

      {/* Methodology Summary */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          Empirical Quantitative Architecture
          <InfoTooltip
            title="Why Ridge + Logistic Regression?"
            content="Ridge regression penalizes extreme weights so correlated indicators do not overfit historical noise, while Logistic regression converts composite scores into calibrated benchmark-beat probabilities."
            align="left"
          />
        </div>
        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>{report.methodology}</p>
      </div>

      {/* Horizon Backtest Scorecard */}
      <div className="grid-3">
        {(['short', 'medium', 'long'] as HorizonKey[]).map((h) => {
          const m = report.horizonMetrics[h];
          return (
            <div key={h} className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 6 }}>
                <span style={{ fontWeight: 700, fontSize: 15, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {h === 'short' ? 'Short-Term' : h === 'medium' ? 'Medium-Term' : 'Long-Term'} ({m.label})
                  <InfoTooltip
                    title={`${h === 'short' ? 'Short' : h === 'medium' ? 'Medium' : 'Long'}-Term Horizon Scorecard`}
                    content="Out-of-sample walk-forward results for this horizon. IC (Information Coefficient) measures rank correlation between predicted and actual returns; above +0.05 is meaningful in quantitative equity research."
                  />
                </span>
                <span className="badge badge-sky">IC {m.meanIC.toFixed(3)}</span>
              </div>
              <div className="grid-2" style={{ gap: 10 }}>
                <div className="card-elevated" style={{ padding: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
                    <span>Top-5 Ann. Return</span>
                    <InfoTooltip
                      title="Top-5 Annualized Return"
                      content="Compound annualized total return of holding the model's top 5 ranked securities across out-of-sample rebalance windows."
                    />
                  </div>
                  <div className={`tabular ${m.topQuintileAnnualizedReturnPct >= 0 ? 'text-pos' : 'text-neg'}`} style={{ fontSize: 18, fontWeight: 800 }}>
                    {fmtPct(m.topQuintileAnnualizedReturnPct)}
                  </div>
                </div>
                <div className="card-elevated" style={{ padding: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
                    <span>Annualized Alpha</span>
                    <InfoTooltip
                      title="Annualized Alpha"
                      content="Excess annualized return of the Top-5 portfolio over the benchmark index during the exact same historical windows."
                    />
                  </div>
                  <div className={`tabular ${m.annualizedAlphaPct >= 0 ? 'text-pos' : 'text-neg'}`} style={{ fontSize: 18, fontWeight: 800 }}>
                    {fmtPct(m.annualizedAlphaPct)}
                  </div>
                </div>
                <div className="card-elevated" style={{ padding: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
                    <span>Beat-Bench Hit Rate</span>
                    <InfoTooltip
                      title="Beat-Benchmark Hit Rate"
                      content="Percentage of historical out-of-sample periods where the Top-5 equal-weighted picks outperformed the benchmark."
                    />
                  </div>
                  <div className="tabular text-sky" style={{ fontSize: 17, fontWeight: 700 }}>
                    {m.hitRateBeatBenchmarkPct.toFixed(1)}%
                  </div>
                </div>
                <div className="card-elevated" style={{ padding: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
                    <span>Sharpe / Max DD</span>
                    <InfoTooltip
                      title="Sharpe Ratio & Max Drawdown"
                      content="Sharpe measures risk-adjusted excess return per unit of volatility (higher is better; >1.0 is strong). Max DD is the worst peak-to-trough decline experienced in the backtest."
                    />
                  </div>
                  <div className="tabular" style={{ fontSize: 15, fontWeight: 700 }}>
                    {m.sharpeRatio.toFixed(2)} / {m.maxDrawdownPct.toFixed(1)}%
                  </div>
                </div>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 10, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>
                  IC-IR: {m.icIR.toFixed(2)} · RMSE: {m.rmsePct.toFixed(1)}% · Brier Score: {m.brierScore.toFixed(3)}
                </span>
                <InfoTooltip
                  title="Statistical Quality Metrics"
                  content="IC-IR measures consistency of the Information Coefficient over time. RMSE is forecast return error. Brier Score evaluates probability calibration (0.25 is a coin flip; lower is better calibrated)."
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Out-of-Sample Equity Curve: Top 5 vs Survivorship-Adjusted Top 5 vs SPY */}
      <div className="card">
        <div className="section-header" style={{ marginBottom: 12 }}>
          <div>
            <h3 className="section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              Walk-Forward Out-of-Sample Cumulative Growth (Indexed to 100)
              <InfoTooltip
                title="Out-of-Sample Equity Curve"
                content="Shows how $100 invested in the monthly rebalanced Top-5 picks would have grown vs. SPY, using strictly past data at each step. The dashed blue line applies a survivorship-bias haircut including delisted control issuers."
                align="left"
              />
            </h3>
            <p className="section-sub">
              Compares Headline Top-5 portfolio, Survivorship-Adjusted Top-5 (accounting for delisted/failed control cohort), and S&P 500 (SPY).
            </p>
          </div>
        </div>
        <div style={{ width: '100%', height: 300 }}>
          <ResponsiveContainer>
            <LineChart data={report.equityCurve}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
              <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} minTickGap={30} />
              <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} domain={['auto', 'auto']} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  border: '1px solid rgba(148,163,184,0.28)',
                  borderRadius: 10,
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line type="monotone" dataKey="top5Portfolio" name="Top-5 Model (Headline)" stroke="#10b981" strokeWidth={2.2} dot={false} />
              <Line type="monotone" dataKey="survivorshipAdjustedTop5" name="Top-5 (Survivorship-Adjusted)" stroke="#38bdf8" strokeWidth={2} strokeDasharray="5 3" dot={false} />
              <Line type="monotone" dataKey="benchmarkSpy" name="S&P 500 Benchmark (SPY)" stroke="#94a3b8" strokeWidth={1.7} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Calibration Curve & Regime Attribution */}
      <div className="grid-2">
        <div className="card">
          <h3 className="section-title" style={{ marginBottom: 4, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            Probability Calibration Check (Predicted vs Realized)
            <InfoTooltip
              title="What Is Probability Calibration?"
              content="Tests honesty of our probability estimates: when the model assigns a 60–70% chance of beating the benchmark, roughly 60–70% of those picks should actually outperform out of sample."
              align="left"
            />
          </h3>
          <p className="section-sub" style={{ marginBottom: 12 }}>
            Verifies whether predicted outperformance probabilities match actual out-of-sample benchmark beat rates.
          </p>
          <div style={{ width: '100%', height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={report.calibrationCurve}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis dataKey="predictedBucketLabel" tick={{ fill: '#94a3b8', fontSize: 11.5 }} />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(148,163,184,0.28)',
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="predictedAvgProbPct" name="Predicted Prob (%)" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="realizedOutperformPct" name="Realized Beat Rate (%)" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <h3 className="section-title" style={{ marginBottom: 10, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            Performance Across Market Environments
            <InfoTooltip
              title="Stress Testing Across Regimes"
              content="Evaluates how the Top-5 picks performed separately in Bull, Bear, High-Volatility, and Sideways markets so you can see whether strategy alpha holds up during drawdowns."
              align="right"
            />
          </h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Regime</th>
                  <th>Months</th>
                  <th>Top-5 Avg</th>
                  <th>SPY Avg</th>
                  <th>Alpha</th>
                  <th>Beat %</th>
                </tr>
              </thead>
              <tbody>
                {report.regimePerformance.map((r) => (
                  <tr key={r.regime}>
                    <td><RegimeBadge regime={r.regime} /></td>
                    <td className="tabular">{r.periods}</td>
                    <td className={`tabular ${r.top5AvgReturnPct >= 0 ? 'text-pos' : 'text-neg'}`}>{fmtPct(r.top5AvgReturnPct)}</td>
                    <td className={`tabular ${r.benchmarkAvgReturnPct >= 0 ? 'text-pos' : 'text-neg'}`}>{fmtPct(r.benchmarkAvgReturnPct)}</td>
                    <td className={`tabular ${r.alphaPct >= 0 ? 'text-pos' : 'text-neg'}`} style={{ fontWeight: 700 }}>
                      {fmtPct(r.alphaPct)}
                    </td>
                    <td className="tabular text-sky">{r.beatBenchmarkPct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Individual Indicator Evidence Chart + Table */}
      <div className="card">
        <h3 className="section-title" style={{ marginBottom: 4, display: 'flex', alignItems: 'center', gap: 7 }}>
          <Award size={17} className="text-sky" /> Empirical Indicator Predictive Power by Horizon (Spearman Rank IC)
          <InfoTooltip
            title="Spearman Rank IC & Learned Weights"
            content="Spearman IC measures how accurately ranking securities by a single indicator predicts future excess returns (-1 to +1). The engine assigns higher weight to indicators that proved strongest for each specific horizon."
            align="left"
          />
        </h3>
        <p className="section-sub" style={{ marginBottom: 14 }}>
          Rather than assuming all indicators work equally well, the engine measures each indicator's rank correlation (IC) against future excess returns across Short, Medium, and Long horizons.
        </p>

        <div style={{ width: '100%', height: 270, marginBottom: 18 }}>
          <ResponsiveContainer>
            <BarChart data={icChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
              <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 10.5 }} interval={0} angle={-18} textAnchor="end" height={60} />
              <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
              <ReferenceLine y={0} stroke="#64748b" />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  border: '1px solid rgba(148,163,184,0.28)',
                  borderRadius: 10,
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="ShortIC" name="Short-Term IC" fill="#38bdf8" />
              <Bar dataKey="MediumIC" name="Medium-Term IC" fill="#10b981" />
              <Bar dataKey="LongIC" name="Long-Term IC" fill="#818cf8" />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Indicator</th>
                <th>Category</th>
                <th>Short IC (Wt)</th>
                <th>Med IC (Wt)</th>
                <th>Long IC (Wt)</th>
                <th>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    Med t-Stat
                    <InfoTooltip
                      title="t-Statistic (Statistical Significance)"
                      content="Measures whether an indicator's Information Coefficient is statistically distinguishable from random noise. Values above +2.0 indicate strong historical consistency."
                    />
                  </span>
                </th>
                <th>Positive IC %</th>
                <th>Evidence Summary</th>
              </tr>
            </thead>
            <tbody>
              {report.indicatorEvidence.map((ind) => (
                <tr key={ind.id}>
                  <td style={{ fontWeight: 600 }}>{ind.name}</td>
                  <td><span className="badge badge-slate">{ind.category}</span></td>
                  <td className="tabular">
                    <span className={ind.shortIC >= 0 ? 'text-pos' : 'text-neg'}>{ind.shortIC.toFixed(3)}</span>{' '}
                    <span className="text-muted">({ind.shortWeight}%)</span>
                  </td>
                  <td className="tabular">
                    <span className={ind.mediumIC >= 0 ? 'text-pos' : 'text-neg'}>{ind.mediumIC.toFixed(3)}</span>{' '}
                    <span className="text-muted">({ind.mediumWeight}%)</span>
                  </td>
                  <td className="tabular">
                    <span className={ind.longIC >= 0 ? 'text-pos' : 'text-neg'}>{ind.longIC.toFixed(3)}</span>{' '}
                    <span className="text-muted">({ind.longWeight}%)</span>
                  </td>
                  <td className="tabular">{ind.mediumTStat.toFixed(2)}</td>
                  <td className="tabular text-sky">{ind.hitRatePct.toFixed(1)}%</td>
                  <td style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 320 }}>{ind.evidenceSummary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Look-Ahead Bias & Survivorship Bias Audit */}
      <div className="grid-2">
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#6ee7b7', marginBottom: 10 }}>
            <CheckCircle2 size={17} /> Look-Ahead Bias Protections
            <InfoTooltip
              title="What Is Look-Ahead Bias?"
              content="Look-ahead bias occurs when a backtest accidentally uses future prices or future financial data that were not known on the forecast date. Market Metric enforces strict chronological slicing and embargo windows to prevent it."
              align="left"
            />
          </div>
          <ul className="reason-list">
            {report.lookAheadBiasProtection.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#fcd34d', marginBottom: 10 }}>
            <ShieldAlert size={17} /> Survivorship Bias Audit
            <InfoTooltip
              title="What Is Survivorship Bias?"
              content="Testing only today's surviving companies ignores firms that went bankrupt or delisted, artificially inflating historical returns. This audit adds delisted control issuers and an empirical drag adjustment for realistic expectations."
              align="right"
            />
          </div>
          <div className="grid-3" style={{ gap: 10, marginBottom: 10 }}>
            <div className="card-elevated" style={{ padding: 10 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Headline Ann.</div>
              <div className="tabular text-pos" style={{ fontSize: 17, fontWeight: 700 }}>
                {fmtPct(report.survivorshipBiasAudit.headlineAnnualizedReturnPct)}
              </div>
            </div>
            <div className="card-elevated" style={{ padding: 10 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Survivorship-Adj.</div>
              <div className="tabular text-sky" style={{ fontSize: 17, fontWeight: 700 }}>
                {fmtPct(report.survivorshipBiasAudit.survivorshipAdjustedAnnualizedReturnPct)}
              </div>
            </div>
            <div className="card-elevated" style={{ padding: 10 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Est. Annual Drag</div>
              <div className="tabular text-warn" style={{ fontSize: 17, fontWeight: 700 }}>
                -{report.survivorshipBiasAudit.estimatedSurvivorshipDragPct.toFixed(2)}%
              </div>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
            {report.survivorshipBiasAudit.notes} (Active universe: {report.survivorshipBiasAudit.activeUniverseCount}, delisted control issuers: {report.survivorshipBiasAudit.delistedControlCount}).
          </p>
        </div>
      </div>
    </>
  );
};
