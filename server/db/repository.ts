import { DatabaseSync } from 'node:sqlite';
import {
  AppSettings,
  AssetType,
  DataFreshness,
  DataProvenance,
  FundamentalMetrics,
  MacroIndicatorItem,
  MarketRegime,
  ModelPerformanceReport,
  PredictionEvaluation,
  PredictionSnapshotRecord,
  PriceBar,
  RiskLevel,
} from '../../shared/types.js';
import { DEFAULT_SETTINGS } from '../config.js';
import { getDb } from './database.js';

export class MarketMetricRepository {
  private db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = db ?? getDb();
  }

  getSettings(): AppSettings {
    const stmt = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?');
    const row = stmt.get('settings') as { value_json: string } | undefined;
    if (!row) {
      this.saveSettings(DEFAULT_SETTINGS);
      return { ...DEFAULT_SETTINGS };
    }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        horizons: { ...DEFAULT_SETTINGS.horizons, ...(parsed.horizons ?? {}) },
        apiKeys: { ...DEFAULT_SETTINGS.apiKeys, ...(parsed.apiKeys ?? {}) },
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    const updated: AppSettings = {
      ...settings,
      updatedAt: new Date().toISOString(),
    };
    const stmt = this.db.prepare(`
      INSERT INTO app_settings (key, value_json, updated_at)
      VALUES ('settings', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `);
    stmt.run(JSON.stringify(updated), updated.updatedAt);
    return updated;
  }

  savePriceHistory(ticker: string, bars: PriceBar[], provenance: DataProvenance): void {
    if (bars.length === 0) return;
    const insertBar = this.db.prepare(`
      INSERT INTO price_cache (ticker, date, open, high, low, close, adj_close, volume, dividend, split_ratio)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(ticker, date) DO UPDATE SET
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        adj_close = excluded.adj_close,
        volume = excluded.volume,
        dividend = excluded.dividend,
        split_ratio = excluded.split_ratio
    `);

    const insertProv = this.db.prepare(`
      INSERT INTO data_provenance (entity_key, source, freshness, fetched_at, as_of_date, corporate_actions_adjusted, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(entity_key) DO UPDATE SET
        source = excluded.source,
        freshness = excluded.freshness,
        fetched_at = excluded.fetched_at,
        as_of_date = excluded.as_of_date,
        corporate_actions_adjusted = excluded.corporate_actions_adjusted,
        notes = excluded.notes
    `);

    this.db.exec('BEGIN');
    try {
      for (const b of bars) {
        insertBar.run(
          ticker,
          b.date,
          b.open,
          b.high,
          b.low,
          b.close,
          b.adjClose,
          b.volume,
          b.dividend ?? 0,
          b.splitRatio ?? 1
        );
      }
      insertProv.run(
        `price:${ticker}`,
        provenance.source,
        provenance.freshness,
        provenance.fetchedAt,
        provenance.asOfDate,
        provenance.corporateActionsAdjusted ? 1 : 0,
        provenance.notes ?? null
      );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getPriceHistory(ticker: string): { bars: PriceBar[]; provenance: DataProvenance | null } {
    const rows = this.db
      .prepare(
        `SELECT date, open, high, low, close, adj_close, volume, dividend, split_ratio
         FROM price_cache WHERE ticker = ? ORDER BY date ASC`
      )
      .all(ticker) as Array<{
      date: string;
      open: number;
      high: number;
      low: number;
      close: number;
      adj_close: number;
      volume: number;
      dividend: number;
      split_ratio: number;
    }>;

    const provRow = this.db
      .prepare('SELECT * FROM data_provenance WHERE entity_key = ?')
      .get(`price:${ticker}`) as
      | {
          source: string;
          freshness: DataFreshness;
          fetched_at: string;
          as_of_date: string;
          corporate_actions_adjusted: number;
          notes: string | null;
        }
      | undefined;

    const bars: PriceBar[] = rows.map((r) => ({
      date: r.date,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      adjClose: r.adj_close,
      volume: r.volume,
      dividend: r.dividend,
      splitRatio: r.split_ratio,
    }));

    const provenance: DataProvenance | null = provRow
      ? {
          source: provRow.source,
          freshness: provRow.freshness,
          fetchedAt: provRow.fetched_at,
          asOfDate: provRow.as_of_date,
          corporateActionsAdjusted: Boolean(provRow.corporate_actions_adjusted),
          notes: provRow.notes ?? undefined,
        }
      : null;

    return { bars, provenance };
  }

  saveFundamentals(ticker: string, metrics: FundamentalMetrics): void {
    const stmt = this.db.prepare(`
      INSERT INTO fundamentals_cache (ticker, data_json, fetched_at)
      VALUES (?, ?, ?)
      ON CONFLICT(ticker) DO UPDATE SET data_json = excluded.data_json, fetched_at = excluded.fetched_at
    `);
    stmt.run(ticker, JSON.stringify(metrics), metrics.provenance.fetchedAt);
  }

  getFundamentals(ticker: string): FundamentalMetrics | null {
    const row = this.db
      .prepare('SELECT data_json FROM fundamentals_cache WHERE ticker = ?')
      .get(ticker) as { data_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.data_json) as FundamentalMetrics;
    } catch {
      return null;
    }
  }

  saveMacroIndicator(item: MacroIndicatorItem): void {
    const stmt = this.db.prepare(`
      INSERT INTO macro_cache (series_id, data_json, fetched_at)
      VALUES (?, ?, ?)
      ON CONFLICT(series_id) DO UPDATE SET data_json = excluded.data_json, fetched_at = excluded.fetched_at
    `);
    stmt.run(item.id, JSON.stringify(item), item.provenance.fetchedAt);
  }

  getMacroIndicators(): MacroIndicatorItem[] {
    const rows = this.db.prepare('SELECT data_json FROM macro_cache').all() as Array<{
      data_json: string;
    }>;
    return rows
      .map((r) => {
        try {
          return JSON.parse(r.data_json) as MacroIndicatorItem;
        } catch {
          return null;
        }
      })
      .filter((x): x is MacroIndicatorItem => x !== null);
  }

  insertImmutableSnapshot(snapshot: Omit<PredictionSnapshotRecord, 'evaluations'>): boolean {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO prediction_snapshots (
        id, snapshot_type, created_at, recommendation_date, ticker, name, asset_type, sector,
        benchmark_ticker, original_price, original_score, original_risk_rating,
        original_confidence, original_outperformance_prob, original_pe_ratio, market_regime, model_version,
        short_predicted_return_pct, medium_predicted_return_pct, long_predicted_return_pct,
        supporting_reasons_json, risk_factors_json, supporting_indicators_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const result = stmt.run(
      snapshot.id,
      snapshot.snapshotType,
      snapshot.createdAt,
      snapshot.recommendationDate,
      snapshot.ticker,
      snapshot.name,
      snapshot.assetType,
      snapshot.sector,
      snapshot.benchmarkTicker,
      snapshot.originalPrice,
      snapshot.originalScore,
      snapshot.originalRiskRating,
      snapshot.originalConfidence,
      snapshot.originalOutperformanceProb,
      snapshot.originalPeRatio ?? null,
      snapshot.marketRegimeAtCreation,
      snapshot.modelVersion,
      snapshot.shortPredictedReturnPct,
      snapshot.mediumPredictedReturnPct,
      snapshot.longPredictedReturnPct,
      JSON.stringify(snapshot.supportingReasons),
      JSON.stringify(snapshot.riskFactors),
      JSON.stringify(snapshot.supportingIndicators)
    );

    return Number(result.changes) > 0;
  }

  upsertEvaluation(snapshotId: string, evalData: PredictionEvaluation): void {
    const stmt = this.db.prepare(`
      INSERT INTO prediction_evaluations (
        snapshot_id, window_label, evaluated_at, target_date, days_elapsed,
        actual_price, actual_total_return_pct, benchmark_return_pct, actual_alpha_pct,
        predicted_return_pct, prediction_error_pct, outperformed_benchmark,
        direction_correct, is_matured
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(snapshot_id, window_label) DO UPDATE SET
        evaluated_at = excluded.evaluated_at,
        target_date = excluded.target_date,
        days_elapsed = excluded.days_elapsed,
        actual_price = excluded.actual_price,
        actual_total_return_pct = excluded.actual_total_return_pct,
        benchmark_return_pct = excluded.benchmark_return_pct,
        actual_alpha_pct = excluded.actual_alpha_pct,
        predicted_return_pct = excluded.predicted_return_pct,
        prediction_error_pct = excluded.prediction_error_pct,
        outperformed_benchmark = excluded.outperformed_benchmark,
        direction_correct = excluded.direction_correct,
        is_matured = excluded.is_matured
    `);

    stmt.run(
      snapshotId,
      evalData.windowLabel,
      evalData.evaluatedAt,
      evalData.targetDate,
      evalData.daysElapsed,
      evalData.actualPrice,
      evalData.actualTotalReturnPct,
      evalData.benchmarkReturnPct,
      evalData.actualAlphaPct,
      evalData.predictedReturnPct,
      evalData.predictionErrorPct,
      evalData.outperformedBenchmark ? 1 : 0,
      evalData.directionCorrect ? 1 : 0,
      evalData.isMatured ? 1 : 0
    );
  }

  getAllSnapshots(tickerFilter?: string): PredictionSnapshotRecord[] {
    const query = tickerFilter
      ? 'SELECT * FROM prediction_snapshots WHERE ticker = ? ORDER BY recommendation_date DESC, original_score DESC'
      : 'SELECT * FROM prediction_snapshots ORDER BY recommendation_date DESC, original_score DESC';

    const rows = (
      tickerFilter ? this.db.prepare(query).all(tickerFilter) : this.db.prepare(query).all()
    ) as Array<{
      id: string;
      snapshot_type: 'LIVE_SNAPSHOT' | 'BACKFILLED_WALK_FORWARD';
      created_at: string;
      recommendation_date: string;
      ticker: string;
      name: string;
      asset_type: AssetType;
      sector: string;
      benchmark_ticker: string;
      original_price: number;
      original_score: number;
      original_risk_rating: RiskLevel;
      original_confidence: number;
      original_outperformance_prob: number;
      original_pe_ratio?: number | null;
      market_regime: MarketRegime;
      model_version: string;
      short_predicted_return_pct: number;
      medium_predicted_return_pct: number;
      long_predicted_return_pct: number;
      supporting_reasons_json: string;
      risk_factors_json: string;
      supporting_indicators_json: string;
    }>;

    const evalRows = this.db.prepare('SELECT * FROM prediction_evaluations').all() as Array<{
      snapshot_id: string;
      window_label: PredictionEvaluation['windowLabel'];
      evaluated_at: string;
      target_date: string;
      days_elapsed: number;
      actual_price: number;
      actual_total_return_pct: number;
      benchmark_return_pct: number;
      actual_alpha_pct: number;
      predicted_return_pct: number;
      prediction_error_pct: number;
      outperformed_benchmark: number;
      direction_correct: number;
      is_matured: number;
    }>;

    const evalMap = new Map<string, Record<string, PredictionEvaluation>>();
    for (const ev of evalRows) {
      const bucket = evalMap.get(ev.snapshot_id) ?? {};
      bucket[ev.window_label] = {
        windowLabel: ev.window_label,
        evaluatedAt: ev.evaluated_at,
        targetDate: ev.target_date,
        daysElapsed: ev.days_elapsed,
        actualPrice: ev.actual_price,
        actualTotalReturnPct: ev.actual_total_return_pct,
        benchmarkReturnPct: ev.benchmark_return_pct,
        actualAlphaPct: ev.actual_alpha_pct,
        predictedReturnPct: ev.predicted_return_pct,
        predictionErrorPct: ev.prediction_error_pct,
        outperformedBenchmark: Boolean(ev.outperformed_benchmark),
        directionCorrect: Boolean(ev.direction_correct),
        isMatured: Boolean(ev.is_matured),
      };
      evalMap.set(ev.snapshot_id, bucket);
    }

    return rows.map((r) => ({
      id: r.id,
      snapshotType: r.snapshot_type,
      createdAt: r.created_at,
      recommendationDate: r.recommendation_date,
      ticker: r.ticker,
      name: r.name,
      assetType: r.asset_type,
      sector: r.sector,
      benchmarkTicker: r.benchmark_ticker,
      originalPrice: r.original_price,
      originalScore: r.original_score,
      originalRiskRating: r.original_risk_rating,
      originalConfidence: r.original_confidence,
      originalOutperformanceProb: r.original_outperformance_prob,
      originalPeRatio: r.original_pe_ratio ?? null,
      marketRegimeAtCreation: r.market_regime,
      modelVersion: r.model_version,
      shortPredictedReturnPct: r.short_predicted_return_pct,
      mediumPredictedReturnPct: r.medium_predicted_return_pct,
      longPredictedReturnPct: r.long_predicted_return_pct,
      supportingReasons: JSON.parse(r.supporting_reasons_json),
      riskFactors: JSON.parse(r.risk_factors_json),
      supportingIndicators: JSON.parse(r.supporting_indicators_json),
      evaluations: evalMap.get(r.id) ?? {},
    }));
  }

  getSnapshotCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM prediction_snapshots').get() as {
      cnt: number;
    };
    return row.cnt;
  }

  saveModelReport(report: ModelPerformanceReport): void {
    const stmt = this.db.prepare(`
      INSERT INTO model_reports (model_version, created_at, report_json)
      VALUES (?, ?, ?)
    `);
    stmt.run(report.modelVersion, report.lastTrainedAt, JSON.stringify(report));
  }

  getLatestModelReport(): ModelPerformanceReport | null {
    const row = this.db
      .prepare('SELECT report_json FROM model_reports ORDER BY id DESC LIMIT 1')
      .get() as { report_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.report_json) as ModelPerformanceReport;
    } catch {
      return null;
    }
  }

  /**
   * Prunes mutable cache/report tables and applies tiered retention to prediction_evaluations:
   * - Short-term ('1M', '3M') evaluations: dropped once snapshot is > 1 year old
   * - Medium-term ('6M', '1Y') evaluations: dropped once snapshot is > 3 years old
   * - Extra-long (> 3 years): only '3Y' (long-term) and 'CURRENT' evaluations are retained
   * - price_cache: bars older than 5 years deleted
   * - model_reports: only the latest 5 kept
   * Never deletes immutable prediction_snapshots (protected by DB trigger).
   */
  pruneOldData(
    options: {
      priceRetentionYears?: number;
      keepModelReports?: number;
      shortEvalRetentionDays?: number;
      mediumEvalRetentionDays?: number;
    } = {}
  ): {
    deletedPriceBars: number;
    deletedModelReports: number;
    deletedShortEvals: number;
    deletedMediumEvals: number;
  } {
    const retentionYears = Math.max(1, options.priceRetentionYears ?? 5);
    const keepReports = Math.max(1, options.keepModelReports ?? 5);
    const shortDays = Math.max(90, options.shortEvalRetentionDays ?? 365);
    const mediumDays = Math.max(365, options.mediumEvalRetentionDays ?? 1095);

    const priceCutoff = new Date(Date.now() - retentionYears * 365.25 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const shortCutoff = new Date(Date.now() - shortDays * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const mediumCutoff = new Date(Date.now() - mediumDays * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    const priceRes = this.db
      .prepare('DELETE FROM price_cache WHERE date < ?')
      .run(priceCutoff);

    const reportRes = this.db
      .prepare(
        `DELETE FROM model_reports
         WHERE id NOT IN (SELECT id FROM model_reports ORDER BY id DESC LIMIT ?)`
      )
      .run(keepReports);

    const shortEvalRes = this.db
      .prepare(
        `DELETE FROM prediction_evaluations
         WHERE window_label IN ('1M', '3M')
           AND snapshot_id IN (
             SELECT id FROM prediction_snapshots WHERE recommendation_date < ?
           )`
      )
      .run(shortCutoff);

    const mediumEvalRes = this.db
      .prepare(
        `DELETE FROM prediction_evaluations
         WHERE window_label IN ('6M', '1Y')
           AND snapshot_id IN (
             SELECT id FROM prediction_snapshots WHERE recommendation_date < ?
           )`
      )
      .run(mediumCutoff);

    return {
      deletedPriceBars: Number(priceRes.changes ?? 0),
      deletedModelReports: Number(reportRes.changes ?? 0),
      deletedShortEvals: Number(shortEvalRes.changes ?? 0),
      deletedMediumEvals: Number(mediumEvalRes.changes ?? 0),
    };
  }
}
