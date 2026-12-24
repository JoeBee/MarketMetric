import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

let dbInstance: DatabaseSync | null = null;

export function getDatabasePath(): string {
  const envPath = process.env.MARKET_METRIC_DB_PATH;
  if (envPath) return envPath;
  return path.resolve(process.cwd(), 'data', 'marketmetric.db');
}

export function getDb(customPath?: string): DatabaseSync {
  if (dbInstance && !customPath) {
    return dbInstance;
  }

  const dbPath = customPath ?? getDatabasePath();
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(db);

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS price_cache (
      ticker TEXT NOT NULL,
      date TEXT NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      adj_close REAL NOT NULL,
      volume REAL NOT NULL,
      dividend REAL DEFAULT 0,
      split_ratio REAL DEFAULT 1,
      PRIMARY KEY (ticker, date)
    );

    CREATE INDEX IF NOT EXISTS idx_price_cache_ticker_date ON price_cache (ticker, date);

    CREATE TABLE IF NOT EXISTS data_provenance (
      entity_key TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      freshness TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      as_of_date TEXT NOT NULL,
      corporate_actions_adjusted INTEGER NOT NULL DEFAULT 1,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS fundamentals_cache (
      ticker TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS macro_cache (
      series_id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );

    -- Immutable historical prediction snapshots. Triggers prevent modifying or deleting core snapshot columns.
    CREATE TABLE IF NOT EXISTS prediction_snapshots (
      id TEXT PRIMARY KEY,
      snapshot_type TEXT NOT NULL,
      created_at TEXT NOT NULL,
      recommendation_date TEXT NOT NULL,
      ticker TEXT NOT NULL,
      name TEXT NOT NULL,
      asset_type TEXT NOT NULL,
      sector TEXT NOT NULL,
      benchmark_ticker TEXT NOT NULL,
      original_price REAL NOT NULL,
      original_score REAL NOT NULL,
      original_risk_rating TEXT NOT NULL,
      original_confidence REAL NOT NULL,
      original_outperformance_prob REAL NOT NULL,
      original_pe_ratio REAL,
      market_regime TEXT NOT NULL,
      model_version TEXT NOT NULL,
      short_predicted_return_pct REAL NOT NULL,
      medium_predicted_return_pct REAL NOT NULL,
      long_predicted_return_pct REAL NOT NULL,
      supporting_reasons_json TEXT NOT NULL,
      risk_factors_json TEXT NOT NULL,
      supporting_indicators_json TEXT NOT NULL,
      UNIQUE (recommendation_date, ticker, snapshot_type)
    );

    CREATE TRIGGER IF NOT EXISTS prevent_snapshot_update
    BEFORE UPDATE ON prediction_snapshots
    BEGIN
      SELECT RAISE(ABORT, 'Prediction snapshots are immutable and cannot be modified.');
    END;

    CREATE TRIGGER IF NOT EXISTS prevent_snapshot_delete
    BEFORE DELETE ON prediction_snapshots
    BEGIN
      SELECT RAISE(ABORT, 'Prediction snapshots are immutable and cannot be deleted.');
    END;

    CREATE TABLE IF NOT EXISTS prediction_evaluations (
      snapshot_id TEXT NOT NULL,
      window_label TEXT NOT NULL,
      evaluated_at TEXT NOT NULL,
      target_date TEXT NOT NULL,
      days_elapsed INTEGER NOT NULL,
      actual_price REAL NOT NULL,
      actual_total_return_pct REAL NOT NULL,
      benchmark_return_pct REAL NOT NULL,
      actual_alpha_pct REAL NOT NULL,
      predicted_return_pct REAL NOT NULL,
      prediction_error_pct REAL NOT NULL,
      outperformed_benchmark INTEGER NOT NULL,
      direction_correct INTEGER NOT NULL,
      is_matured INTEGER NOT NULL,
      PRIMARY KEY (snapshot_id, window_label),
      FOREIGN KEY (snapshot_id) REFERENCES prediction_snapshots(id)
    );

    CREATE TABLE IF NOT EXISTS model_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      model_version TEXT NOT NULL,
      created_at TEXT NOT NULL,
      report_json TEXT NOT NULL
    );
  `);

  // Safe migration for existing databases created before original_pe_ratio was added
  const snapshotCols = db
    .prepare('PRAGMA table_info(prediction_snapshots)')
    .all() as Array<{ name: string }>;
  if (!snapshotCols.some((c) => c.name === 'original_pe_ratio')) {
    db.exec('ALTER TABLE prediction_snapshots ADD COLUMN original_pe_ratio REAL;');
  }
}
