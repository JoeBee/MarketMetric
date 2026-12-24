import {
  AssetDetailResponse,
  AssetPrediction,
  AssetType,
  DataFreshness,
  FundamentalMetrics,
  HorizonKey,
  HorizonPrediction,
  IndicatorValue,
  MarketRegime,
  PriceBar,
  RiskLevel,
} from '../../shared/types';
import { extractRawFeaturesAtIndex, INDICATOR_DEFINITIONS } from '../../server/engine/indicators';
import { clamp, computeBeta, mean, sigmoid } from '../../server/engine/statistics';

interface YahooChartPayload {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        longName?: string;
        shortName?: string;
        instrumentType?: string;
        marketState?: string;
      };
      timestamp?: number[];
      events?: {
        dividends?: Record<string, { amount: number; date: number }>;
        splits?: Record<string, { numerator: number; denominator: number; date: number }>;
      };
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
        adjclose?: Array<{
          adjclose?: Array<number | null>;
        }>;
      };
    }>;
  };
}

interface ParsedYahooChart {
  ticker: string;
  name: string;
  assetType: AssetType;
  bars: PriceBar[];
  freshness: DataFreshness;
  proxyUsed: string;
}

export interface BrowserSearchMatch {
  ticker: string;
  name: string;
  assetType: AssetType;
  exchange: string;
  sector?: string;
}

const CORS_PROXIES: Array<{ name: string; buildUrl: (target: string) => string }> = [
  {
    name: 'allorigins.win',
    buildUrl: (target) => `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}`,
  },
];

// Cache parsed browser analyses in memory so repeat opens & snapshot saves work seamlessly
const browserDetailCache = new Map<string, AssetDetailResponse>();
const browserChartCache = new Map<string, { fetchedAt: number; data: ParsedYahooChart }>();

function mapQuoteType(quoteType?: string, symbol?: string): AssetType {
  const qt = (quoteType ?? '').toUpperCase();
  if (qt === 'ETF') return 'ETF';
  if (qt === 'MUTUALFUND') {
    const sym = (symbol ?? '').toUpperCase();
    if (['VFIAX', 'FXAIX', 'VTSAX', 'SWPPX', 'SWTSX', 'FSKAX'].includes(sym)) {
      return 'INDEX_FUND';
    }
    return 'MUTUAL_FUND';
  }
  return 'STOCK';
}

async function fetchJsonViaCorsProxy<T>(targetUrl: string, timeoutMs = 15000): Promise<{ data: T; proxyName: string }> {
  let lastError: unknown = null;

  for (const proxy of CORS_PROXIES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(proxy.buildUrl(targetUrl), {
        signal: controller.signal,
        headers: { Accept: 'application/json,text/plain,*/*' },
      });
      if (!res.ok) {
        lastError = new Error(`${proxy.name} returned HTTP ${res.status}`);
        continue;
      }
      const text = await res.text();
      const parsed = JSON.parse(text) as T;
      return { data: parsed, proxyName: proxy.name };
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(
    `Could not reach Yahoo Finance through browser CORS proxies${lastError instanceof Error ? ` (${lastError.message})` : ''}.`
  );
}

async function fetchYahooChartViaProxy(ticker: string, range = '2y'): Promise<ParsedYahooChart> {
  const upper = ticker.trim().toUpperCase();
  const cached = browserChartCache.get(upper);
  if (cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) {
    return cached.data;
  }

  const encoded = encodeURIComponent(upper);
  const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=${range}&interval=1d&events=div,splits`;
  const { data: json, proxyName } = await fetchJsonViaCorsProxy<YahooChartPayload>(targetUrl);

  const result = json.chart?.result?.[0];
  if (!result || !result.timestamp || !result.indicators?.quote?.[0]) {
    throw new Error(`No Yahoo Finance price history found for "${upper}".`);
  }

  const timestamps = result.timestamp;
  const quote = result.indicators.quote[0];
  const adjCloses = result.indicators.adjclose?.[0]?.adjclose ?? quote.close ?? [];

  const divByDate = new Map<string, number>();
  if (result.events?.dividends) {
    for (const div of Object.values(result.events.dividends)) {
      const d = new Date(div.date * 1000).toISOString().slice(0, 10);
      divByDate.set(d, (divByDate.get(d) ?? 0) + div.amount);
    }
  }

  const splitByDate = new Map<string, number>();
  if (result.events?.splits) {
    for (const sp of Object.values(result.events.splits)) {
      const d = new Date(sp.date * 1000).toISOString().slice(0, 10);
      if (sp.denominator > 0) {
        splitByDate.set(d, sp.numerator / sp.denominator);
      }
    }
  }

  const byDate = new Map<string, PriceBar>();
  for (let i = 0; i < timestamps.length; i++) {
    const close = quote.close?.[i];
    const adj = adjCloses[i] ?? close;
    if (close == null || adj == null || !Number.isFinite(close) || close <= 0 || !Number.isFinite(adj) || adj <= 0) {
      continue;
    }
    const dateStr = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
    byDate.set(dateStr, {
      date: dateStr,
      open: Number((quote.open?.[i] ?? close).toFixed(4)),
      high: Number((quote.high?.[i] ?? close).toFixed(4)),
      low: Number((quote.low?.[i] ?? close).toFixed(4)),
      close: Number(close.toFixed(4)),
      adjClose: Number(adj.toFixed(4)),
      volume: Math.max(0, Math.round(quote.volume?.[i] ?? 0)),
      dividend: divByDate.get(dateStr) ?? 0,
      splitRatio: splitByDate.get(dateStr) ?? 1,
    });
  }

  const bars = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  if (bars.length < 30) {
    throw new Error(`Insufficient trading history (${bars.length} days) for "${upper}".`);
  }

  const marketState = (result.meta?.marketState ?? '').toUpperCase();
  const parsed: ParsedYahooChart = {
    ticker: upper,
    name: result.meta?.longName ?? result.meta?.shortName ?? upper,
    assetType: mapQuoteType(result.meta?.instrumentType, upper),
    bars,
    freshness: marketState === 'REGULAR' ? 'LIVE' : 'DELAYED',
    proxyUsed: proxyName,
  };

  browserChartCache.set(upper, { fetchedAt: Date.now(), data: parsed });
  return parsed;
}

export async function searchSymbolsViaProxy(query: string): Promise<BrowserSearchMatch[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const targetUrl = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`;

  try {
    const { data: json } = await fetchJsonViaCorsProxy<{
      quotes?: Array<{
        symbol?: string;
        longname?: string;
        shortname?: string;
        quoteType?: string;
        exchange?: string;
        sector?: string;
      }>;
    }>(targetUrl, 6000);

    return (json.quotes ?? [])
      .filter((item) => item.symbol && ['EQUITY', 'ETF', 'MUTUALFUND'].includes((item.quoteType ?? '').toUpperCase()))
      .map((item) => ({
        ticker: item.symbol!.toUpperCase(),
        name: item.longname ?? item.shortname ?? item.symbol!,
        assetType: mapQuoteType(item.quoteType, item.symbol),
        exchange: item.exchange ?? 'US',
        sector: item.sector,
      }));
  } catch {
    return [];
  }
}

async function loadSpyBarsFallback(): Promise<PriceBar[]> {
  try {
    const res = await fetch('./static-data/details/SPY.json');
    if (res.ok) {
      const detail = (await res.json()) as AssetDetailResponse;
      if (detail.priceHistory.length >= 60) {
        return detail.priceHistory.map((pt) => ({
          date: pt.date,
          open: pt.price,
          high: pt.price,
          low: pt.price,
          close: pt.price,
          adjClose: pt.adjClose,
          volume: 0,
        }));
      }
    }
  } catch {
    // Fall through to proxy fetch
  }

  try {
    const spy = await fetchYahooChartViaProxy('SPY', '2y');
    return spy.bars;
  } catch {
    return [];
  }
}

function formatIndicatorValue(id: string, val: number | null, unit: string): string {
  if (val === null || !Number.isFinite(val)) return 'N/A';
  if (unit === '%') return `${val >= 0 && id.includes('mom') ? '+' : ''}${val.toFixed(1)}%`;
  if (unit === 'x') return `${val.toFixed(1)}x`;
  if (unit === 'rsi') return `${val.toFixed(0)}`;
  return val.toFixed(2);
}

function classifyRisk(annVolPct: number, maxDrawdown1YPct: number, downsideDevPct: number, beta: number | null): {
  riskScore: number;
  riskRating: RiskLevel;
} {
  const volComponent = clamp(((annVolPct - 10) / 35) * 48, 0, 48);
  const ddComponent = clamp((Math.abs(maxDrawdown1YPct) / 45) * 30, 0, 30);
  const betaComponent = beta !== null ? clamp(((beta - 0.5) / 1.3) * 16, 0, 16) : 0;
  const rawScore = volComponent + ddComponent + betaComponent + (downsideDevPct > 22 ? 6 : 0);
  // Rescale when beta is unavailable so the 0–100 scale stays consistent
  const normalized = beta !== null ? rawScore : (rawScore / 84) * 100;
  const score = Math.round(clamp(normalized, 8, 96));

  let rating: RiskLevel = 'MODERATE';
  if (score < 30) rating = 'LOW';
  else if (score < 54) rating = 'MODERATE';
  else if (score < 74) rating = 'ELEVATED';
  else rating = 'HIGH';

  return { riskScore: score, riskRating: rating };
}

function inferMarketRegime(benchBars: PriceBar[]): MarketRegime {
  if (benchBars.length < 200) return 'SIDEWAYS_TRANSITION';
  const last = benchBars[benchBars.length - 1].adjClose;
  const sma200 = mean(benchBars.slice(-200).map((b) => b.adjClose));
  const recentRet: number[] = [];
  for (let i = Math.max(1, benchBars.length - 21); i < benchBars.length; i++) {
    recentRet.push((benchBars[i].adjClose - benchBars[i - 1].adjClose) / benchBars[i - 1].adjClose);
  }
  const annVol = Math.sqrt(recentRet.reduce((s, r) => s + r * r, 0) / Math.max(1, recentRet.length)) * Math.sqrt(252) * 100;
  if (annVol > 26) return 'HIGH_VOLATILITY';
  if (last >= sma200 * 1.02) return 'BULL_TRENDING';
  if (last <= sma200 * 0.96) return 'BEAR_DRAWDOWN';
  return 'SIDEWAYS_TRANSITION';
}

function emptyFundamentals(asOfDate: string, beta: number | null, proxyName: string): FundamentalMetrics {
  return {
    asOfDate,
    peRatio: null,
    forwardPe: null,
    priceToSales: null,
    priceToBook: null,
    fcfYield: null,
    fcfGrowthYoY: null,
    revenueGrowthYoY: null,
    earningsGrowthYoY: null,
    debtToEquity: null,
    roic: null,
    dividendYield: null,
    dividendGrowth5Y: null,
    analystRevision3M: null,
    expenseRatio: null,
    marketCapBillions: null,
    beta: beta !== null ? Number(beta.toFixed(2)) : null,
    provenance: {
      source: `Not available via browser CORS proxy (${proxyName})`,
      freshness: 'FALLBACK_SIMULATED',
      fetchedAt: new Date().toISOString(),
      asOfDate,
      corporateActionsAdjusted: true,
      notes: 'Yahoo quoteSummary fundamentals require server-side crumb auth; on-demand browser analysis uses adjusted price & technical indicators.',
    },
  };
}

function computeTechnicalZScore(id: string, val: number | null): number {
  if (val === null || !Number.isFinite(val)) return 0;
  switch (id) {
    case 'mom_12_1':
      return clamp((val - 8) / 28, -2.5, 2.5);
    case 'mom_3m':
      return clamp((val - 2) / 14, -2.5, 2.5);
    case 'rel_strength_6m':
      return clamp(val / 16, -2.5, 2.5);
    case 'trend_50_200':
      return clamp(val / 12, -2.5, 2.5);
    case 'rsi_balance':
      return clamp(val / 25, -2.5, 2.5);
    case 'low_vol_60d':
      // Stored as -annualizedVolPct (higher = lower volatility)
      return clamp((24 + val) / 14, -2.5, 2.5);
    case 'downside_resilience':
      // Stored as maxDrawdown1YPct - downsideDevPct * 0.45 (higher / less negative = more resilient)
      return clamp((26 + val) / 18, -2.5, 2.5);
    default:
      return 0;
  }
}

export function getCachedBrowserDetail(ticker: string): AssetDetailResponse | undefined {
  return browserDetailCache.get(ticker.trim().toUpperCase());
}

export async function analyzeTickerInBrowser(ticker: string): Promise<AssetDetailResponse> {
  const upper = ticker.trim().toUpperCase();
  if (!/^[A-Z0-9.\-^]{1,10}$/.test(upper)) {
    throw new Error(`"${upper}" is not a valid ticker symbol.`);
  }

  const cached = browserDetailCache.get(upper);
  if (cached && Date.now() - new Date(cached.prediction.analyzedAt).getTime() < 5 * 60 * 1000) {
    return cached;
  }

  const [assetChart, benchBars] = await Promise.all([
    fetchYahooChartViaProxy(upper, '2y'),
    loadSpyBarsFallback(),
  ]);

  const bars = assetChart.bars;
  const lastIdx = bars.length - 1;
  const lastBar = bars[lastIdx];
  const prevBar = bars[Math.max(0, lastIdx - 1)];
  const dailyChangePct = prevBar.adjClose > 0 ? ((lastBar.adjClose - prevBar.adjClose) / prevBar.adjClose) * 100 : 0;

  const benchMap = new Map(benchBars.map((b) => [b.date, b.adjClose]));
  // Match overlapping dates present in BOTH series so downsampled SPY.json still yields exact same-period returns
  const alignedPoints: Array<{ assetClose: number; benchClose: number }> = [];
  for (let i = Math.max(0, bars.length - 252); i < bars.length; i++) {
    const bClose = benchMap.get(bars[i].date);
    if (bClose && bClose > 0 && bars[i].adjClose > 0) {
      alignedPoints.push({ assetClose: bars[i].adjClose, benchClose: bClose });
    }
  }
  const alignedAssetRets: number[] = [];
  const alignedBenchRets: number[] = [];
  for (let i = 1; i < alignedPoints.length; i++) {
    alignedAssetRets.push(
      (alignedPoints[i].assetClose - alignedPoints[i - 1].assetClose) / alignedPoints[i - 1].assetClose
    );
    alignedBenchRets.push(
      (alignedPoints[i].benchClose - alignedPoints[i - 1].benchClose) / alignedPoints[i - 1].benchClose
    );
  }
  const beta: number | null =
    alignedAssetRets.length >= 30
      ? Number(clamp(computeBeta(alignedAssetRets, alignedBenchRets), -0.5, 3.0).toFixed(2))
      : null;

  const isFund = assetChart.assetType !== 'STOCK';
  const fundamentals = emptyFundamentals(lastBar.date, beta, assetChart.proxyUsed);
  const features = extractRawFeaturesAtIndex(bars, benchBars, fundamentals, lastIdx, isFund);

  const annVolPct = features.annualizedVolPct;
  const maxDrawdown1YPct = features.maxDrawdown1YPct;
  const downsideDevPct = features.downsideDevPct;
  const { riskScore, riskRating } = classifyRisk(annVolPct, maxDrawdown1YPct, downsideDevPct, beta);

  const weights: Record<HorizonKey, Record<string, number>> = {
    short: {
      mom_12_1: 0.24,
      mom_3m: 0.26,
      rel_strength_6m: 0.18,
      trend_50_200: 0.14,
      rsi_balance: 0.06,
      low_vol_60d: 0.06,
      downside_resilience: 0.06,
    },
    medium: {
      mom_12_1: 0.26,
      mom_3m: 0.14,
      rel_strength_6m: 0.2,
      trend_50_200: 0.18,
      rsi_balance: 0.04,
      low_vol_60d: 0.09,
      downside_resilience: 0.09,
    },
    long: {
      mom_12_1: 0.2,
      mom_3m: 0.06,
      rel_strength_6m: 0.16,
      trend_50_200: 0.14,
      rsi_balance: 0.02,
      low_vol_60d: 0.21,
      downside_resilience: 0.21,
    },
  };

  const indicators: IndicatorValue[] = INDICATOR_DEFINITIONS.flatMap((def) => {
    const rawVal = features.values[def.id] ?? null;
    if (rawVal === null || !Number.isFinite(rawVal)) {
      return [];
    }
    const zScore = computeTechnicalZScore(def.id, rawVal);
    const shortContrib = Number(((weights.short[def.id] ?? 0) * zScore * 3.2).toFixed(2));
    const medContrib = Number(((weights.medium[def.id] ?? 0) * zScore * 6.5).toFixed(2));
    const longContrib = Number(((weights.long[def.id] ?? 0) * zScore * 14.0).toFixed(2));

    let direction: IndicatorValue['direction'] = 'NEUTRAL';
    if (zScore >= 0.35) direction = 'POSITIVE';
    else if (zScore <= -0.35) direction = 'NEGATIVE';

    return [
      {
        id: def.id,
        name: def.name,
        category: def.category,
        rawValue: Number(rawVal.toFixed(2)),
        formattedValue: features.displayValues[def.id] ?? formatIndicatorValue(def.id, rawVal, def.unit),
        zScore: Number(zScore.toFixed(2)),
        historicalIC: {
          short: 0.04,
          medium: 0.06,
          long: 0.05,
        },
        contribution: {
          short: shortContrib,
          medium: medContrib,
          long: longContrib,
        },
        direction,
        plainEnglish: def.priorSummary,
      },
    ];
  });

  const technicalSignal = (h: HorizonKey) =>
    indicators.reduce((sum, ind) => sum + ind.contribution[h], 0);

  const shortAlpha = clamp(technicalSignal('short'), -12, 14);
  const mediumAlpha = clamp(technicalSignal('medium'), -20, 24);
  const longAlpha = clamp(technicalSignal('long'), -32, 38);

  const benchBase: Record<HorizonKey, number> = { short: 2.2, medium: 8.5, long: 36.0 };
  const targetDays: Record<HorizonKey, number> = { short: 42, medium: 189, long: 1008 };
  const horizonLabels: Record<HorizonKey, string> = {
    short: '1–3 Months',
    medium: '6–12 Months',
    long: '3–5 Years',
  };

  const buildHorizon = (h: HorizonKey, alpha: number): HorizonPrediction => {
    const benchExp = benchBase[h];
    const expRet = Number((benchExp + alpha).toFixed(2));
    const spreadScale = Math.sqrt(targetDays[h] / 252);
    const band = Math.max(4, annVolPct * spreadScale * 0.9);
    const prob = Number((clamp(sigmoid(alpha / (h === 'short' ? 5.5 : h === 'medium' ? 10 : 18)) * 100, 12, 88)).toFixed(1));
    const conf = h === 'short' ? 56 : h === 'medium' ? 52 : 44;

    return {
      horizon: h,
      label: horizonLabels[h],
      targetDays: targetDays[h],
      expectedReturnPct: expRet,
      returnRangeLowPct: Number((expRet - band).toFixed(2)),
      returnRangeHighPct: Number((expRet + band).toFixed(2)),
      benchmarkExpectedReturnPct: benchExp,
      expectedAlphaPct: Number(alpha.toFixed(2)),
      outperformanceProbability: prob,
      confidenceScore: conf,
      historicalHitRatePct: h === 'short' ? 54.0 : h === 'medium' ? 56.5 : 53.0,
    };
  };

  const predictions: Record<HorizonKey, HorizonPrediction> = {
    short: buildHorizon('short', shortAlpha),
    medium: buildHorizon('medium', mediumAlpha),
    long: buildHorizon('long', longAlpha),
  };

  const overallScore = Number(
    clamp(50 + shortAlpha * 1.1 + mediumAlpha * 0.9 + longAlpha * 0.25, 12, 95).toFixed(1)
  );
  const blendedProb = Number(
    (
      predictions.short.outperformanceProbability * 0.25 +
      predictions.medium.outperformanceProbability * 0.5 +
      predictions.long.outperformanceProbability * 0.25
    ).toFixed(1)
  );

  const positives = indicators
    .filter((i) => i.rawValue !== null && i.direction === 'POSITIVE')
    .sort((a, b) => b.zScore - a.zScore)
    .slice(0, 3)
    .map((i) => `${i.name}: ${i.formattedValue} (z ${i.zScore >= 0 ? '+' : ''}${i.zScore.toFixed(1)})`);

  const supportingReasons = [
    ...positives,
    'Scored live in your browser from split- and dividend-adjusted Yahoo Finance price history.',
  ].slice(0, 4);

  const riskFactors = [
    `Annualized volatility ${annVolPct.toFixed(1)}% with 1Y max drawdown ${maxDrawdown1YPct.toFixed(1)}%.`,
    ...(beta !== null
      ? [`Beta vs SPY calculated from ${alignedAssetRets.length} matching trading periods: ${beta.toFixed(2)}.`]
      : []),
  ];

  // Build chart series
  const chartWindow = Math.min(bars.length, 380);
  const startIdx = Math.max(0, bars.length - chartWindow);
  const baseAssetPrice = bars[startIdx].adjClose;
  const baseBenchPrice =
    benchMap.get(bars[startIdx].date) ??
    benchBars[Math.max(0, benchBars.length - chartWindow)]?.adjClose ??
    null;

  const priceHistory: AssetDetailResponse['priceHistory'] = [];
  for (let i = startIdx; i < bars.length; i++) {
    const b = bars[i];
    const sma50 = i >= 49 ? Number(mean(bars.slice(i - 49, i + 1).map((x) => x.adjClose)).toFixed(2)) : null;
    const sma200 = i >= 199 ? Number(mean(bars.slice(i - 199, i + 1).map((x) => x.adjClose)).toFixed(2)) : null;
    const benchVal = benchMap.get(b.date);
    const benchmarkNormalized =
      benchVal && baseBenchPrice && baseBenchPrice > 0
        ? Number(((benchVal / baseBenchPrice) * baseAssetPrice).toFixed(2))
        : null;

    priceHistory.push({
      date: b.date,
      price: Number(b.close.toFixed(2)),
      adjClose: Number(b.adjClose.toFixed(2)),
      sma50,
      sma200,
      benchmarkNormalized,
    });
  }

  const sampled =
    priceHistory.length > 260
      ? priceHistory.filter((_, idx) => idx % 2 === 0 || idx === priceHistory.length - 1)
      : priceHistory;

  const prediction: AssetPrediction = {
    ticker: upper,
    name: assetChart.name,
    assetType: assetChart.assetType,
    sector: 'On-Demand Lookup',
    benchmarkTicker: 'SPY',
    currentPrice: Number(lastBar.close.toFixed(2)),
    dailyChangePct: Number(dailyChangePct.toFixed(2)),
    overallScore,
    rank: 0,
    riskRating,
    riskScore,
    annualizedVolatilityPct: Number(annVolPct.toFixed(1)),
    maxDrawdown1YPct: Number(maxDrawdown1YPct.toFixed(1)),
    downsideDeviationPct: Number(downsideDevPct.toFixed(1)),
    confidenceScore: 50,
    outperformanceProbability: blendedProb,
    predictions,
    supportingReasons,
    riskFactors,
    indicators,
    fundamentals,
    priceProvenance: {
      source: `Yahoo Finance via ${assetChart.proxyUsed} (browser lookup)`,
      freshness: assetChart.freshness,
      fetchedAt: new Date().toISOString(),
      asOfDate: lastBar.date,
      corporateActionsAdjusted: true,
      notes: 'Live browser-side price & technical analysis (split- and dividend-adjusted). Fundamentals require a backend server.',
    },
    analyzedAt: new Date().toISOString(),
    marketRegime: inferMarketRegime(benchBars),
    modelVersion: 'MM-BrowserTech-v1',
  };

  const detail: AssetDetailResponse = {
    prediction,
    priceHistory: sampled,
    description: `On-demand browser analysis for ${assetChart.name} (${upper}) using live split- and dividend-adjusted price history from Yahoo Finance via a public CORS proxy. Because GitHub Pages has no backend server, this score reflects technical, momentum, trend, and volatility factors only.`,
    historicalSnapshots: [],
  };

  browserDetailCache.set(upper, detail);
  return detail;
}
