import { Router } from 'express';
import { AppSettings } from '../../shared/types.js';
import { MarketDataService } from '../data/marketDataService.js';
import { MarketMetricRepository } from '../db/repository.js';
import { AnalysisService } from '../engine/analysisService.js';
import {
  loadQualitativeScores,
  refreshQualitativeScores,
} from '../scripts/generateQualitativeScores.js';

export function createApiRouter(
  repo: MarketMetricRepository,
  dataService: MarketDataService,
  analysis: AnalysisService
): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  router.get('/dashboard', async (_req, res) => {
    try {
      const payload = await analysis.getDashboard();
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: 'Failed to generate dashboard', detail: String(err) });
    }
  });

  router.get('/assets', async (req, res) => {
    try {
      const assetType = typeof req.query.assetType === 'string' ? req.query.assetType : undefined;
      const query = typeof req.query.query === 'string' ? req.query.query : undefined;
      const items = await analysis.getAllPredictions({ assetType, query });
      res.json({ items, total: items.length });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load assets', detail: String(err) });
    }
  });

  router.get('/assets/search', async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const matches = await dataService.searchSymbols(q);
      res.json({ matches });
    } catch (err) {
      res.status(500).json({ error: 'Symbol search failed', detail: String(err) });
    }
  });

  router.get('/assets/:ticker', async (req, res) => {
    try {
      const detail = await analysis.getAssetDetail(req.params.ticker);
      if (!detail) {
        res.status(404).json({ error: `Asset "${req.params.ticker}" could not be loaded or analyzed.` });
        return;
      }
      res.json(detail);
    } catch (err) {
      res.status(500).json({ error: 'Failed to load asset analysis', detail: String(err) });
    }
  });

  router.post('/snapshots/:ticker', async (req, res) => {
    try {
      const created = await analysis.saveManualSnapshotForTicker(req.params.ticker);
      res.json({
        created,
        message: created
          ? `Immutable prediction snapshot saved for ${req.params.ticker.toUpperCase()}.`
          : `An immutable snapshot for ${req.params.ticker.toUpperCase()} already exists for today.`,
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to save snapshot', detail: String(err) });
    }
  });

  router.get('/history', async (req, res) => {
    try {
      const windowFilter = typeof req.query.window === 'string' ? req.query.window : undefined;
      const data = await analysis.getPredictionHistory(windowFilter);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: 'Failed to load prediction history', detail: String(err) });
    }
  });

  router.get('/market-overview', async (_req, res) => {
    try {
      const data = await analysis.getMarketOverview();
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: 'Failed to load market overview', detail: String(err) });
    }
  });

  router.get('/model-performance', async (_req, res) => {
    try {
      const report = await analysis.getModelPerformance();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: 'Failed to load model performance', detail: String(err) });
    }
  });

  router.post('/model/retrain', async (req, res) => {
    try {
      const forceRefresh = req.body?.forceRefresh !== false;
      await analysis.refreshAndAnalyze({ forceRefresh });
      const dashboard = await analysis.getDashboard();
      if (!qualitativeRefreshPromise) {
        const settings = repo.getSettings();
        qualitativeRefreshPromise = refreshQualitativeScores({
          finnhubKey: settings.apiKeys.finnhubApiKey || undefined,
        }).finally(() => {
          qualitativeRefreshPromise = null;
        });
      }
      res.json({ ok: true, dashboard });
    } catch (err) {
      res.status(500).json({ error: 'Failed to refresh & retrain model', detail: String(err) });
    }
  });

  let qualitativeRefreshPromise: Promise<ReturnType<typeof loadQualitativeScores>> | null = null;

  router.get('/qualitative-scores', (_req, res) => {
    try {
      const data = loadQualitativeScores();
      if (!data) {
        res.status(404).json({ error: 'Qualitative AI news scores not yet generated.' });
        return;
      }
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: 'Failed to load qualitative scores', detail: String(err) });
    }
  });

  router.post('/qualitative-scores/refresh', async (_req, res) => {
    try {
      if (!qualitativeRefreshPromise) {
        const settings = repo.getSettings();
        qualitativeRefreshPromise = refreshQualitativeScores({
          finnhubKey: settings.apiKeys.finnhubApiKey || undefined,
        }).finally(() => {
          qualitativeRefreshPromise = null;
        });
      }
      const data = await qualitativeRefreshPromise;
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: 'Failed to refresh qualitative scores', detail: String(err) });
    }
  });

  router.get('/settings', (_req, res) => {
    res.json(repo.getSettings());
  });

  router.put('/settings', async (req, res) => {
    try {
      const current = repo.getSettings();
      const body = req.body as Partial<AppSettings>;

      const sanitized: AppSettings = {
        ...current,
        ...body,
        horizons: {
          shortMinMonths: Math.max(1, Math.min(5, Number(body.horizons?.shortMinMonths ?? current.horizons.shortMinMonths))),
          shortMaxMonths: Math.max(1, Math.min(6, Number(body.horizons?.shortMaxMonths ?? current.horizons.shortMaxMonths))),
          mediumMinMonths: Math.max(4, Math.min(18, Number(body.horizons?.mediumMinMonths ?? current.horizons.mediumMinMonths))),
          mediumMaxMonths: Math.max(6, Math.min(24, Number(body.horizons?.mediumMaxMonths ?? current.horizons.mediumMaxMonths))),
          longMinYears: Math.max(2, Math.min(7, Number(body.horizons?.longMinYears ?? current.horizons.longMinYears))),
          longMaxYears: Math.max(3, Math.min(10, Number(body.horizons?.longMaxYears ?? current.horizons.longMaxYears))),
        },
        autoRefreshMinutes: Math.max(5, Math.min(240, Number(body.autoRefreshMinutes ?? current.autoRefreshMinutes))),
        customTickers: Array.isArray(body.customTickers)
          ? Array.from(
              new Set(
                body.customTickers
                  .map((t) => String(t).trim().toUpperCase())
                  .filter((t) => /^[A-Z0-9.\-^]{1,10}$/.test(t))
              )
            ).slice(0, 25)
          : current.customTickers,
        apiKeys: {
          ...current.apiKeys,
          ...(body.apiKeys ?? {}),
        },
        updatedAt: new Date().toISOString(),
      };

      // Guarantee min <= max on horizons
      if (sanitized.horizons.shortMinMonths > sanitized.horizons.shortMaxMonths) {
        sanitized.horizons.shortMaxMonths = sanitized.horizons.shortMinMonths;
      }
      if (sanitized.horizons.mediumMinMonths > sanitized.horizons.mediumMaxMonths) {
        sanitized.horizons.mediumMaxMonths = sanitized.horizons.mediumMinMonths;
      }
      if (sanitized.horizons.longMinYears > sanitized.horizons.longMaxYears) {
        sanitized.horizons.longMaxYears = sanitized.horizons.longMinYears;
      }

      const saved = await analysis.updateSettings(sanitized);
      res.json(saved);
    } catch (err) {
      res.status(500).json({ error: 'Failed to update settings', detail: String(err) });
    }
  });

  return router;
}
