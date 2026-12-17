import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { MarketDataService } from './data/marketDataService.js';
import { closeDb, getDb } from './db/database.js';
import { MarketMetricRepository } from './db/repository.js';
import { AnalysisService } from './engine/analysisService.js';
import { createApiRouter } from './routes/api.js';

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
  const scheduleAutoRefresh = () => {
    if (refreshTimer) clearInterval(refreshTimer);
    const intervalMin = Math.max(5, repo.getSettings().autoRefreshMinutes || 30);
    refreshTimer = setInterval(() => {
      analysis.refreshAndAnalyze({ forceRefresh: true }).catch((err) => {
        console.error('[MarketMetric] Scheduled refresh error:', err);
      });
    }, intervalMin * 60 * 1000);
  };

  const server = app.listen(PORT, () => {
    console.log(`[MarketMetric] Server running at http://localhost:${PORT}`);
    // Warm up market data & walk-forward backtest immediately on boot
    analysis
      .ensureInitialized()
      .then(() => {
        console.log('[MarketMetric] Initial walk-forward backtest & scoring complete.');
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
