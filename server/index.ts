import './env.js';
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { MarketDataService } from './data/marketDataService.js';
import { closeDb, getDb } from './db/database.js';
import { MarketMetricRepository } from './db/repository.js';
import { AnalysisService } from './engine/analysisService.js';
import { createApiRouter } from './routes/api.js';
import {
  loadQualitativeScores,
  refreshQualitativeScores,
} from './scripts/generateQualitativeScores.js';

export function createServerApp() {
  const db = getDb();
  const repo = new MarketMetricRepository(db);
  const dataService = new MarketDataService(repo);
  const analysis = new AnalysisService(repo, dataService);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', createApiRouter(repo, dataService, analysis));

  // Serve production PWA frontend from dist/ when built
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return { app, repo, dataService, analysis };
}

const isMainModule =
  process.argv[1] &&
  (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isMainModule) {
  const PORT = Number(process.env.PORT ?? 3001);
  const { app, repo, analysis } = createServerApp();

  let refreshTimer: NodeJS.Timeout | null = null;
  let qualRefreshInFlight = false;

  const QUALITATIVE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // Run AI news scoring at most once per day automatically

  const maybeRefreshQualitative = (force = false) => {
    if (qualRefreshInFlight) return;
    const settings = repo.getSettings();
    const current = loadQualitativeScores();
    const ageMs = current ? Date.now() - Date.parse(current.generatedAt) : Infinity;
    if (!force && Number.isFinite(ageMs) && ageMs < QUALITATIVE_MAX_AGE_MS) return;

    qualRefreshInFlight = true;
    refreshQualitativeScores({
      finnhubKey: settings.apiKeys.finnhubApiKey || undefined,
    })
      .then((res) => {
        console.log(
          `[MarketMetric] Dynamic qualitative news refresh complete (mode=${res.mode}, model=${res.model}).`
        );
      })
      .catch((err) => {
        console.error('[MarketMetric] Qualitative refresh error:', err);
      })
      .finally(() => {
        qualRefreshInFlight = false;
      });
  };

  const scheduleAutoRefresh = () => {
    if (refreshTimer) clearInterval(refreshTimer);
    const intervalMin = Math.max(5, repo.getSettings().autoRefreshMinutes || 30);
    refreshTimer = setInterval(() => {
      analysis.refreshAndAnalyze({ forceRefresh: true })
        .then(() => {
          const pruned = repo.pruneOldData();
          if (
            pruned.deletedPriceBars > 0 ||
            pruned.deletedModelReports > 0 ||
            pruned.deletedShortEvals > 0 ||
            pruned.deletedMediumEvals > 0
          ) {
            console.log(
              `[MarketMetric] Pruned ${pruned.deletedPriceBars} old price bars, ${pruned.deletedModelReports} old model reports, ${pruned.deletedShortEvals} short-term evals, ${pruned.deletedMediumEvals} medium-term evals.`
            );
          }
        })
        .catch((err) => {
          console.error('[MarketMetric] Scheduled refresh error:', err);
        });
      maybeRefreshQualitative(false);
    }, intervalMin * 60 * 1000);
  };

  const server = app.listen(PORT, () => {
    console.log(`[MarketMetric] Server running at http://localhost:${PORT}`);
    // Warm up market data & walk-forward backtest immediately on boot
    analysis
      .ensureInitialized()
      .then(() => {
        console.log('[MarketMetric] Initial walk-forward backtest & scoring complete.');
        const pruned = repo.pruneOldData();
        if (
          pruned.deletedPriceBars > 0 ||
          pruned.deletedModelReports > 0 ||
          pruned.deletedShortEvals > 0 ||
          pruned.deletedMediumEvals > 0
        ) {
          console.log(
            `[MarketMetric] Pruned ${pruned.deletedPriceBars} old price bars, ${pruned.deletedModelReports} old model reports, ${pruned.deletedShortEvals} short-term evals, ${pruned.deletedMediumEvals} medium-term evals.`
          );
        }
        maybeRefreshQualitative(false);
        scheduleAutoRefresh();
      })
      .catch((err) => {
        console.error('[MarketMetric] Startup initialization warning:', err);
      });
  });

  const shutdown = () => {
    if (refreshTimer) clearInterval(refreshTimer);
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
