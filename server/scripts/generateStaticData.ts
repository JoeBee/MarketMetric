import fs from 'node:fs';
import path from 'node:path';
import { BENCHMARK_TICKERS } from '../config.js';
import { MarketDataService } from '../data/marketDataService.js';
import { getDb } from '../db/database.js';
import { MarketMetricRepository } from '../db/repository.js';
import { AnalysisService } from '../engine/analysisService.js';

async function main() {
  const outDir = path.resolve(process.cwd(), 'public', 'static-data');
  const detailsDir = path.join(outDir, 'details');
  fs.mkdirSync(detailsDir, { recursive: true });

  console.log('[StaticData] Initializing Market Metric analysis engine...');
  const db = getDb(':memory:');
  const repo = new MarketMetricRepository(db);
  const dataService = new MarketDataService(repo);
  const analysis = new AnalysisService(repo, dataService);

  await analysis.refreshAndAnalyze({ forceRefresh: true });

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

  db.close();
  console.log(
    `[StaticData] Generated static bundle in public/static-data/ (${assets.length} assets, ${detailCount} detail files, ${dashboard.dataStatus.liveCount + dashboard.dataStatus.delayedCount} live/delayed).`
  );
}

main().catch((err) => {
  console.error('[StaticData] Generation failed:', err);
  process.exit(1);
});
