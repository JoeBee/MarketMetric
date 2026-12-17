import crypto from 'node:crypto';
import {
  AppSettings,
  AssetDetailResponse,
  AssetPrediction,
  AssetType,
  DashboardResponse,
  HistoryAnalyticsSummary,
  IndexPerformanceItem,
  MarketOverviewResponse,
  MarketRegime,
  ModelPerformanceReport,
  PredictionEvaluation,
  PredictionSnapshotRecord,
  PriceBar,
  SectorPerformanceItem,
} from '../../shared/types.js';
import { BENCHMARK_TICKERS, MODEL_VERSION } from '../config.js';
import { LoadedAssetData, MarketDataService } from '../data/marketDataService.js';
import { MarketMetricRepository } from '../db/repository.js';
import { BacktestBundle, runWalkForwardBacktest } from './backtester.js';
import { scoreUniverseAtDate, selectTop5Opportunities } from './predictor.js';
import { detectMarketRegimeAtIndex } from './regime.js';
import { mean } from './statistics.js';

const INDEX_LABELS: Record<string, string> = {
  SPY: 'S&P 500 (SPY)',
  QQQ: 'Nasdaq-100 (QQQ)',
  DIA: 'Dow Jones Industrial (DIA)',
  IWM: 'Russell 2000 Small Cap (IWM)',
  BND: 'US Total Bond Market (BND)',
};

function findBarOnOrAfter(bars: PriceBar[], date: string): PriceBar | null {
  for (const b of bars) {
    if (b.date >= date) return b;
  }
  return null;
}

function findBarOnOrBefore(bars: PriceBar[], date: string): PriceBar | null {
  for (let i = bars.length - 1; i >= 0; i--) {
    if (bars[i].date <= date) return bars[i];
  }
  return null;
}

function addCalendarDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(startIso: string, endIso: string): number {
  const a = new Date(`${startIso}T00:00:00Z`).getTime();
  const b = new Date(`${endIso}T00:00:00Z`).getTime();
  return Math.max(0, Math.round((b - a) / (24 * 60 * 60 * 1000)));
}

function computeReturnOverTradingDays(bars: PriceBar[], days: number): number {
  if (bars.length < 2) return 0;
  const latest = bars[bars.length - 1].adjClose;
  const past = bars[Math.max(0, bars.length - 1 - days)].adjClose;
  return past > 0 ? Number((((latest - past) / past) * 100).toFixed(2)) : 0;
}

export class AnalysisService {
  private repo: MarketMetricRepository;
  private dataService: MarketDataService;

  private dataset: Awaited<ReturnType<MarketDataService['loadFullMarketDataset']>> | null = null;
  private backtest: BacktestBundle | null = null;
  private latestPredictions: AssetPrediction[] = [];
  private latestRegime: MarketOverviewResponse['regime'] | null = null;
  private lastRefreshAt = new Date().toISOString();
  private initPromise: Promise<void> | null = null;

  constructor(repo: MarketMetricRepository, dataService: MarketDataService) {
    this.repo = repo;
    this.dataService = dataService;
  }

  async ensureInitialized(): Promise<void> {
    if (this.dataset && this.backtest && this.latestPredictions.length > 0) return;
    if (!this.initPromise) {
      this.initPromise = this.refreshAndAnalyze({ forceRefresh: false }).finally(() => {
        this.initPromise = null;
      });
    }
    await this.initPromise;
  }

  async refreshAndAnalyze(options: { forceRefresh?: boolean; skipNetwork?: boolean } = {}): Promise<void> {
    const settings = this.repo.getSettings();
    const dataset = await this.dataService.loadFullMarketDataset(options);
    const spyBars = dataset.benchmarks.get('SPY')?.bars ?? [];

    const backtest = runWalkForwardBacktest(dataset.assets, dataset.delistedControls, spyBars, settings);
    this.repo.saveModelReport(backtest.report);

    const regime = detectMarketRegimeAtIndex(spyBars, spyBars.length - 1, dataset.macro);
    const predictions = scoreUniverseAtDate(
      dataset.assets,
      dataset.benchmarks,
      backtest.models,
      settings,
      regime.current
    );

    this.dataset = dataset;
    this.backtest = backtest;
    this.latestPredictions = predictions;
    this.latestRegime = regime;
    this.lastRefreshAt = new Date().toISOString();

    // Seed strict no-look-ahead historical walk-forward snapshots on first boot so Prediction History
    // immediately demonstrates evaluated 1M, 3M, 6M, and 1Y performance tracking.
    if (this.repo.getSnapshotCount() === 0 && spyBars.length > 300) {
      this.seedHistoricalWalkForwardSnapshots(dataset, backtest, settings);
    }

    // Save today's Top 5 as immutable LIVE_SNAPSHOT entries (idempotent per day + ticker)
    const top5 = selectTop5Opportunities(predictions, settings);
    this.captureSnapshots(top5, 'LIVE_SNAPSHOT');

    // Re-evaluate all immutable snapshots against latest corporate-action-adjusted market prices
    this.evaluateAllSnapshots();
  }

  private seedHistoricalWalkForwardSnapshots(
    dataset: Awaited<ReturnType<MarketDataService['loadFullMarketDataset']>>,
    backtest: BacktestBundle,
    settings: AppSettings
  ): void {
    const spyBars = dataset.benchmarks.get('SPY')?.bars ?? [];
    // Historical checkpoints ~14M, ~10M, ~7M, ~4M, and ~2M ago (in trading days)
    const offsets = [294, 210, 147, 84, 42];
    for (const offset of offsets) {
      const spyIdx = spyBars.length - 1 - offset;
      if (spyIdx < 260) continue;
      const histDate = spyBars[spyIdx].date;
      const histRegime = detectMarketRegimeAtIndex(spyBars, spyIdx);
      const histScores = scoreUniverseAtDate(
        dataset.assets,
        dataset.benchmarks,
        backtest.models,
        settings,
        histRegime.current,
        histDate
      );
      const top5 = selectTop5Opportunities(histScores, settings);
      this.captureSnapshots(top5, 'BACKFILLED_WALK_FORWARD', histDate);
    }
  }

  captureSnapshots(
    picks: AssetPrediction[],
    snapshotType: 'LIVE_SNAPSHOT' | 'BACKFILLED_WALK_FORWARD',
    overrideDate?: string
  ): number {
    let inserted = 0;
    const nowIso = new Date().toISOString();

    for (const p of picks) {
      const recDate = overrideDate ?? p.priceProvenance.asOfDate ?? nowIso.slice(0, 10);
      const id = crypto
        .createHash('sha256')
        .update(`${recDate}:${p.ticker}:${snapshotType}`)
        .digest('hex')
        .slice(0, 16);

      const ok = this.repo.insertImmutableSnapshot({
        id,
        snapshotType,
        createdAt: overrideDate ? `${overrideDate}T21:00:00.000Z` : nowIso,
        recommendationDate: recDate,
        ticker: p.ticker,
        name: p.name,
        assetType: p.assetType,
        sector: p.sector,
        benchmarkTicker: p.benchmarkTicker,
        originalPrice: p.currentPrice,
        originalScore: p.overallScore,
        originalRiskRating: p.riskRating,
        originalConfidence: p.confidenceScore,
        originalOutperformanceProb: p.outperformanceProbability,
        marketRegimeAtCreation: p.marketRegime,
        modelVersion: p.modelVersion,
        shortPredictedReturnPct: p.predictions.short.expectedReturnPct,
        mediumPredictedReturnPct: p.predictions.medium.expectedReturnPct,
        longPredictedReturnPct: p.predictions.long.expectedReturnPct,
        supportingReasons: p.supportingReasons,
        riskFactors: p.riskFactors,
        supportingIndicators: p.indicators.slice(0, 8).map((ind) => ({
          id: ind.id,
          name: ind.name,
          formattedValue: ind.formattedValue,
          zScore: ind.zScore,
        })),
      });
      if (ok) inserted++;
    }
    return inserted;
  }

  evaluateAllSnapshots(): void {
    if (!this.dataset) return;
    const snapshots = this.repo.getAllSnapshots();
    const nowIso = new Date().toISOString();
    const spyBars = this.dataset.benchmarks.get('SPY')?.bars ?? [];

    const windows: Array<{
      label: PredictionEvaluation['windowLabel'];
      calendarDays: number;
      predictedFor: (s: PredictionSnapshotRecord) => number;
    }> = [
      { label: '1M', calendarDays: 30, predictedFor: (s) => s.shortPredictedReturnPct * 0.55 },
      { label: '3M', calendarDays: 91, predictedFor: (s) => s.shortPredictedReturnPct * 1.15 },
      { label: '6M', calendarDays: 182, predictedFor: (s) => s.mediumPredictedReturnPct * 0.72 },
      { label: '1Y', calendarDays: 365, predictedFor: (s) => s.mediumPredictedReturnPct * 1.15 },
      { label: '3Y', calendarDays: 1095, predictedFor: (s) => s.longPredictedReturnPct },
    ];

    for (const snap of snapshots) {
      const assetData = this.dataset.assets.get(snap.ticker);
      const bars = assetData?.bars ?? this.repo.getPriceHistory(snap.ticker).bars;
      const benchBars = this.dataset.benchmarks.get(snap.benchmarkTicker)?.bars ?? spyBars;
      if (bars.length < 5 || benchBars.length < 5) continue;

      const startBar = findBarOnOrBefore(bars, snap.recommendationDate) ?? findBarOnOrAfter(bars, snap.recommendationDate);
      const startBench = findBarOnOrBefore(benchBars, snap.recommendationDate) ?? findBarOnOrAfter(benchBars, snap.recommendationDate);
      if (!startBar || !startBench || startBar.adjClose <= 0 || startBench.adjClose <= 0) continue;

      const latestBar = bars[bars.length - 1];
      const latestBench = benchBars[benchBars.length - 1];

      // Always record CURRENT mark-to-market evaluation
      const elapsedTotal = daysBetween(startBar.date, latestBar.date);
      const currRet = ((latestBar.adjClose - startBar.adjClose) / startBar.adjClose) * 100;
      const currBenchRet = ((latestBench.adjClose - startBench.adjClose) / startBench.adjClose) * 100;
      const currAlpha = currRet - currBenchRet;
      const currPred =
        elapsedTotal <= 105
          ? snap.shortPredictedReturnPct
          : elapsedTotal <= 400
          ? snap.mediumPredictedReturnPct
          : snap.longPredictedReturnPct;

      this.repo.upsertEvaluation(snap.id, {
        windowLabel: 'CURRENT',
        evaluatedAt: nowIso,
        targetDate: latestBar.date,
        daysElapsed: elapsedTotal,
        actualPrice: Number(latestBar.close.toFixed(2)),
        actualTotalReturnPct: Number(currRet.toFixed(2)),
        benchmarkReturnPct: Number(currBenchRet.toFixed(2)),
        actualAlphaPct: Number(currAlpha.toFixed(2)),
        predictedReturnPct: Number(currPred.toFixed(2)),
        predictionErrorPct: Number((currRet - currPred).toFixed(2)),
        outperformedBenchmark: currAlpha > 0,
        directionCorrect: (currRet >= 0 && currPred >= 0) || (currRet < 0 && currPred < 0),
        isMatured: elapsedTotal >= 14,
      });

      // Evaluate fixed milestone windows (1M, 3M, 6M, 1Y, 3Y)
      for (const w of windows) {
        const targetIso = addCalendarDays(snap.recommendationDate, w.calendarDays);
        if (targetIso > latestBar.date) continue; // Window hasn't matured yet

        const endBar = findBarOnOrAfter(bars, targetIso) ?? latestBar;
        const endBench = findBarOnOrAfter(benchBars, targetIso) ?? latestBench;
        if (!endBar || !endBench) continue;

        const actualRet = ((endBar.adjClose - startBar.adjClose) / startBar.adjClose) * 100;
        const benchRet = ((endBench.adjClose - startBench.adjClose) / startBench.adjClose) * 100;
        const alpha = actualRet - benchRet;
        const pred = w.predictedFor(snap);

        this.repo.upsertEvaluation(snap.id, {
          windowLabel: w.label,
          evaluatedAt: nowIso,
          targetDate: endBar.date,
          daysElapsed: daysBetween(startBar.date, endBar.date),
          actualPrice: Number(endBar.close.toFixed(2)),
          actualTotalReturnPct: Number(actualRet.toFixed(2)),
          benchmarkReturnPct: Number(benchRet.toFixed(2)),
          actualAlphaPct: Number(alpha.toFixed(2)),
          predictedReturnPct: Number(pred.toFixed(2)),
          predictionErrorPct: Number((actualRet - pred).toFixed(2)),
          outperformedBenchmark: alpha > 0,
          directionCorrect: (actualRet >= 0 && pred >= 0) || (actualRet < 0 && pred < 0),
          isMatured: true,
        });
      }
    }
  }

  async getDashboard(): Promise<DashboardResponse> {
    await this.ensureInitialized();
    const settings = this.repo.getSettings();
    const top5 = selectTop5Opportunities(this.latestPredictions, settings);

    let liveCount = 0;
    let delayedCount = 0;
    let cachedCount = 0;
    let fallbackCount = 0;
    const sources = new Set<string>();

    for (const p of this.latestPredictions) {
      sources.add(p.priceProvenance.source);
      if (p.priceProvenance.freshness === 'LIVE') liveCount++;
      else if (p.priceProvenance.freshness === 'DELAYED') delayedCount++;
      else if (p.priceProvenance.freshness === 'CACHED') cachedCount++;
      else fallbackCount++;
    }

    const report = this.backtest!.report;

    return {
      top5,
      marketRegime: this.latestRegime!,
      modelSummary: {
        modelVersion: MODEL_VERSION,
        lastTrainedAt: report.lastTrainedAt,
        mediumHorizonHitRatePct: report.horizonMetrics.medium.hitRateBeatBenchmarkPct,
        mediumHorizonAlphaPct: report.horizonMetrics.medium.annualizedAlphaPct,
        universeAnalyzed: this.latestPredictions.length,
      },
      dataStatus: {
        lastRefreshAt: this.lastRefreshAt,
        liveCount,
        delayedCount,
        cachedCount,
        fallbackCount,
        sources: Array.from(sources),
      },
      settings,
    };
  }

  async getAllPredictions(filters?: { assetType?: string; query?: string }): Promise<AssetPrediction[]> {
    await this.ensureInitialized();
    let list = [...this.latestPredictions];
    if (filters?.assetType && filters.assetType !== 'ALL') {
      list = list.filter((a) => a.assetType === filters.assetType);
    }
    if (filters?.query && filters.query.trim()) {
      const q = filters.query.trim().toLowerCase();
      list = list.filter(
        (a) =>
          a.ticker.toLowerCase().includes(q) ||
          a.name.toLowerCase().includes(q) ||
          a.sector.toLowerCase().includes(q)
      );
    }
    return list;
  }

  async getAssetDetail(ticker: string): Promise<AssetDetailResponse | null> {
    await this.ensureInitialized();
    const upper = ticker.trim().toUpperCase();
    let assetData = this.dataset!.assets.get(upper);
    let prediction = this.latestPredictions.find((p) => p.ticker === upper);

    // On-demand analysis for any external ticker searched in Explore!
    if (!assetData || !prediction) {
      const lookedUp = await this.dataService.lookupExternalTicker(upper);
      if (!lookedUp) return null;
      assetData = lookedUp;
      const augmented = new Map<string, LoadedAssetData>(this.dataset!.assets);
      augmented.set(upper, lookedUp);
      const rescored = scoreUniverseAtDate(
        augmented,
        this.dataset!.benchmarks,
        this.backtest!.models,
        this.repo.getSettings(),
        this.latestRegime!.current
      );
      prediction = rescored.find((p) => p.ticker === upper);
      if (!prediction) return null;
    }

    // Build 1Y–2Y chart series with SMA50, SMA200, and normalized benchmark
    const bars = assetData.bars;
    const benchBars =
      this.dataset!.benchmarks.get(assetData.profile.benchmarkTicker)?.bars ??
      this.dataset!.benchmarks.get('SPY')?.bars ??
      [];
    const benchMap = new Map(benchBars.map((b) => [b.date, b.adjClose]));

    const chartWindow = Math.min(bars.length, 380);
    const startIdx = Math.max(0, bars.length - chartWindow);
    const baseAssetPrice = bars[startIdx].adjClose;
    const baseBenchPrice = benchMap.get(bars[startIdx].date) ?? benchBars[Math.max(0, benchBars.length - chartWindow)]?.adjClose ?? null;

    const priceHistory: AssetDetailResponse['priceHistory'] = [];
    for (let i = startIdx; i < bars.length; i++) {
      const b = bars[i];
      const sma50 =
        i >= 49
          ? Number(mean(bars.slice(i - 49, i + 1).map((x) => x.adjClose)).toFixed(2))
          : null;
      const sma200 =
        i >= 199
          ? Number(mean(bars.slice(i - 199, i + 1).map((x) => x.adjClose)).toFixed(2))
          : null;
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

    // Downsample slightly if > 260 points so charts stay crisp and fast on mobile
    const sampled =
      priceHistory.length > 260
        ? priceHistory.filter((_, idx) => idx % 2 === 0 || idx === priceHistory.length - 1)
        : priceHistory;

    return {
      prediction,
      priceHistory: sampled,
      description: assetData.profile.description,
      historicalSnapshots: this.repo.getAllSnapshots(upper),
    };
  }

  async getPredictionHistory(windowFilter?: string): Promise<{
    snapshots: PredictionSnapshotRecord[];
    analytics: HistoryAnalyticsSummary;
  }> {
    await this.ensureInitialized();
    const snapshots = this.repo.getAllSnapshots();
    const targetWindow = windowFilter && windowFilter !== 'ALL' ? windowFilter : null;

    const evaluatedPairs: Array<{ snap: PredictionSnapshotRecord; ev: PredictionEvaluation }> = [];
    for (const snap of snapshots) {
      if (targetWindow) {
        const ev = snap.evaluations[targetWindow];
        if (ev && ev.isMatured) evaluatedPairs.push({ snap, ev });
      } else {
        // Prefer longest matured fixed window, fallback to CURRENT
        const preferred =
          snap.evaluations['1Y'] ??
          snap.evaluations['6M'] ??
          snap.evaluations['3M'] ??
          snap.evaluations['1M'] ??
          snap.evaluations['CURRENT'];
        if (preferred && preferred.isMatured) {
          evaluatedPairs.push({ snap, ev: preferred });
        }
      }
    }

    const totalEval = evaluatedPairs.length;
    const overallDirectionAccuracyPct =
      totalEval > 0
        ? Number(((evaluatedPairs.filter((x) => x.ev.directionCorrect).length / totalEval) * 100).toFixed(1))
        : 0;
    const overallBeatBenchmarkPct =
      totalEval > 0
        ? Number(((evaluatedPairs.filter((x) => x.ev.outperformedBenchmark).length / totalEval) * 100).toFixed(1))
        : 0;
    const avgPredictedReturnPct =
      totalEval > 0 ? Number(mean(evaluatedPairs.map((x) => x.ev.predictedReturnPct)).toFixed(2)) : 0;
    const avgActualReturnPct =
      totalEval > 0 ? Number(mean(evaluatedPairs.map((x) => x.ev.actualTotalReturnPct)).toFixed(2)) : 0;
    const avgAlphaPct =
      totalEval > 0 ? Number(mean(evaluatedPairs.map((x) => x.ev.actualAlphaPct)).toFixed(2)) : 0;
    const meanAbsoluteErrorPct =
      totalEval > 0
        ? Number(mean(evaluatedPairs.map((x) => Math.abs(x.ev.predictionErrorPct))).toFixed(2))
        : 0;

    // By Horizon window
    const byHorizon = (['1M', '3M', '6M', '1Y', '3Y'] as const)
      .map((w) => {
        const matches = snapshots
          .map((s) => s.evaluations[w])
          .filter((e): e is PredictionEvaluation => Boolean(e && e.isMatured));
        if (matches.length === 0) return null;
        return {
          window: w,
          count: matches.length,
          beatBenchmarkPct: Number(
            ((matches.filter((m) => m.outperformedBenchmark).length / matches.length) * 100).toFixed(1)
          ),
          directionAccuracyPct: Number(
            ((matches.filter((m) => m.directionCorrect).length / matches.length) * 100).toFixed(1)
          ),
          avgPredictedPct: Number(mean(matches.map((m) => m.predictedReturnPct)).toFixed(2)),
          avgActualPct: Number(mean(matches.map((m) => m.actualTotalReturnPct)).toFixed(2)),
          avgAlphaPct: Number(mean(matches.map((m) => m.actualAlphaPct)).toFixed(2)),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    // By Category
    const categories: AssetType[] = ['STOCK', 'ETF', 'INDEX_FUND', 'MUTUAL_FUND'];
    const byCategory = categories
      .map((cat) => {
        const matches = evaluatedPairs.filter((x) => x.snap.assetType === cat);
        if (matches.length === 0) return null;
        return {
          category: cat,
          count: matches.length,
          beatBenchmarkPct: Number(
            ((matches.filter((m) => m.ev.outperformedBenchmark).length / matches.length) * 100).toFixed(1)
          ),
          avgActualPct: Number(mean(matches.map((m) => m.ev.actualTotalReturnPct)).toFixed(2)),
          avgPredictedPct: Number(mean(matches.map((m) => m.ev.predictedReturnPct)).toFixed(2)),
          avgAlphaPct: Number(mean(matches.map((m) => m.ev.actualAlphaPct)).toFixed(2)),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    // By Market Regime
    const regimes: MarketRegime[] = [
      'BULL_TRENDING',
      'BEAR_DRAWDOWN',
      'HIGH_VOLATILITY',
      'SIDEWAYS_TRANSITION',
    ];
    const byRegime = regimes
      .map((reg) => {
        const matches = evaluatedPairs.filter((x) => x.snap.marketRegimeAtCreation === reg);
        if (matches.length === 0) return null;
        return {
          regime: reg,
          count: matches.length,
          beatBenchmarkPct: Number(
            ((matches.filter((m) => m.ev.outperformedBenchmark).length / matches.length) * 100).toFixed(1)
          ),
          avgActualPct: Number(mean(matches.map((m) => m.ev.actualTotalReturnPct)).toFixed(2)),
          avgAlphaPct: Number(mean(matches.map((m) => m.ev.actualAlphaPct)).toFixed(2)),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return {
      snapshots,
      analytics: {
        totalSnapshots: snapshots.length,
        maturedEvaluationsCount: totalEval,
        overallDirectionAccuracyPct,
        overallBeatBenchmarkPct,
        avgPredictedReturnPct,
        avgActualReturnPct,
        avgAlphaPct,
        meanAbsoluteErrorPct,
        byHorizon,
        byCategory,
        byRegime,
      },
    };
  }

  async getMarketOverview(): Promise<MarketOverviewResponse> {
    await this.ensureInitialized();
    const spyBars = this.dataset!.benchmarks.get('SPY')?.bars ?? [];
    const spy3M = computeReturnOverTradingDays(spyBars, 63);
    const currentYear = (spyBars[spyBars.length - 1]?.date ?? new Date().toISOString()).slice(0, 4);

    const indices: IndexPerformanceItem[] = [];
    for (const ticker of BENCHMARK_TICKERS) {
      const b = this.dataset!.benchmarks.get(ticker);
      if (!b || b.bars.length < 2) continue;
      const latest = b.bars[b.bars.length - 1];
      const ytdStart = b.bars.find((x) => x.date.startsWith(currentYear)) ?? b.bars[0];
      const sma200 =
        b.bars.length >= 200
          ? mean(b.bars.slice(-200).map((x) => x.adjClose))
          : mean(b.bars.map((x) => x.adjClose));

      indices.push({
        ticker,
        name: INDEX_LABELS[ticker] ?? ticker,
        price: Number(latest.close.toFixed(2)),
        change1DPct: computeReturnOverTradingDays(b.bars, 1),
        change1MPct: computeReturnOverTradingDays(b.bars, 21),
        change3MPct: computeReturnOverTradingDays(b.bars, 63),
        changeYTDPct:
          ytdStart.adjClose > 0
            ? Number((((latest.adjClose - ytdStart.adjClose) / ytdStart.adjClose) * 100).toFixed(2))
            : 0,
        change1YPct: computeReturnOverTradingDays(b.bars, 252),
        aboveSma200: latest.adjClose >= sma200,
        provenance: b.provenance,
      });
    }

    const sectors: SectorPerformanceItem[] = [];
    for (const sec of this.dataset!.sectors.values()) {
      const c1m = computeReturnOverTradingDays(sec.bars, 21);
      const c3m = computeReturnOverTradingDays(sec.bars, 63);
      const c1y = computeReturnOverTradingDays(sec.bars, 252);
      const rs = Number((c3m - spy3M).toFixed(2));
      const momScore = Math.max(0, Math.min(100, Math.round(50 + c1m * 1.4 + c3m * 0.9 + c1y * 0.35)));
      sectors.push({
        ticker: sec.ticker,
        sector: sec.sector,
        change1MPct: c1m,
        change3MPct: c3m,
        change1YPct: c1y,
        relativeStrengthVsSpy: rs,
        momentumScore: momScore,
      });
    }
    sectors.sort((a, b) => b.change3MPct - a.change3MPct);

    return {
      regime: this.latestRegime!,
      indices,
      sectors,
      macroIndicators: this.dataset!.macro,
      updatedAt: this.lastRefreshAt,
    };
  }

  async getModelPerformance(): Promise<ModelPerformanceReport> {
    await this.ensureInitialized();
    return this.backtest!.report;
  }

  async updateSettings(next: AppSettings): Promise<AppSettings> {
    const saved = this.repo.saveSettings(next);
    // Re-run analysis & backtest so new horizon targets, risk preferences, or custom tickers take immediate effect
    await this.refreshAndAnalyze({ forceRefresh: false });
    return saved;
  }

  async saveManualSnapshotForTicker(ticker: string): Promise<boolean> {
    const detail = await this.getAssetDetail(ticker);
    if (!detail) return false;
    const count = this.captureSnapshots([detail.prediction], 'LIVE_SNAPSHOT');
    this.evaluateAllSnapshots();
    return count > 0;
  }
}
