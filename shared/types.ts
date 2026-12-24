export type AssetType = 'STOCK' | 'ETF' | 'INDEX_FUND' | 'MUTUAL_FUND';

export type HorizonKey = 'short' | 'medium' | 'long';

export type DataFreshness = 'LIVE' | 'DELAYED' | 'HISTORICAL' | 'CACHED' | 'FALLBACK_SIMULATED';

export type MarketRegime =
  | 'BULL_TRENDING'
  | 'BEAR_DRAWDOWN'
  | 'HIGH_VOLATILITY'
  | 'SIDEWAYS_TRANSITION';

export type RiskLevel = 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';

export interface HorizonConfig {
  shortMinMonths: number;
  shortMaxMonths: number;
  mediumMinMonths: number;
  mediumMaxMonths: number;
  longMinYears: number;
  longMaxYears: number;
}

export interface AppSettings {
  horizons: HorizonConfig;
  defaultBenchmark: string; // e.g., 'SPY'
  riskTolerance: 'CONSERVATIVE' | 'BALANCED' | 'GROWTH' | 'AGGRESSIVE';
  autoRefreshMinutes: number;
  includeMutualFunds: boolean;
  includeEtfs: boolean;
  includeStocks: boolean;
  apiKeys: {
    fredApiKey?: string;
    alphaVantageApiKey?: string;
    finnhubApiKey?: string;
  };
  customTickers: string[];
  updatedAt: string;
}

export interface DataProvenance {
  source: string; // e.g., 'Yahoo Finance', 'FRED', 'SQLite Cache', 'Fallback Historical Model'
  freshness: DataFreshness;
  fetchedAt: string; // ISO timestamp
  asOfDate: string; // YYYY-MM-DD of latest bar/observation
  corporateActionsAdjusted: boolean;
  notes?: string;
}

export interface PriceBar {
  date: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  adjClose: number; // Split & dividend adjusted total return price
  volume: number;
  dividend?: number;
  splitRatio?: number;
}

export interface FundamentalMetrics {
  asOfDate: string;
  peRatio: number | null;
  forwardPe: number | null;
  priceToSales: number | null;
  priceToBook: number | null;
  fcfYield: number | null; // Free Cash Flow / Market Cap (%)
  fcfGrowthYoY: number | null; // (%)
  revenueGrowthYoY: number | null; // (%)
  earningsGrowthYoY: number | null; // (%)
  debtToEquity: number | null;
  roic: number | null; // Return on Invested Capital (%)
  dividendYield: number | null; // (%)
  dividendGrowth5Y: number | null; // (%)
  analystRevision3M: number | null; // EPS revision % over last 90 days
  expenseRatio: number | null; // For ETFs / Index / Mutual funds (%)
  marketCapBillions: number | null;
  beta: number | null;
  provenance: DataProvenance;
}

export interface AssetProfile {
  ticker: string;
  name: string;
  assetType: AssetType;
  sector: string;
  benchmarkTicker: string;
  description: string;
  isDelistedControl?: boolean; // For survivorship bias control cohort
}

export interface IndicatorValue {
  id: string;
  name: string;
  category: 'MOMENTUM' | 'TREND' | 'VALUATION' | 'QUALITY' | 'GROWTH' | 'INCOME' | 'RISK' | 'SENTIMENT' | 'MACRO';
  rawValue: number | null;
  formattedValue: string;
  zScore: number; // Cross-sectional standardized score
  historicalIC: Record<HorizonKey, number>; // Empirical Spearman rank IC from backtest
  contribution: Record<HorizonKey, number>; // Weighted contribution to horizon score
  direction: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
  plainEnglish: string;
}

export interface HorizonPrediction {
  horizon: HorizonKey;
  label: string; // e.g., "1–3 Months"
  targetDays: number;
  expectedReturnPct: number; // Point estimate (%)
  returnRangeLowPct: number; // 15th percentile interval
  returnRangeHighPct: number; // 85th percentile interval
  benchmarkExpectedReturnPct: number;
  expectedAlphaPct: number;
  outperformanceProbability: number; // 0 to 100 (%) calibrated via logistic regression
  confidenceScore: number; // 0 to 100 (%) distinct from expected return and risk
  historicalHitRatePct: number; // Backtested accuracy for this horizon
}

export interface AssetPrediction {
  ticker: string;
  name: string;
  assetType: AssetType;
  sector: string;
  benchmarkTicker: string;
  currentPrice: number;
  dailyChangePct: number;
  overallScore: number; // 0 to 100 composite predictive score
  rank: number;
  riskRating: RiskLevel;
  riskScore: number; // 0 to 100 (higher = riskier, explicitly separated from predictive score)
  annualizedVolatilityPct: number;
  maxDrawdown1YPct: number;
  downsideDeviationPct: number;
  confidenceScore: number; // 0 to 100 overall model confidence
  outperformanceProbability: number; // Blended or primary horizon probability (%)
  predictions: Record<HorizonKey, HorizonPrediction>;
  supportingReasons: string[];
  riskFactors: string[];
  indicators: IndicatorValue[];
  fundamentals: FundamentalMetrics;
  priceProvenance: DataProvenance;
  analyzedAt: string; // ISO timestamp
  marketRegime: MarketRegime;
  modelVersion: string;
}

export interface AssetDetailResponse {
  prediction: AssetPrediction;
  priceHistory: Array<{
    date: string;
    price: number;
    adjClose: number;
    sma50: number | null;
    sma200: number | null;
    benchmarkNormalized: number | null;
  }>;
  description: string;
  historicalSnapshots: PredictionSnapshotRecord[];
}

export interface PredictionEvaluation {
  windowLabel: '1M' | '3M' | '6M' | '1Y' | '3Y' | 'CURRENT';
  evaluatedAt: string;
  targetDate: string;
  daysElapsed: number;
  actualPrice: number;
  actualTotalReturnPct: number;
  benchmarkReturnPct: number;
  actualAlphaPct: number;
  predictedReturnPct: number;
  predictionErrorPct: number; // actual - predicted
  outperformedBenchmark: boolean;
  directionCorrect: boolean;
  isMatured: boolean;
}

export interface PredictionSnapshotRecord {
  id: string;
  snapshotType: 'LIVE_SNAPSHOT' | 'BACKFILLED_WALK_FORWARD';
  createdAt: string; // ISO timestamp
  recommendationDate: string; // YYYY-MM-DD (immutable)
  ticker: string;
  name: string;
  assetType: AssetType;
  sector: string;
  benchmarkTicker: string;
  originalPrice: number;
  originalScore: number;
  originalRiskRating: RiskLevel;
  originalConfidence: number;
  originalOutperformanceProb: number;
  originalPeRatio?: number | null;
  marketRegimeAtCreation: MarketRegime;
  modelVersion: string;
  shortPredictedReturnPct: number;
  mediumPredictedReturnPct: number;
  longPredictedReturnPct: number;
  supportingReasons: string[];
  riskFactors: string[];
  supportingIndicators: Array<{ id: string; name: string; formattedValue: string; zScore: number }>;
  aiNewsScore?: number; // Immutable time-decayed AI modifier (-10 to +10) captured at snapshot time
  aiNewsRationale?: string;
  aiNewsUpdatedAt?: string;
  evaluations: Record<string, PredictionEvaluation>;
}

export interface HistoryAnalyticsSummary {
  totalSnapshots: number;
  maturedEvaluationsCount: number;
  overallDirectionAccuracyPct: number;
  overallBeatBenchmarkPct: number;
  avgPredictedReturnPct: number;
  avgActualReturnPct: number;
  avgAlphaPct: number;
  meanAbsoluteErrorPct: number;
  byHorizon: Array<{
    window: string;
    count: number;
    beatBenchmarkPct: number;
    directionAccuracyPct: number;
    avgPredictedPct: number;
    avgActualPct: number;
    avgAlphaPct: number;
  }>;
  byCategory: Array<{
    category: AssetType;
    count: number;
    beatBenchmarkPct: number;
    avgActualPct: number;
    avgPredictedPct: number;
    avgAlphaPct: number;
  }>;
  byRegime: Array<{
    regime: MarketRegime;
    count: number;
    beatBenchmarkPct: number;
    avgActualPct: number;
    avgAlphaPct: number;
  }>;
}

export interface MacroIndicatorItem {
  id: string;
  name: string;
  value: number;
  previousValue: number;
  change: number;
  unit: string;
  signal: 'BULLISH' | 'NEUTRAL' | 'CAUTIOUS' | 'BEARISH';
  description: string;
  history: Array<{ date: string; value: number }>;
  provenance: DataProvenance;
}

export interface IndexPerformanceItem {
  ticker: string;
  name: string;
  price: number;
  change1DPct: number;
  change1MPct: number;
  change3MPct: number;
  changeYTDPct: number;
  change1YPct: number;
  aboveSma200: boolean;
  provenance: DataProvenance;
}

export interface SectorPerformanceItem {
  ticker: string;
  sector: string;
  change1MPct: number;
  change3MPct: number;
  change1YPct: number;
  relativeStrengthVsSpy: number;
  momentumScore: number;
}

export interface MarketOverviewResponse {
  regime: {
    current: MarketRegime;
    label: string;
    confidencePct: number;
    description: string;
    drivers: string[];
    spyAbove200Sma: boolean;
    vixLevel: number;
    yieldCurveSpread: number;
  };
  indices: IndexPerformanceItem[];
  sectors: SectorPerformanceItem[];
  macroIndicators: MacroIndicatorItem[];
  updatedAt: string;
}

export interface IndicatorEvidence {
  id: string;
  name: string;
  category: string;
  shortIC: number;
  mediumIC: number;
  longIC: number;
  shortTStat: number;
  mediumTStat: number;
  longTStat: number;
  shortWeight: number;
  mediumWeight: number;
  longWeight: number;
  hitRatePct: number;
  evidenceSummary: string;
}

export interface BacktestEquityPoint {
  date: string;
  top5Portfolio: number; // Indexed to 100
  survivorshipAdjustedTop5: number; // Indexed to 100
  benchmarkSpy: number; // Indexed to 100
  regime: MarketRegime;
}

export interface CalibrationBin {
  predictedBucketLabel: string;
  predictedAvgProbPct: number;
  realizedOutperformPct: number;
  sampleCount: number;
}

export interface ModelPerformanceReport {
  modelVersion: string;
  lastTrainedAt: string;
  methodology: string;
  lookAheadBiasProtection: string[];
  survivorshipBiasAudit: {
    activeUniverseCount: number;
    delistedControlCount: number;
    headlineAnnualizedReturnPct: number;
    survivorshipAdjustedAnnualizedReturnPct: number;
    estimatedSurvivorshipDragPct: number;
    notes: string;
  };
  backtestPeriod: {
    startDate: string;
    endDate: string;
    rebalanceCount: number;
    totalObservations: number;
  };
  horizonMetrics: Record<
    HorizonKey,
    {
      label: string;
      meanIC: number;
      icIR: number; // Information Ratio of IC
      topQuintileAnnualizedReturnPct: number;
      benchmarkAnnualizedReturnPct: number;
      annualizedAlphaPct: number;
      hitRateBeatBenchmarkPct: number;
      rmsePct: number;
      sharpeRatio: number;
      maxDrawdownPct: number;
      brierScore: number;
    }
  >;
  regimePerformance: Array<{
    regime: MarketRegime;
    label: string;
    periods: number;
    top5AvgReturnPct: number;
    benchmarkAvgReturnPct: number;
    alphaPct: number;
    beatBenchmarkPct: number;
  }>;
  indicatorEvidence: IndicatorEvidence[];
  equityCurve: BacktestEquityPoint[];
  calibrationCurve: CalibrationBin[];
}

export interface DashboardResponse {
  top5: AssetPrediction[];
  marketRegime: MarketOverviewResponse['regime'];
  modelSummary: {
    modelVersion: string;
    lastTrainedAt: string;
    mediumHorizonHitRatePct: number;
    mediumHorizonAlphaPct: number;
    universeAnalyzed: number;
  };
  dataStatus: {
    lastRefreshAt: string;
    liveCount: number;
    delayedCount: number;
    cachedCount: number;
    fallbackCount: number;
    sources: string[];
  };
  settings: AppSettings;
}

export interface QualitativeCatalyst {
  headline: string;
  date: string; // YYYY-MM-DD
  source?: string;
  impact: number; // -10 to +10 contribution hint
  url?: string;
}

export interface QualitativeAssetScore {
  ticker: string;
  score: number; // Time-decayed bounded modifier (-10 to +10)
  rawScore: number; // Undecayed AI modifier (-10 to +10)
  timeWeight: number; // 0 to 1 exponential decay multiplier
  sentiment: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  rationale: string; // One-sentence plain-English summary
  catalysts: QualitativeCatalyst[];
  source: string; // e.g., 'Gemini AI + Google News RSS'
  updatedAt: string; // ISO timestamp
}

export interface QualitativeScoresFile {
  generatedAt: string;
  model: string;
  mode: 'LIVE_AI' | 'HEADLINE_ONLY' | 'NEUTRAL_BASELINE';
  halfLifeDays: number;
  scores: Record<string, QualitativeAssetScore>;
}
