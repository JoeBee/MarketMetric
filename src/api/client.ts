import {
  AppSettings,
  AssetDetailResponse,
  AssetPrediction,
  DashboardResponse,
  HistoryAnalyticsSummary,
  MarketOverviewResponse,
  ModelPerformanceReport,
  PredictionSnapshotRecord,
} from '../../shared/types';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const apiClient = {
  getDashboard: () => fetchJson<DashboardResponse>('/api/dashboard'),

  getAssets: (assetType?: string, query?: string) => {
    const params = new URLSearchParams();
    if (assetType && assetType !== 'ALL') params.set('assetType', assetType);
    if (query) params.set('query', query);
    const qs = params.toString();
    return fetchJson<{ items: AssetPrediction[]; total: number }>(`/api/assets${qs ? `?${qs}` : ''}`);
  },

  searchSymbols: (q: string) =>
    fetchJson<{
      matches: Array<{
        ticker: string;
        name: string;
        assetType: string;
        exchange: string;
        sector?: string;
      }>;
    }>(`/api/assets/search?q=${encodeURIComponent(q)}`),

  getAssetDetail: (ticker: string) =>
    fetchJson<AssetDetailResponse>(`/api/assets/${encodeURIComponent(ticker)}`),

  saveSnapshot: (ticker: string) =>
    fetchJson<{ created: boolean; message: string }>(
      `/api/snapshots/${encodeURIComponent(ticker)}`,
      { method: 'POST' }
    ),

  getHistory: (windowFilter?: string) => {
    const qs = windowFilter && windowFilter !== 'ALL' ? `?window=${encodeURIComponent(windowFilter)}` : '';
    return fetchJson<{
      snapshots: PredictionSnapshotRecord[];
      analytics: HistoryAnalyticsSummary;
    }>(`/api/history${qs}`);
  },

  getMarketOverview: () => fetchJson<MarketOverviewResponse>('/api/market-overview'),

  getModelPerformance: () => fetchJson<ModelPerformanceReport>('/api/model-performance'),

  retrainModel: (forceRefresh = true) =>
    fetchJson<{ ok: boolean; dashboard: DashboardResponse }>('/api/model/retrain', {
      method: 'POST',
      body: JSON.stringify({ forceRefresh }),
    }),

  getSettings: () => fetchJson<AppSettings>('/api/settings'),

  updateSettings: (settings: AppSettings) =>
    fetchJson<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
};
