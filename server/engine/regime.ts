import { MacroIndicatorItem, MarketOverviewResponse, MarketRegime, PriceBar } from '../../shared/types.js';
import { computeMaxDrawdown, mean, stdDev } from './statistics.js';

export function detectMarketRegimeAtIndex(
  spyBars: PriceBar[],
  asOfIndex: number,
  macroIndicators: MacroIndicatorItem[] = []
): MarketOverviewResponse['regime'] {
  const idx = Math.min(asOfIndex, spyBars.length - 1);
  const slice = spyBars.slice(Math.max(0, idx - 252), idx + 1);
  const closes = slice.map((b) => b.adjClose);
  const latest = closes[closes.length - 1] ?? 100;

  const sma200 = closes.length >= 200 ? mean(closes.slice(-200)) : mean(closes);
  const sma50 = closes.length >= 50 ? mean(closes.slice(-50)) : mean(closes);
  const spyAbove200Sma = latest >= sma200;

  const price3MAgo = closes.length > 63 ? closes[closes.length - 64] : closes[0];
  const ret3M = price3MAgo > 0 ? (latest - price3MAgo) / price3MAgo : 0;

  const recentReturns: number[] = [];
  const startRetIdx = Math.max(1, closes.length - 21);
  for (let i = startRetIdx; i < closes.length; i++) {
    if (closes[i - 1] > 0) {
      recentReturns.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
  }
  const realizedVol20d = stdDev(recentReturns) * Math.sqrt(252) * 100;
  const trailingMaxDd = computeMaxDrawdown(closes) * 100;
  const peak252 = Math.max(...closes);
  const drawdownFromPeak = peak252 > 0 ? ((latest - peak252) / peak252) * 100 : 0;

  const vixMacro = macroIndicators.find((m) => m.id === 'VIX');
  const yieldSpreadMacro = macroIndicators.find((m) => m.id === 'T10Y2Y');
  const hyMacro = macroIndicators.find((m) => m.id === 'HY_SPREAD');

  // At historical dates, rely strictly on realized vol to avoid macro look-ahead bias
  const isLatest = idx >= spyBars.length - 3;
  const vixLevel = isLatest && vixMacro ? vixMacro.value : Number((realizedVol20d * 1.08).toFixed(1));
  const yieldCurveSpread = isLatest && yieldSpreadMacro ? yieldSpreadMacro.value : 0.35;
  const hySpread = isLatest && hyMacro ? hyMacro.value : 3.6;

  let current: MarketRegime = 'SIDEWAYS_TRANSITION';
  let label = 'Sideways / Transitional Regime';
  let confidencePct = 68;
  let description =
    'Mixed trend and volatility signals. Factor dispersion favors high-quality balance sheets and selective momentum.';
  const drivers: string[] = [];

  if (vixLevel >= 25 || realizedVol20d >= 23) {
    current = 'HIGH_VOLATILITY';
    label = 'High-Volatility Stress Regime';
    confidencePct = Math.min(92, Math.round(70 + (Math.max(vixLevel, realizedVol20d) - 22) * 1.4));
    description =
      'Elevated market turbulence and wide daily swings. Low-volatility, high-ROIC, and dividend quality historically protect capital best.';
  } else if (!spyAbove200Sma && (drawdownFromPeak <= -10 || ret3M <= -0.05)) {
    current = 'BEAR_DRAWDOWN';
    label = 'Bear / Drawdown Regime';
    confidencePct = Math.min(94, Math.round(72 + Math.abs(drawdownFromPeak) * 0.9));
    description =
      'Broad equity benchmark is trading below its 200-day moving average with negative intermediate trend. Defensive cash flow and downside protection carry higher weight.';
  } else if (spyAbove200Sma && latest >= sma50 * 0.985 && ret3M > 0.015) {
    current = 'BULL_TRENDING';
    label = 'Bull / Constructive Expansion';
    confidencePct = Math.min(91, Math.round(68 + Math.min(18, ret3M * 140) + (vixLevel < 18 ? 6 : 0)));
    description =
      'Broad equities remain above key long-term moving averages with contained volatility. Momentum, positive earnings revisions, and quality growth historically lead.';
  }

  drivers.push(
    spyAbove200Sma
      ? `S&P 500 (SPY) is ${(((latest - sma200) / sma200) * 100).toFixed(1)}% above its 200-day trend line`
      : `S&P 500 (SPY) is ${Math.abs(((latest - sma200) / sma200) * 100).toFixed(1)}% below its 200-day trend line`
  );
  drivers.push(`3-month broad market return: ${ret3M >= 0 ? '+' : ''}${(ret3M * 100).toFixed(1)}% (peak drawdown: ${trailingMaxDd.toFixed(1)}%)`);
  drivers.push(`Implied / realized volatility: ${vixLevel.toFixed(1)} (${vixLevel < 18 ? 'calm' : vixLevel < 24 ? 'moderate' : 'elevated'})`);
  if (isLatest) {
    drivers.push(
      `10Y–2Y Treasury spread: ${yieldCurveSpread >= 0 ? '+' : ''}${yieldCurveSpread.toFixed(2)}% | HY Credit OAS: ${hySpread.toFixed(2)}%`
    );
  }

  return {
    current,
    label,
    confidencePct,
    description,
    drivers,
    spyAbove200Sma,
    vixLevel: Number(vixLevel.toFixed(2)),
    yieldCurveSpread: Number(yieldCurveSpread.toFixed(2)),
  };
}

export function regimeDisplayName(regime: MarketRegime): string {
  switch (regime) {
    case 'BULL_TRENDING':
      return 'Bull / Expansion';
    case 'BEAR_DRAWDOWN':
      return 'Bear / Drawdown';
    case 'HIGH_VOLATILITY':
      return 'High Volatility';
    case 'SIDEWAYS_TRANSITION':
      return 'Sideways / Transition';
  }
}
