import React, { useCallback, useEffect, useState } from 'react';
import { History, RefreshCw, TrendingUp } from 'lucide-react';
import { AssetPrediction } from '../shared/types';
import { apiClient } from './api/client';
import { AssetDetailModal } from './components/AssetDetailModal';
import { LoadingSpinner } from './components/LoadingSpinner';
import { SplashScreen } from './components/SplashScreen';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';

type TabKey = 'picks' | 'history';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('picks');
  const [topStocks, setTopStocks] = useState<AssetPrediction[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const loadTopPicks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.getDashboard();
      setTopStocks(res.top5);
      if (res.dataStatus?.lastRefreshAt) {
        setLastUpdated(res.dataStatus.lastRefreshAt);
      } else if (res.top5[0]?.analyzedAt) {
        setLastUpdated(res.top5[0].analyzedAt);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load top picks.');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadTopPicks();
  }, [loadTopPicks]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await apiClient.retrainModel(true);
      setTopStocks(res.dashboard.top5);
      setLastUpdated(res.dashboard.dataStatus.lastRefreshAt);
      showToast('Prices and predictions updated.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Refresh failed.');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="simple-shell">
      <SplashScreen ready={!loading} />
      <header className="simple-header">
        <div className="simple-header-inner">
          <div className="simple-brand">
            <div className="brand-icon">
              <TrendingUp size={18} />
            </div>
            <span className="simple-brand-name">Market Metric</span>
          </div>

          <nav className="simple-tabs" aria-label="Main navigation">
            <button
              type="button"
              className={`simple-tab ${activeTab === 'picks' ? 'active' : ''}`}
              onClick={() => setActiveTab('picks')}
            >
              <TrendingUp size={16} />
              <span>Top 5 Picks</span>
            </button>
            <button
              type="button"
              className={`simple-tab ${activeTab === 'history' ? 'active' : ''}`}
              onClick={() => setActiveTab('history')}
            >
              <History size={16} />
              <span>Prediction History</span>
            </button>
          </nav>

          <button
            type="button"
            className="btn btn-sm simple-refresh"
            onClick={handleRefresh}
            disabled={refreshing}
            title="Refresh market data"
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            <span>{refreshing ? 'Updating…' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      <main className="simple-main">
        {activeTab === 'picks' ? (
          <DashboardPage
            picks={topStocks}
            loading={loading}
            lastUpdated={lastUpdated}
            onViewDetails={(ticker) => setSelectedTicker(ticker)}
            onOpenHistory={() => setActiveTab('history')}
          />
        ) : (
          <HistoryPage
            currentTop5Tickers={topStocks.map((s) => s.ticker)}
            onDrillDown={(ticker) => setSelectedTicker(ticker)}
          />
        )}
      </main>

      <footer className="simple-footer">
        Forecasts are estimates based on historical data — not guarantees or financial advice.
      </footer>

      <AssetDetailModal
        ticker={selectedTicker}
        onClose={() => setSelectedTicker(null)}
        onSnapshotSaved={showToast}
      />

      {toast && <div className="simple-toast">{toast}</div>}

      {refreshing && (
        <LoadingSpinner
          variant="overlay"
          size="lg"
          message="Updating prices and predictions…"
        />
      )}
    </div>
  );
};

export default App;
