import React, { useEffect, useState } from 'react';
import { Activity, Globe, Layers, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MarketOverviewResponse } from '../../shared/types';
import { apiClient } from '../api/client';
import { InfoTooltip } from '../components/InfoTooltip';
import { fmtCurrency, fmtPct, fmtTimestamp, FreshnessBadge, RegimeBadge } from '../components/MetricBadge';

interface MarketOverviewPageProps {
  onDrillDown: (ticker: string) => void;
}

export const MarketOverviewPage: React.FC<MarketOverviewPageProps> = ({ onDrillDown }) => {
  const [data, setData] = useState<MarketOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiClient
      .getMarketOverview()
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  if (loading && !data) {
    return (
      <div className="card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-secondary)' }}>
        Loading major market indices, sector rotation, and macroeconomic indicators...
      </div>
    );
  }

  if (!data) return null;

  const { regime, indices, sectors, macroIndicators, updatedAt } = data;

  const signalBadgeClass = (sig: string) => {
    if (sig === 'BULLISH') return 'badge-emerald';
    if (sig === 'BEARISH') return 'badge-rose';
    if (sig === 'CAUTIOUS') return 'badge-amber';
    return 'badge-slate';
  };

  return (
    <>
      <div className="section-header">
        <div>
          <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Globe size={18} className="text-sky" /> Market Overview & Macro Regime Diagnostics
            <InfoTooltip
              title="Market Context & Regime"
              content="Tracks major US benchmarks, all 11 GICS equity sectors, and Federal Reserve macroeconomic indicators. The engine uses this macro environment to adjust defensive vs. growth factor emphasis."
              align="left"
            />
          </h2>
          <p className="section-sub">
            Broad market indices, GICS sector relative strength, interest rates, inflation, and business cycle signals · Updated {fmtTimestamp(updatedAt)}
          </p>
        </div>
      </div>

      {/* Regime Diagnostic Card */}
      <div className="card" style={{ background: 'linear-gradient(135deg, rgba(17,24,39,0.96) 0%, rgba(22,32,51,0.96) 100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
          <div style={{ maxWidth: 740 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
              <Activity size={18} className="text-sky" />
              <span style={{ fontSize: 16, fontWeight: 700 }}>{regime.label}</span>
              <RegimeBadge regime={regime.current} />
              <span className="badge badge-slate">{regime.confidencePct}% Regime Confidence</span>
              <InfoTooltip
                title="How Market Regimes Are Classified"
                content="Combines S&P 500 price position relative to its 200-day moving average, 3-month market trend, realized/VIX volatility, and Treasury/credit spreads to classify current conditions into Bull, Bear, High Volatility, or Sideways."
                align="left"
              />
            </div>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>{regime.description}</p>
          </div>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <div className="card-elevated" style={{ padding: '10px 14px', minWidth: 125 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}>
                <span>SPY vs 200D SMA</span>
                <InfoTooltip
                  title="200-Day Moving Average Trend"
                  content="Classic long-term trend filter: when the S&P 500 trades above its 200-day average, bull regimes historically persist with lower tail risk; below it signals elevated drawdown risk."
                />
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }} className={regime.spyAbove200Sma ? 'text-pos' : 'text-neg'}>
                {regime.spyAbove200Sma ? 'ABOVE TREND' : 'BELOW TREND'}
              </div>
            </div>
            <div className="card-elevated" style={{ padding: '10px 14px', minWidth: 115 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}>
                <span>VIX Volatility</span>
                <InfoTooltip
                  title="CBOE Volatility Index (VIX)"
                  content="Measures 30-day expected S&P 500 volatility from options pricing. Readings under 16 indicate calm markets; above 25 signal heightened fear and wider daily swings."
                />
              </div>
              <div className="tabular" style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>{regime.vixLevel.toFixed(1)}</div>
            </div>
            <div className="card-elevated" style={{ padding: '10px 14px', minWidth: 125 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}>
                <span>10Y–2Y Spread</span>
                <InfoTooltip
                  title="10Y–2Y Yield Curve Spread"
                  content="Difference between 10-year and 2-year US Treasury yields. A negative (inverted) curve historically warns of tighter credit and slower growth; a positive slope supports expansion."
                  align="right"
                />
              </div>
              <div className={`tabular ${regime.yieldCurveSpread >= 0 ? 'text-pos' : 'text-warn'}`} style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                {regime.yieldCurveSpread >= 0 ? '+' : ''}{regime.yieldCurveSpread.toFixed(2)}%
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
          {regime.drivers.map((d, i) => (
            <span key={i} className="badge badge-slate" style={{ fontWeight: 500 }}>
              {d}
            </span>
          ))}
        </div>
      </div>

      {/* Major Benchmarks */}
      <div>
        <h3 className="section-title" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 7 }}>
          <TrendingUp size={16} className="text-sky" /> Major Market Indexes & Fixed Income
          <InfoTooltip
            title="Major Benchmark ETFs"
            content="Split- and dividend-adjusted total return performance for core US equity and bond benchmarks. Click any tile to open its full chart, technicals, and quantitative factor breakdown."
            align="left"
          />
        </h3>
        <div className="grid-5">
          {indices.map((idx) => (
            <div
              key={idx.ticker}
              className="card"
              style={{ cursor: 'pointer', padding: 16 }}
              onClick={() => onDrillDown(idx.ticker)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 6 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <strong className="text-sky">{idx.ticker}</strong>
                  <InfoTooltip
                    title={idx.name}
                    content={`Tracks ${idx.name}. Currently ${idx.aboveSma200 ? 'above' : 'below'} its 200-day moving average. Source: ${idx.provenance.source} (as of ${idx.provenance.asOfDate}). Click the card to inspect full history.`}
                  />
                </span>
                <FreshnessBadge freshness={idx.provenance.freshness} source={idx.provenance.source} />
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>{idx.name}</div>
              <div className="tabular" style={{ fontSize: 21, fontWeight: 800 }}>
                {fmtCurrency(idx.price)}
              </div>
              <div className={`tabular ${idx.change1DPct >= 0 ? 'text-pos' : 'text-neg'}`} style={{ fontSize: 12.5, fontWeight: 600 }}>
                {fmtPct(idx.change1DPct)} (1D)
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 6,
                  marginTop: 12,
                  paddingTop: 10,
                  borderTop: '1px solid var(--border-subtle)',
                  fontSize: 11.5,
                }}
              >
                <div>
                  <div className="text-muted">1M</div>
                  <div className={`tabular ${idx.change1MPct >= 0 ? 'text-pos' : 'text-neg'}`}>{fmtPct(idx.change1MPct)}</div>
                </div>
                <div>
                  <div className="text-muted">YTD</div>
                  <div className={`tabular ${idx.changeYTDPct >= 0 ? 'text-pos' : 'text-neg'}`}>{fmtPct(idx.changeYTDPct)}</div>
                </div>
                <div>
                  <div className="text-muted">1Y</div>
                  <div className={`tabular ${idx.change1YPct >= 0 ? 'text-pos' : 'text-neg'}`}>{fmtPct(idx.change1YPct)}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 11 GICS Sectors Performance & Relative Strength */}
      <div className="grid-2">
        <div className="card">
          <h3 className="section-title" style={{ marginBottom: 4, display: 'flex', alignItems: 'center', gap: 7 }}>
            <Layers size={16} className="text-sky" /> Sector 3-Month Performance (%)
            <InfoTooltip
              title="Sector Leadership Chart"
              content="Compares 3-month total returns across all 11 S&P 500 GICS sector ETFs (XLK through XLB). Persistent sector leadership helps confirm where institutional capital is rotating."
              align="left"
            />
          </h3>
          <p className="section-sub" style={{ marginBottom: 14 }}>
            Sector ETF returns ranked by intermediate momentum.
          </p>
          <div style={{ width: '100%', height: 320 }}>
            <ResponsiveContainer>
              <BarChart data={sectors} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis type="number" tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={(v) => `${v}%`} />
                <YAxis type="category" dataKey="sector" width={142} tick={{ fill: '#cbd5e1', fontSize: 11.5 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(148,163,184,0.28)',
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="change3MPct" name="3M Return (%)" radius={[0, 4, 4, 0]}>
                  {sectors.map((s) => (
                    <Cell key={s.ticker} fill={s.change3MPct >= 0 ? '#10b981' : '#f43f5e'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <h3 className="section-title" style={{ marginBottom: 10, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            Sector Rotation Table
            <InfoTooltip
              title="Sector Rotation & Relative Strength"
              content="Tracks 1M, 3M, and 1Y returns for each sector alongside 3-month Relative Strength vs. SPY (excess return) and a 0–100 composite Momentum Score."
              align="right"
            />
          </h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Sector</th>
                  <th>1M</th>
                  <th>3M</th>
                  <th>1Y</th>
                  <th>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      Rel. vs SPY
                      <InfoTooltip
                        title="Relative Strength vs SPY"
                        content="Sector 3-month return minus S&P 500 (SPY) 3-month return. Positive values indicate outperforming sectors."
                      />
                    </span>
                  </th>
                  <th>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      Mom Score
                      <InfoTooltip
                        title="Sector Momentum Score"
                        content="0–100 score blending 1M, 3M, and 1Y sector returns. Scores above 60 signal strong upward rotation."
                        align="right"
                      />
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sectors.map((s) => (
                  <tr key={s.ticker}>
                    <td>
                      <strong className="text-sky">{s.ticker}</strong>{' '}
                      <span className="text-muted">{s.sector}</span>
                    </td>
                    <td className={`tabular ${s.change1MPct >= 0 ? 'text-pos' : 'text-neg'}`}>{fmtPct(s.change1MPct)}</td>
                    <td className={`tabular ${s.change3MPct >= 0 ? 'text-pos' : 'text-neg'}`} style={{ fontWeight: 700 }}>
                      {fmtPct(s.change3MPct)}
                    </td>
                    <td className={`tabular ${s.change1YPct >= 0 ? 'text-pos' : 'text-neg'}`}>{fmtPct(s.change1YPct)}</td>
                    <td className={`tabular ${s.relativeStrengthVsSpy >= 0 ? 'text-pos' : 'text-neg'}`}>
                      {fmtPct(s.relativeStrengthVsSpy)}
                    </td>
                    <td className="tabular">{s.momentumScore}/100</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Macro Economic Indicators */}
      <div>
        <h3 className="section-title" style={{ marginBottom: 12, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          Macroeconomic & Business Cycle Indicators (Interest Rates, Inflation, Labor & Credit)
          <InfoTooltip
            title="Macro Economic Feeds"
            content="Official Federal Reserve Economic Data (FRED) series monitoring policy rates, inflation, employment, credit spreads, and implied volatility. Each badge summarizes whether the current level is historically constructive or cautionary for equities."
            align="left"
          />
        </h3>
        <div className="grid-3">
          {macroIndicators.map((m) => (
            <div key={m.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {m.name}
                    <InfoTooltip
                      title={m.name}
                      content={`${m.description} Signal is currently ${m.signal} based on latest reading (${m.value.toFixed(2)}${m.unit === '%' ? '%' : ` ${m.unit}`}) vs. prior (${m.previousValue.toFixed(2)}).`}
                    />
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {m.provenance.source} · As of {m.provenance.asOfDate}
                  </div>
                </div>
                <span className={`badge ${signalBadgeClass(m.signal)}`}>{m.signal}</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                <span className="tabular" style={{ fontSize: 24, fontWeight: 800 }}>
                  {m.value.toFixed(2)}
                  {m.unit === '%' ? '%' : ` ${m.unit}`}
                </span>
                <span className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  ({m.change >= 0 ? '+' : ''}{m.change.toFixed(2)} vs prior)
                </span>
              </div>

              <div style={{ width: '100%', height: 74 }}>
                <ResponsiveContainer>
                  <LineChart data={m.history}>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: '1px solid rgba(148,163,184,0.28)',
                        borderRadius: 8,
                        fontSize: 11.5,
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="value"
                      stroke="#38bdf8"
                      strokeWidth={2}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{m.description}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
};
