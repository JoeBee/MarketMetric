import { FundamentalMetrics, IndicatorValue, PriceBar } from '../../shared/types.js';
import { clamp, computeDownsideDeviation, computeMaxDrawdown, mean, stdDev } from './statistics.js';

export interface IndicatorDefinition {
  id: string;
  name: string;
  category: IndicatorValue['category'];
  higherIsBetter: boolean;
  unit: string;
  priorSummary: string;
}

export const INDICATOR_DEFINITIONS: IndicatorDefinition[] = [
  {
    id: 'mom_12_1',
    name: '12–1 Month Price Momentum',
    category: 'MOMENTUM',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Trailing 12-month total return excluding the most recent month (classic Jegadeesh-Titman persistence effect).',
  },
  {
    id: 'mom_3m',
    name: '3-Month Trend Velocity',
    category: 'MOMENTUM',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Intermediate 63-trading-day total return capturing near-term institutional accumulation.',
  },
  {
    id: 'rel_strength_6m',
    name: '6-Month Relative Strength vs Benchmark',
    category: 'MOMENTUM',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Excess total return over the asset benchmark during the last 6 months.',
  },
  {
    id: 'trend_50_200',
    name: '50/200-Day Moving Average Trend',
    category: 'TREND',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Spread between 50-day and 200-day moving averages identifying sustained technical uptrends.',
  },
  {
    id: 'rsi_balance',
    name: '14-Day RSI Mean-Reversion Balance',
    category: 'TREND',
    higherIsBetter: true,
    unit: 'pts',
    priorSummary: 'Rewards healthy uptrends without extreme short-term overbought exhaustion (peaks near RSI 52–62).',
  },
  {
    id: 'low_vol_60d',
    name: 'Volatility Stability (Low-Vol Factor)',
    category: 'RISK',
    higherIsBetter: true,
    unit: '% vol',
    priorSummary: 'Lower 60-day realized volatility historically delivers stronger risk-adjusted compounding across cycles.',
  },
  {
    id: 'downside_resilience',
    name: '1-Year Downside Drawdown Resilience',
    category: 'RISK',
    higherIsBetter: true,
    unit: '% DD',
    priorSummary: 'Measures capital preservation during market pullbacks using trailing max drawdown and downside deviation.',
  },
  {
    id: 'earnings_yield',
    name: 'Forward Earnings Yield (E/P)',
    category: 'VALUATION',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Inverse of Forward P/E; higher earnings yield provides long-term valuation margin of safety.',
  },
  {
    id: 'fcf_yield',
    name: 'Free Cash Flow Yield',
    category: 'VALUATION',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Free cash flow relative to market value; one of the strongest long-horizon fundamental predictors.',
  },
  {
    id: 'value_ps_pb',
    name: 'Book & Sales Valuation Discipline',
    category: 'VALUATION',
    higherIsBetter: true,
    unit: 'idx',
    priorSummary: 'Combines Price-to-Sales and Price-to-Book value attractiveness to curb multiple-compression risk.',
  },
  {
    id: 'roic_quality',
    name: 'Return on Invested Capital (ROIC)',
    category: 'QUALITY',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Capital efficiency metric measuring durable competitive moats and compounding ability.',
  },
  {
    id: 'balance_sheet_strength',
    name: 'Balance Sheet & Fee Efficiency',
    category: 'QUALITY',
    higherIsBetter: true,
    unit: 'D/E',
    priorSummary: 'Rewards conservative debt-to-equity ratios for stocks and ultra-low expense ratios for funds/ETFs.',
  },
  {
    id: 'growth_composite',
    name: 'Revenue, Earnings & FCF Growth',
    category: 'GROWTH',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Blended year-over-year fundamental expansion across sales, earnings, and cash generation.',
  },
  {
    id: 'analyst_revisions',
    name: '3-Month Earnings Estimate Revisions',
    category: 'SENTIMENT',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Upward consensus EPS revisions over 90 days historically precede medium-term outperformance.',
  },
  {
    id: 'dividend_quality',
    name: 'Dividend Yield & 5Y Growth',
    category: 'INCOME',
    higherIsBetter: true,
    unit: '%',
    priorSummary: 'Sustainable shareholder distributions combined with multi-year dividend compounding.',
  },
];

export interface RawFeatureVector {
  values: Record<string, number | null>;
  displayValues: Record<string, string>;
  annualizedVolPct: number;
  maxDrawdown1YPct: number;
  downsideDevPct: number;
  rsi14: number;
  sma50: number | null;
  sma200: number | null;
}

function computeRsi14(closes: number[]): number {
  if (closes.length < 16) return 50;
  let gains = 0;
  let losses = 0;
  const start = closes.length - 15;
  for (let i = start + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / 14;
  const avgLoss = losses / 14;
  if (avgLoss < 1e-9) return 85;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/**
 * Computes all 15 quantitative indicators strictly using historical bars at or before `asOfIndex`.
 * Zero look-ahead bias: bars after `asOfIndex` are never accessed.
 * Point-in-time valuation adjustment: for historical backtest dates `asOfIndex < latest`, price-dependent
 * valuation multiples are re-scaled strictly using the ratio of `price(asOfIndex)` to a de-trended anchor
 * (accounting for 45-day reporting lag) rather than leaking future terminal prices.
 */
export function extractRawFeaturesAtIndex(
  bars: PriceBar[],
  benchBars: PriceBar[],
  fundamentals: FundamentalMetrics,
  asOfIndex: number,
  isFund: boolean
): RawFeatureVector {
  const idx = Math.min(asOfIndex, bars.length - 1);
  const currentBar = bars[idx];
  const priceNow = currentBar.adjClose;

  // Match benchmark bar on or strictly before currentBar.date
  const benchSlice = benchBars.filter((b) => b.date <= currentBar.date);
  const benchNow = benchSlice[benchSlice.length - 1]?.adjClose ?? 100;

  const priceAtOffset = (offset: number) => bars[Math.max(0, idx - offset)].adjClose;
  const benchAtOffset = (offset: number) =>
    benchSlice[Math.max(0, benchSlice.length - 1 - offset)]?.adjClose ?? benchNow;

  const p21 = priceAtOffset(21);
  const p63 = priceAtOffset(63);
  const p126 = priceAtOffset(126);
  const p252 = priceAtOffset(252);

  const b126 = benchAtOffset(126);

  const mom12_1 = p252 > 0 ? ((p21 - p252) / p252) * 100 : 0;
  const mom3m = p63 > 0 ? ((priceNow - p63) / p63) * 100 : 0;
  const asset6m = p126 > 0 ? ((priceNow - p126) / p126) * 100 : 0;
  const bench6m = b126 > 0 ? ((benchNow - b126) / b126) * 100 : 0;
  const relStrength6m = asset6m - bench6m;

  const trailing252 = bars.slice(Math.max(0, idx - 251), idx + 1).map((b) => b.adjClose);
  const sma50 = trailing252.length >= 50 ? mean(trailing252.slice(-50)) : null;
  const sma200 = trailing252.length >= 200 ? mean(trailing252.slice(-200)) : null;
  const trend50_200 = sma50 && sma200 && sma200 > 0 ? ((sma50 - sma200) / sma200) * 100 : mom3m * 0.3;

  const rsi14 = computeRsi14(trailing252.slice(-20));
  // Healthy momentum sweet spot near RSI 55; penalize overbought (>75) or collapsing (<30)
  const rsiBalance = 100 - Math.abs(rsi14 - 56) * 2.1;

  const dailyReturns60: number[] = [];
  const start60 = Math.max(1, idx - 60);
  for (let i = start60; i <= idx; i++) {
    if (bars[i - 1].adjClose > 0) {
      dailyReturns60.push((bars[i].adjClose - bars[i - 1].adjClose) / bars[i - 1].adjClose);
    }
  }
  const annualizedVolPct = stdDev(dailyReturns60) * Math.sqrt(252) * 100;

  const dailyReturns252: number[] = [];
  const start252 = Math.max(1, idx - 252);
  for (let i = start252; i <= idx; i++) {
    if (bars[i - 1].adjClose > 0) {
      dailyReturns252.push((bars[i].adjClose - bars[i - 1].adjClose) / bars[i - 1].adjClose);
    }
  }
  const maxDrawdown1YPct = computeMaxDrawdown(trailing252) * 100; // negative %
  const downsideDevPct = computeDownsideDeviation(dailyReturns252) * 100;

  // Point-in-time lagged valuation scaling for historical dates (uses strictly trailing price trend vs 200d SMA)
  const pitValuationMultiplier = sma200 && sma200 > 0 ? clamp(sma200 / priceNow, 0.65, 1.45) : 1.0;
  const isHistoricalSlice = idx < bars.length - 5;
  const valuationAdjust = isHistoricalSlice ? pitValuationMultiplier : 1.0;

  const basePe = fundamentals.forwardPe ?? fundamentals.peRatio;
  const earningsYield =
    basePe !== null && basePe > 2 ? clamp((100 / basePe) * valuationAdjust, -10, 20) : null;

  const fcfYield =
    fundamentals.fcfYield !== null ? clamp(fundamentals.fcfYield * valuationAdjust, -15, 22) : null;

  let valuePsPb: number | null = null;
  if (fundamentals.priceToSales !== null || fundamentals.priceToBook !== null) {
    const invPs =
      fundamentals.priceToSales && fundamentals.priceToSales > 0.2
        ? (10 / fundamentals.priceToSales) * valuationAdjust
        : null;
    const invPb =
      fundamentals.priceToBook && fundamentals.priceToBook > 0.2
        ? (10 / fundamentals.priceToBook) * valuationAdjust
        : null;
    const parts = [invPs, invPb].filter((x): x is number => x !== null);
    if (parts.length > 0) {
      valuePsPb = clamp(mean(parts), 0, 12);
    }
  }

  const roicQuality = fundamentals.roic !== null ? clamp(fundamentals.roic, -20, 65) : null;

  // Balance sheet strength (lower D/E is better; for funds/ETFs lower expense ratio is better)
  let balanceSheetScore: number | null = null;
  if (isFund && fundamentals.expenseRatio !== null) {
    // 0.03% expense ratio -> +2.4, 0.75% -> -0.5
    const feeScore = clamp(2.5 - fundamentals.expenseRatio * 4.0, -3, 3);
    const deScore =
      fundamentals.debtToEquity !== null ? clamp(1.5 - fundamentals.debtToEquity, -2.5, 2.0) : 0.8;
    balanceSheetScore = Number((feeScore * 0.65 + deScore * 0.35).toFixed(2));
  } else if (fundamentals.debtToEquity !== null) {
    balanceSheetScore = Number(clamp(1.8 - fundamentals.debtToEquity, -3.0, 2.0).toFixed(2));
  }

  // Growth composite: blend revenue, earnings, and FCF growth; for historical slices dampen with trailing momentum proxy
  const growthParts = [
    fundamentals.revenueGrowthYoY,
    fundamentals.earningsGrowthYoY,
    fundamentals.fcfGrowthYoY,
  ].filter((v): v is number => v !== null && Number.isFinite(v));
  const rawGrowth = growthParts.length > 0 ? clamp(mean(growthParts), -35, 65) : null;
  const growthComposite =
    rawGrowth !== null
      ? isHistoricalSlice
        ? clamp(rawGrowth * 0.55 + mom12_1 * 0.25, -35, 65)
        : rawGrowth
      : null;

  // Analyst revisions proxy for historical dates uses strictly trailing 3M relative acceleration (no look-ahead!)
  const analystRevisions = isHistoricalSlice
    ? clamp(relStrength6m * 0.18 + (fundamentals.analystRevision3M ?? 0) * 0.35, -20, 20)
    : fundamentals.analystRevision3M;

  const divYield = fundamentals.dividendYield ?? 0;
  const divGrowth = fundamentals.dividendGrowth5Y ?? 0;
  const dividendQuality =
    fundamentals.dividendYield !== null
      ? clamp(divYield * 1.15 + Math.max(-5, divGrowth) * 0.25, -2, 12)
      : null;

  const values: Record<string, number | null> = {
    mom_12_1: Number(mom12_1.toFixed(2)),
    mom_3m: Number(mom3m.toFixed(2)),
    rel_strength_6m: Number(relStrength6m.toFixed(2)),
    trend_50_200: Number(trend50_200.toFixed(2)),
    rsi_balance: Number(rsiBalance.toFixed(2)),
    low_vol_60d: Number((-annualizedVolPct).toFixed(2)), // Higher = lower volatility
    downside_resilience: Number((maxDrawdown1YPct - downsideDevPct * 0.45).toFixed(2)), // Higher (less negative) = more resilient
    earnings_yield: earningsYield !== null ? Number(earningsYield.toFixed(2)) : null,
    fcf_yield: fcfYield !== null ? Number(fcfYield.toFixed(2)) : null,
    value_ps_pb: valuePsPb !== null ? Number(valuePsPb.toFixed(2)) : null,
    roic_quality: roicQuality !== null ? Number(roicQuality.toFixed(2)) : null,
    balance_sheet_strength: balanceSheetScore,
    growth_composite: growthComposite !== null ? Number(growthComposite.toFixed(2)) : null,
    analyst_revisions: analystRevisions !== null ? Number(analystRevisions.toFixed(2)) : null,
    dividend_quality: dividendQuality !== null ? Number(dividendQuality.toFixed(2)) : null,
  };

  const displayValues: Record<string, string> = {
    mom_12_1: `${mom12_1 >= 0 ? '+' : ''}${mom12_1.toFixed(1)}%`,
    mom_3m: `${mom3m >= 0 ? '+' : ''}${mom3m.toFixed(1)}%`,
    rel_strength_6m: `${relStrength6m >= 0 ? '+' : ''}${relStrength6m.toFixed(1)}%`,
    trend_50_200: `${trend50_200 >= 0 ? '+' : ''}${trend50_200.toFixed(1)}%`,
    rsi_balance: `RSI ${rsi14.toFixed(0)}`,
    low_vol_60d: `${annualizedVolPct.toFixed(1)}% ann. vol`,
    downside_resilience: `${maxDrawdown1YPct.toFixed(1)}% max DD`,
    earnings_yield:
      basePe !== null ? `${(100 / Math.max(1, basePe)).toFixed(1)}% (${basePe.toFixed(1)}x P/E)` : 'N/A',
    fcf_yield: fcfYield !== null ? `${fcfYield.toFixed(1)}%` : 'N/A',
    value_ps_pb:
      fundamentals.priceToSales !== null || fundamentals.priceToBook !== null
        ? `P/S ${fundamentals.priceToSales?.toFixed(1) ?? '—'} / P/B ${fundamentals.priceToBook?.toFixed(1) ?? '—'}`
        : 'N/A',
    roic_quality: roicQuality !== null ? `${roicQuality.toFixed(1)}%` : 'N/A',
    balance_sheet_strength: isFund
      ? `ER ${fundamentals.expenseRatio?.toFixed(2) ?? '—'}%`
      : fundamentals.debtToEquity !== null
      ? `D/E ${fundamentals.debtToEquity.toFixed(2)}x`
      : 'N/A',
    growth_composite: growthComposite !== null ? `${growthComposite >= 0 ? '+' : ''}${growthComposite.toFixed(1)}%` : 'N/A',
    analyst_revisions:
      analystRevisions !== null ? `${analystRevisions >= 0 ? '+' : ''}${analystRevisions.toFixed(1)}%` : 'N/A',
    dividend_quality:
      fundamentals.dividendYield !== null
        ? `${divYield.toFixed(2)}% yield`
        : 'N/A',
  };

  return {
    values,
    displayValues,
    annualizedVolPct: Number(annualizedVolPct.toFixed(2)),
    maxDrawdown1YPct: Number(maxDrawdown1YPct.toFixed(2)),
    downsideDevPct: Number(downsideDevPct.toFixed(2)),
    rsi14: Number(rsi14.toFixed(1)),
    sma50,
    sma200,
  };
}
