import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS } from '../server/config.js';
import { generateFallbackFundamentals, generateFallbackPrices } from '../server/data/fallbackDataset.js';
import { MarketDataService } from '../server/data/marketDataService.js';
import { getDb } from '../server/db/database.js';
import { MarketMetricRepository } from '../server/db/repository.js';
import { AnalysisService } from '../server/engine/analysisService.js';
import { extractRawFeaturesAtIndex } from '../server/engine/indicators.js';
import {
  fitLogisticCalibration,
  fitRidgeRegression,
  sigmoid,
  spearmanCorrelation,
} from '../server/engine/statistics.js';

process.env.MARKET_METRIC_OFFLINE = '1';

test('Statistical & ML primitives compute accurate rank IC, Ridge weights, and Logistic probabilities', () => {
  const x = [1, 2, 3, 4, 5, 6];
  const y = [2, 4, 5, 8, 10, 14];
  assert.equal(Number(spearmanCorrelation(x, y).toFixed(4)), 1);

  const X = [
    [-2, 0.5],
    [-1, -0.5],
    [0, 0.2],
    [1, -0.1],
    [2, 0.3],
    [3, -0.2],
  ];
  const target = X.map(([a, b]) => 0.05 + 0.1 * a - 0.02 * b);
  const ridge = fitRidgeRegression(X, target, 0.5);
  assert.ok(ridge.weights[0] > 0.05, 'Positive signal factor should learn positive weight');

  const scores = [-2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, -1.8, 1.8, -0.8, 0.9];
  const labels = [0, 0, 0, 0, 1, 1, 1, 1, 0, 1, 0, 1];
  const logit = fitLogisticCalibration(scores, labels);
  const pLow = sigmoid(logit.intercept + logit.slope * -1.5);
  const pHigh = sigmoid(logit.intercept + logit.slope * 1.5);
  assert.ok(pHigh > pLow + 0.25, 'Higher predictive score must yield higher calibrated outperformance probability');
});

test('Zero look-ahead bias: mutating future prices after date t does not affect features at date t', () => {
  const spy = generateFallbackPrices('SPY').bars;
  const msftOriginal = generateFallbackPrices('MSFT').bars;
  const msftMutated = msftOriginal.map((b) => ({ ...b }));
  const fundamentals = generateFallbackFundamentals('MSFT');

  const t = 400;
  // Wildly mutate all bars strictly AFTER index t
  for (let i = t + 1; i < msftMutated.length; i++) {
    msftMutated[i].close *= 4.5;
    msftMutated[i].adjClose *= 4.5;
  }

  const f1 = extractRawFeaturesAtIndex(msftOriginal, spy, fundamentals, t, false);
  const f2 = extractRawFeaturesAtIndex(msftMutated, spy, fundamentals, t, false);

  assert.deepEqual(f1.values, f2.values, 'Features at index t must be 100% invariant to future price bars');
  assert.equal(f1.annualizedVolPct, f2.annualizedVolPct);
  assert.equal(f1.maxDrawdown1YPct, f2.maxDrawdown1YPct);
});

test('SQLite prediction_snapshots enforces strict immutability via database triggers', () => {
  const db = getDb(':memory:');
  const repo = new MarketMetricRepository(db);

  const inserted = repo.insertImmutableSnapshot({
    id: 'snap-immutable-test',
    snapshotType: 'LIVE_SNAPSHOT',
    createdAt: new Date().toISOString(),
    recommendationDate: '2026-01-15',
    ticker: 'MSFT',
    name: 'Microsoft Corporation',
    assetType: 'STOCK',
    sector: 'Technology',
    benchmarkTicker: 'SPY',
    originalPrice: 410.5,
    originalScore: 78.4,
    originalRiskRating: 'MODERATE',
    originalConfidence: 76,
    originalOutperformanceProb: 67.2,
    marketRegimeAtCreation: 'BULL_TRENDING',
    modelVersion: 'MM-Quant-v2.4-WalkForward',
    shortPredictedReturnPct: 4.2,
    mediumPredictedReturnPct: 12.8,
    longPredictedReturnPct: 38.5,
    supportingReasons: ['Strong ROIC'],
    riskFactors: ['Valuation multiple'],
    supportingIndicators: [{ id: 'roic_quality', name: 'ROIC', formattedValue: '29.4%', zScore: 1.4 }],
  });
  assert.equal(inserted, true);

  assert.throws(
    () => {
      db.prepare('UPDATE prediction_snapshots SET original_score = 99 WHERE id = ?').run('snap-immutable-test');
    },
    /immutable/i,
    'Updating an immutable snapshot must be rejected by SQLite trigger'
  );

  assert.throws(
    () => {
      db.prepare('DELETE FROM prediction_snapshots WHERE id = ?').run('snap-immutable-test');
    },
    /immutable/i,
    'Deleting an immutable snapshot must be rejected by SQLite trigger'
  );

  db.close();
});

test('End-to-end walk-forward engine produces Top 5 overall, backtest report, and evaluated history', async () => {
  const db = getDb(':memory:');
  const repo = new MarketMetricRepository(db);
  const dataService = new MarketDataService(repo);
  const analysis = new AnalysisService(repo, dataService);

  await analysis.ensureInitialized();

  const dashboard = await analysis.getDashboard();
  assert.equal(dashboard.top5.length, 5, 'Dashboard must return exactly 5 top opportunities');
  for (let i = 1; i < dashboard.top5.length; i++) {
    assert.ok(
      dashboard.top5[i - 1].overallScore >= dashboard.top5[i].overallScore,
      'Top 5 must be ordered by overallScore descending'
    );
  }
  const allRanks = dashboard.top5.map((p) => p.rank);
  assert.deepEqual(allRanks, [1, 2, 3, 4, 5], 'Top 5 must be the top 5 overall when all asset types are enabled');

  for (const pick of dashboard.top5) {
    assert.ok(pick.supportingReasons.length >= 2, 'Each pick must include supporting reasons');
    assert.ok(pick.riskFactors.length >= 2, 'Each pick must include risk factors');
    assert.ok(pick.confidenceScore >= 20 && pick.confidenceScore <= 95);
    assert.ok(pick.outperformanceProbability >= 10 && pick.outperformanceProbability <= 90);
    assert.ok(pick.riskScore >= 1 && pick.riskScore <= 100);
  }

  const report = await analysis.getModelPerformance();
  assert.ok(report.equityCurve.length >= 12, 'Backtest should produce multi-year monthly equity curve');
  assert.ok(report.indicatorEvidence.length >= 12, 'Indicator evidence must evaluate all core indicators');
  assert.ok(
    report.survivorshipBiasAudit.survivorshipAdjustedAnnualizedReturnPct <=
      report.survivorshipBiasAudit.headlineAnnualizedReturnPct,
    'Survivorship-adjusted return should reflect drag compared to headline active universe'
  );

  const history = await analysis.getPredictionHistory();
  assert.ok(history.snapshots.length >= 5, 'Should capture at least today’s Top 5 live snapshots');
  assert.ok(
    history.snapshots.every((s) => s.snapshotType === 'LIVE_SNAPSHOT'),
    'Fresh engine initialization should record live snapshots without synthetic walk-forward backfill'
  );
  assert.ok(
    history.snapshots.every((s) => Boolean(s.evaluations.CURRENT)),
    'Each snapshot should have a CURRENT evaluation'
  );

  // Test configurable horizons in settings
  const updatedSettings = await analysis.updateSettings({
    ...DEFAULT_SETTINGS,
    horizons: {
      shortMinMonths: 1,
      shortMaxMonths: 2,
      mediumMinMonths: 6,
      mediumMaxMonths: 9,
      longMinYears: 3,
      longMaxYears: 5,
    },
    riskTolerance: 'CONSERVATIVE',
  });
  assert.equal(updatedSettings.horizons.shortMaxMonths, 2);
  const newDash = await analysis.getDashboard();
  assert.equal(newDash.top5[0].predictions.short.label, '1–2 Months');

  db.close();
});
