import fs from 'node:fs';
import path from 'node:path';
import type { PredictionSnapshotRecord } from '../../shared/types.js';
import { BENCHMARK_TICKERS } from '../config.js';
import { MarketDataService } from '../data/marketDataService.js';
import { getDb } from '../db/database.js';
import { MarketMetricRepository } from '../db/repository.js';
import { AnalysisService } from '../engine/analysisService.js';

const LEDGER_PATH = path.resolve(process.cwd(), 'data', 'prediction-ledger.json');

type LedgerSnapshot = Omit<PredictionSnapshotRecord, 'evaluations'>;

function loadLedger(): LedgerSnapshot[] {
  if (!fs.existsSync(LEDGER_PATH)) return [];
  try {
    const raw = fs.readFileSync(LEDGER_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LedgerSnapshot[]) : [];
  } catch (err) {
    console.warn('[StaticData] Could not parse prediction ledger, starting fresh:', err);
    return [];
  }
}

function saveLedger(snapshots: PredictionSnapshotRecord[]): void {
  const dir = path.dirname(LEDGER_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const normalized: LedgerSnapshot[] = snapshots
    .map(({ evaluations: _evaluations, ...immutableFields }) => immutableFields)
    .sort((a, b) => {
      const dateCmp = a.recommendationDate.localeCompare(b.recommendationDate);
      if (dateCmp !== 0) return dateCmp;
      return a.ticker.localeCompare(b.ticker);
    });

  fs.writeFileSync(LEDGER_PATH, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
}

async function main() {
  const outDir = path.resolve(process.cwd(), 'public', 'static-data');
  const detailsDir = path.join(outDir, 'details');
  fs.mkdirSync(detailsDir, { recursive: true });

  console.log('[StaticData] Initializing Market Metric analysis engine...');
  const db = getDb(':memory:');
  const repo = new MarketMetricRepository(db);
  const dataService = new MarketDataService(repo);
  const analysis = new AnalysisService(repo, dataService);

  // Restore all previously committed immutable snapshots so rebuilds never wipe history
  const existingLedger = loadLedger();
  let restored = 0;
  for (const snap of existingLedger) {
    if (repo.insertImmutableSnapshot(snap)) restored++;
  }
  if (existingLedger.length > 0) {
    console.log(`[StaticData] Loaded ${restored} immutable snapshots from data/prediction-ledger.json.`);
  }

  await analysis.refreshAndAnalyze({ forceRefresh: true });

  // Persist any newly appended daily snapshots back to the version-controlled ledger
  const updatedSnapshots = repo.getAllSnapshots();
  saveLedger(updatedSnapshots);
  console.log(`[StaticData] Saved ${updatedSnapshots.length} immutable snapshots to data/prediction-ledger.json.`);

  const writeJson = (relPath: string, data: unknown) => {
    const full = path.join(outDir, relPath);
    fs.writeFileSync(full, JSON.stringify(data), 'utf8');
  };

  const dashboard = await analysis.getDashboard();
  const assets = await analysis.getAllPredictions();
  const marketOverview = await analysis.getMarketOverview();
  const modelPerformance = await analysis.getModelPerformance();
  const settings = repo.getSettings();

  writeJson('dashboard.json', dashboard);
  writeJson('assets.json', { items: assets, total: assets.length });
  writeJson('market-overview.json', marketOverview);
  writeJson('model-performance.json', modelPerformance);
  writeJson('settings.json', settings);

  // History across all milestone filters
  const allHistory = await analysis.getPredictionHistory();
  writeJson('history.json', allHistory);
  for (const w of ['1M', '3M', '6M', '1Y', '3Y']) {
    const filtered = await analysis.getPredictionHistory(w);
    writeJson(`history-${w}.json`, filtered);
  }

  // Asset details for every tracked asset + major benchmark
  const detailTickers = new Set<string>([
    ...assets.map((a) => a.ticker),
    ...BENCHMARK_TICKERS,
  ]);

  let detailCount = 0;
  for (const ticker of detailTickers) {
    const detail = await analysis.getAssetDetail(ticker);
    if (detail) {
      writeJson(path.join('details', `${ticker.toUpperCase()}.json`), detail);
      detailCount++;
    }
  }

  // Copy committed qualitative AI/news scores into static bundle (or create a neutral baseline)
  const qualSrc = path.resolve(process.cwd(), 'data', 'qualitative-scores.json');
  const qualDest = path.join(outDir, 'qualitative-scores.json');
  if (fs.existsSync(qualSrc)) {
    fs.copyFileSync(qualSrc, qualDest);
    console.log('[StaticData] Bundled data/qualitative-scores.json into public/static-data/.');
  } else {
    const emptyQual = {
      generatedAt: new Date().toISOString(),
      model: 'none',
      mode: 'NEUTRAL_BASELINE',
      halfLifeDays: 7,
      scores: {},
    };
    fs.writeFileSync(qualDest, JSON.stringify(emptyQual), 'utf8');
    console.log('[StaticData] Wrote neutral baseline public/static-data/qualitative-scores.json.');
  }

  db.close();
  console.log(
    `[StaticData] Generated static bundle in public/static-data/ (${assets.length} assets, ${detailCount} detail files, ${dashboard.dataStatus.liveCount + dashboard.dataStatus.delayedCount} live/delayed).`
  );
}

main().catch((err) => {
  console.error('[StaticData] Generation failed:', err);
  process.exit(1);
});
