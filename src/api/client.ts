import {
  analyzeTickerInBrowser,
  getCachedBrowserDetail,
  searchSymbolsViaProxy,
} from './clientLookup';
import {
  AppSettings,
  AssetDetailResponse,
  AssetPrediction,
  DashboardResponse,
  HistoryAnalyticsSummary,
  MarketOverviewResponse,
  ModelPerformanceReport,
  PredictionSnapshotRecord,
  QualitativeScoresFile,
} from '../../shared/types';

const STATIC_SETTINGS_KEY = 'mm_static_settings_v1';
const STATIC_SNAPSHOTS_KEY = 'mm_static_snapshots_v1';

// Optional external backend URL (e.g. hosted Express API) for static hosts like GitHub Pages.
const API_BASE =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
    ? String(import.meta.env.VITE_API_BASE_URL).replace(/\/+$/, '')
    : '';

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

// Automatically use static-data mode on static hosts (like GitHub Pages) when no API_BASE is configured
// to avoid 404 console errors; otherwise try the live API and fall back per-request if unavailable.
const forceStaticMode =
  !API_BASE &&
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('github.io') ||
    window.location.protocol === 'file:');

async function fetchJsonStrict<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok || !contentType.includes('application/json')) {
    const body = contentType.includes('application/json') ? await res.json().catch(() => ({})) : {};
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

async function fetchStaticJson<T>(relativePath: string): Promise<T> {
  const res = await fetch(`./static-data/${relativePath}`);
  if (!res.ok) {
    throw new Error(`Static data file not found (${relativePath})`);
  }
  return res.json() as Promise<T>;
}

async function withStaticFallback<T>(
  apiCall: () => Promise<T>,
  staticCall: () => Promise<T>
): Promise<T> {
  if (forceStaticMode) {
    return staticCall();
  }
  try {
    return await apiCall();
  } catch {
    return staticCall();
  }
}

function loadLocalSettings(): AppSettings | null {
  try {
    const raw = localStorage.getItem(STATIC_SETTINGS_KEY);
    return raw ? (JSON.parse(raw) as AppSettings) : null;
  } catch {
    return null;
  }
}

function loadLocalSnapshots(): PredictionSnapshotRecord[] {
  try {
    const raw = localStorage.getItem(STATIC_SNAPSHOTS_KEY);
    return raw ? (JSON.parse(raw) as PredictionSnapshotRecord[]) : [];
  } catch {
    return [];
  }
}

function applyStaticSettingsToDashboard(
  dash: DashboardResponse,
  allAssets: AssetPrediction[],
  settings: AppSettings
): DashboardResponse {
  const allowed = allAssets.filter((p) => {
    if (p.assetType === 'STOCK' && !settings.includeStocks) return false;
    if (p.assetType === 'ETF' && !settings.includeEtfs) return false;
    if ((p.assetType === 'MUTUAL_FUND' || p.assetType === 'INDEX_FUND') && !settings.includeMutualFunds) {
      return false;
    }
    return true;
  });

  const riskTilt =
    settings.riskTolerance === 'CONSERVATIVE'
      ? 0.22
      : settings.riskTolerance === 'BALANCED'
      ? 0.08
      : settings.riskTolerance === 'GROWTH'
      ? 0.02
      : -0.02;

  const pool = (allowed.length >= 5 ? allowed : allAssets)
    .map((a) => ({
      ...a,
      overallScore: Number(
        Math.max(12, Math.min(95, a.overallScore - (a.riskScore - 45) * (riskTilt - 0.08))).toFixed(1)
      ),
      predictions: {
        short: {
          ...a.predictions.short,
          label: `${settings.horizons.shortMinMonths}–${settings.horizons.shortMaxMonths} Months`,
        },
        medium: {
          ...a.predictions.medium,
          label: `${settings.horizons.mediumMinMonths}–${settings.horizons.mediumMaxMonths} Months`,
        },
        long: {
          ...a.predictions.long,
          label: `${settings.horizons.longMinYears}–${settings.horizons.longMaxYears} Years`,
        },
      },
    }))
    .sort((a, b) => b.overallScore - a.overallScore);

  const stocks = pool.filter((p) => p.assetType === 'STOCK');
  const funds = pool.filter((p) => p.assetType !== 'STOCK');
  const top5: AssetPrediction[] = [];
  const chosen = new Set<string>();
  const add = (item: AssetPrediction | undefined) => {
    if (item && !chosen.has(item.ticker) && top5.length < 5) {
      chosen.add(item.ticker);
      top5.push(item);
    }
  };

  if (stocks.length > 0 && funds.length > 0) {
    for (const item of pool.slice(0, 3)) add(item);
    for (const f of funds) {
      if (top5.filter((x) => x.assetType !== 'STOCK').length >= 2 || top5.length >= 5) break;
      add(f);
    }
    for (const s of stocks) {
      if (top5.filter((x) => x.assetType === 'STOCK').length >= 2 || top5.length >= 5) break;
      add(s);
    }
    for (const item of pool) {
      if (top5.length >= 5) break;
      add(item);
    }
  } else {
    for (const item of pool.slice(0, 5)) add(item);
  }

  return {
    ...dash,
    top5: top5.sort((a, b) => b.overallScore - a.overallScore),
    settings,
  };
}

export const apiClient = {
  getDashboard: () =>
    withStaticFallback(
      () => fetchJsonStrict<DashboardResponse>(apiUrl('/api/dashboard')),
      async () => {
        const dash = await fetchStaticJson<DashboardResponse>('dashboard.json');
        const localSettings = loadLocalSettings();
        if (!localSettings) return dash;
        const assetsRes = await fetchStaticJson<{ items: AssetPrediction[] }>('assets.json');
        return applyStaticSettingsToDashboard(dash, assetsRes.items, localSettings);
      }
    ),

  getAssets: (assetType?: string, query?: string) => {
    const params = new URLSearchParams();
    if (assetType && assetType !== 'ALL') params.set('assetType', assetType);
    if (query) params.set('query', query);
    const qs = params.toString();
    return withStaticFallback(
      () => fetchJsonStrict<{ items: AssetPrediction[]; total: number }>(apiUrl(`/api/assets${qs ? `?${qs}` : ''}`)),
      async () => {
        const data = await fetchStaticJson<{ items: AssetPrediction[]; total: number }>('assets.json');
        let list = data.items;
        if (assetType && assetType !== 'ALL') {
          list = list.filter((a) => a.assetType === assetType);
        }
        if (query && query.trim()) {
          const q = query.trim().toLowerCase();
          list = list.filter(
            (a) =>
              a.ticker.toLowerCase().includes(q) ||
              a.name.toLowerCase().includes(q) ||
              a.sector.toLowerCase().includes(q)
          );
        }
        return { items: list, total: list.length };
      }
    );
  },

  searchSymbols: (q: string) =>
    withStaticFallback(
      () =>
        fetchJsonStrict<{
          matches: Array<{
            ticker: string;
            name: string;
            assetType: string;
            exchange: string;
            sector?: string;
          }>;
        }>(apiUrl(`/api/assets/search?q=${encodeURIComponent(q)}`)),
      async () => {
        const data = await fetchStaticJson<{ items: AssetPrediction[] }>('assets.json');
        const query = q.trim().toLowerCase();
        const matches = data.items
          .filter(
            (a) =>
              a.ticker.toLowerCase().includes(query) ||
              a.name.toLowerCase().includes(query) ||
              a.sector.toLowerCase().includes(query)
          )
          .slice(0, 10)
          .map((a) => ({
            ticker: a.ticker,
            name: a.name,
            assetType: a.assetType,
            exchange: 'Static Universe',
            sector: a.sector,
          }));

        if (matches.length < 3 && query.length >= 2) {
          const remote = await searchSymbolsViaProxy(q);
          const seen = new Set(matches.map((m) => m.ticker));
          for (const r of remote) {
            if (!seen.has(r.ticker)) {
              matches.push({
                ticker: r.ticker,
                name: r.name,
                assetType: r.assetType,
                exchange: r.exchange,
                sector: r.sector ?? 'Live Lookup',
              });
              seen.add(r.ticker);
            }
          }
        }
        return { matches: matches.slice(0, 10) };
      }
    ),

  getAssetDetail: (ticker: string) =>
    withStaticFallback(
      () => fetchJsonStrict<AssetDetailResponse>(apiUrl(`/api/assets/${encodeURIComponent(ticker)}`)),
      async () => {
        const upper = ticker.trim().toUpperCase();
        let detail: AssetDetailResponse;
        try {
          detail = await fetchStaticJson<AssetDetailResponse>(`details/${encodeURIComponent(upper)}.json`);
        } catch {
          // Not in the pre-generated static universe: fetch & score live in the browser via CORS proxy
          detail = await analyzeTickerInBrowser(upper);
        }
        const localSnaps = loadLocalSnapshots().filter((s) => s.ticker === upper);
        if (localSnaps.length === 0) return detail;
        const existingIds = new Set(detail.historicalSnapshots.map((s) => s.id));
        const merged = [...localSnaps.filter((s) => !existingIds.has(s.id)), ...detail.historicalSnapshots];
        return { ...detail, historicalSnapshots: merged };
      }
    ),

  saveSnapshot: (ticker: string) =>
    withStaticFallback(
      () =>
        fetchJsonStrict<{ created: boolean; message: string }>(
          apiUrl(`/api/snapshots/${encodeURIComponent(ticker)}`),
          { method: 'POST' }
        ),
      async () => {
        const upper = ticker.trim().toUpperCase();
        const detail = await fetchStaticJson<AssetDetailResponse>(`details/${encodeURIComponent(upper)}.json`).catch(
          async () => getCachedBrowserDetail(upper) ?? (await analyzeTickerInBrowser(upper))
        );
        const qualFile = await fetchStaticJson<QualitativeScoresFile>('qualitative-scores.json').catch(() => null);
        const qual = qualFile?.scores?.[upper];
        const p = detail.prediction;
        const today = new Date().toISOString().slice(0, 10);
        const existing = loadLocalSnapshots();
        const id = `local-${today}-${upper}`;
        if (existing.some((s) => s.id === id)) {
          return {
            created: false,
            message: `An immutable browser snapshot for ${upper} already exists for today.`,
          };
        }
        const snap: PredictionSnapshotRecord = {
          id,
          snapshotType: 'LIVE_SNAPSHOT',
          createdAt: new Date().toISOString(),
          recommendationDate: today,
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
          supportingIndicators: p.indicators.slice(0, 8).map((i) => ({
            id: i.id,
            name: i.name,
            formattedValue: i.formattedValue,
            zScore: i.zScore,
          })),
          ...(qual
            ? {
                aiNewsScore: qual.score,
                aiNewsRationale: qual.rationale,
                aiNewsUpdatedAt: qual.updatedAt,
              }
            : {}),
          evaluations: {},
        };
        localStorage.setItem(STATIC_SNAPSHOTS_KEY, JSON.stringify([snap, ...existing]));
        return {
          created: true,
          message: `Immutable browser snapshot saved for ${upper} (stored locally in your browser).`,
        };
      }
    ),

  getHistory: (windowFilter?: string) => {
    const qs = windowFilter && windowFilter !== 'ALL' ? `?window=${encodeURIComponent(windowFilter)}` : '';
    return withStaticFallback(
      () =>
        fetchJsonStrict<{
          snapshots: PredictionSnapshotRecord[];
          analytics: HistoryAnalyticsSummary;
        }>(apiUrl(`/api/history${qs}`)),
      async () => {
        const file =
          windowFilter && ['1M', '3M', '6M', '1Y', '3Y'].includes(windowFilter)
            ? `history-${windowFilter}.json`
            : 'history.json';
        const data = await fetchStaticJson<{
          snapshots: PredictionSnapshotRecord[];
          analytics: HistoryAnalyticsSummary;
        }>(file);
        const localSnaps = loadLocalSnapshots();
        if (localSnaps.length === 0) return data;
        const existingIds = new Set(data.snapshots.map((s) => s.id));
        const extra = localSnaps.filter((s) => !existingIds.has(s.id));
        return {
          snapshots: [...extra, ...data.snapshots],
          analytics: {
            ...data.analytics,
            totalSnapshots: data.analytics.totalSnapshots + extra.length,
          },
        };
      }
    );
  },

  getMarketOverview: () =>
    withStaticFallback(
      () => fetchJsonStrict<MarketOverviewResponse>(apiUrl('/api/market-overview')),
      () => fetchStaticJson<MarketOverviewResponse>('market-overview.json')
    ),

  getModelPerformance: () =>
    withStaticFallback(
      () => fetchJsonStrict<ModelPerformanceReport>(apiUrl('/api/model-performance')),
      () => fetchStaticJson<ModelPerformanceReport>('model-performance.json')
    ),

  getQualitativeScores: async (): Promise<QualitativeScoresFile | null> => {
    try {
      return await fetchStaticJson<QualitativeScoresFile>('qualitative-scores.json');
    } catch {
      return null;
    }
  },

  retrainModel: (forceRefresh = true) =>
    withStaticFallback(
      () =>
        fetchJsonStrict<{ ok: boolean; dashboard: DashboardResponse }>(apiUrl('/api/model/retrain'), {
          method: 'POST',
          body: JSON.stringify({ forceRefresh }),
        }),
      async () => {
        const dashboard = await apiClient.getDashboard();
        return { ok: true, dashboard };
      }
    ),

  getSettings: () =>
    withStaticFallback(
      () => fetchJsonStrict<AppSettings>(apiUrl('/api/settings')),
      async () => {
        const local = loadLocalSettings();
        if (local) return local;
        return fetchStaticJson<AppSettings>('settings.json');
      }
    ),

  updateSettings: (settings: AppSettings) =>
    withStaticFallback(
      () =>
        fetchJsonStrict<AppSettings>(apiUrl('/api/settings'), {
          method: 'PUT',
          body: JSON.stringify(settings),
        }),
      async () => {
        const saved: AppSettings = { ...settings, updatedAt: new Date().toISOString() };
        localStorage.setItem(STATIC_SETTINGS_KEY, JSON.stringify(saved));
        return saved;
      }
    ),
};
