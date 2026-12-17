import React, { useCallback, useEffect, useState } from 'react';
import {
  Compass,
  Cpu,
  Download,
  Globe,
  History,
  LayoutDashboard,
  LucideIcon,
  RefreshCw,
  Settings,
  TrendingUp,
} from 'lucide-react';
import { DashboardResponse } from '../shared/types';
import { apiClient } from './api/client';
import { AssetDetailModal } from './components/AssetDetailModal';
import { RegimeBadge } from './components/MetricBadge';
import { DashboardPage } from './pages/DashboardPage';
import { ExplorePage } from './pages/ExplorePage';
import { HistoryPage } from './pages/HistoryPage';
import { MarketOverviewPage } from './pages/MarketOverviewPage';
import { ModelPerformancePage } from './pages/ModelPerformancePage';
import { SettingsPage } from './pages/SettingsPage';

type TabKey = 'dashboard' | 'history' | 'explore' | 'market' | 'model' | 'settings';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type NavKind = 'predictive' | 'factual' | 'config';

const NAV_ITEMS: Array<{
  key: TabKey;
  label: string;
  shortLabel: string;
  kind: NavKind;
  kindLabel: string;
  icon: LucideIcon;
}> = [
  { key: 'dashboard', label: 'Dashboard (Top 5)', shortLabel: 'Top 5', kind: 'predictive', kindLabel: 'Predictive', icon: LayoutDashboard },
  { key: 'history', label: 'Prediction History', shortLabel: 'History', kind: 'predictive', kindLabel: 'Predictive', icon: History },
  { key: 'explore', label: 'Explore Assets', shortLabel: 'Explore', kind: 'predictive', kindLabel: 'Predictive', icon: Compass },
  { key: 'market', label: 'Market Overview', shortLabel: 'Market', kind: 'factual', kindLabel: 'Factual', icon: Globe },
  { key: 'model', label: 'Model Performance', shortLabel: 'Model', kind: 'factual', kindLabel: 'Factual', icon: Cpu },
  { key: 'settings', label: 'Settings', shortLabel: 'Settings', kind: 'config', kindLabel: 'Config', icon: Settings },
];

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [dashboardData, setDashboardData] = useState<DashboardResponse | null>(null);
  const [loadingDash, setLoadingDash] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoadingDash(true);
    try {
      const res = await apiClient.getDashboard();
      setDashboardData(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to reach Market Metric API.');
    } finally {
      setLoadingDash(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Capture PWA beforeinstallprompt event
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('Market Metric installed as a Progressive Web App!');
    }
    setInstallPrompt(null);
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await apiClient.retrainModel(true);
      setDashboardData(res.dashboard);
      showToast('Market data refreshed, walk-forward models re-calibrated, and snapshots evaluated.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Refresh failed.');
    } finally {
      setRefreshing(false);
    }
  };

  const currentNav = NAV_ITEMS.find((n) => n.key === activeTab)!;

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <TrendingUp size={20} />
          </div>
          <div>
            <div className="brand-title">Market Metric</div>
            <div className="brand-sub">Quantitative Forecast Engine</div>
          </div>
        </div>

        <div className="nav-legend" aria-label="Navigation color legend">
          <span className="nav-legend-item">
            <span className="nav-dot nav-dot-predictive" /> Predictive
          </span>
          <span className="nav-legend-item">
            <span className="nav-dot nav-dot-factual" /> Factual Data
          </span>
        </div>

        <nav className="nav-list" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                className={`nav-btn nav-kind-${item.kind} ${activeTab === item.key ? 'active' : ''}`}
                onClick={() => setActiveTab(item.key)}
                title={`${item.label} (${item.kindLabel})`}
              >
                <Icon size={17} />
                <span className="nav-btn-label">{item.label}</span>
                <span className={`nav-kind-dot nav-dot-${item.kind}`} aria-hidden="true" />
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          {installPrompt && (
            <button className="btn btn-primary btn-sm" onClick={handleInstallPwa}>
              <Download size={14} /> Install PWA App
            </button>
          )}
          <div>
            Model: <strong style={{ color: 'var(--text-secondary)' }}>{dashboardData?.modelSummary.modelVersion ?? 'MM-Quant'}</strong>
          </div>
          <div>Probabilistic forecasts are research tools, never guarantees.</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <h1 className="topbar-title">{currentNav.label}</h1>
            <span
              className={`badge ${
                currentNav.kind === 'predictive'
                  ? 'badge-indigo'
                  : currentNav.kind === 'factual'
                  ? 'badge-emerald'
                  : 'badge-slate'
              }`}
            >
              {currentNav.kind === 'predictive'
                ? 'Predictive View'
                : currentNav.kind === 'factual'
                ? 'Factual Data'
                : 'Settings'}
            </span>
            {dashboardData && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <RegimeBadge regime={dashboardData.marketRegime.current} />
              </div>
            )}
          </div>

          <div className="topbar-actions">
            {installPrompt && (
              <button className="btn btn-sm" onClick={handleInstallPwa}>
                <Download size={14} /> Install App
              </button>
            )}
            <button className="btn btn-sm" onClick={handleManualRefresh} disabled={refreshing}>
              <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
              {refreshing ? 'Updating...' : 'Refresh Data'}
            </button>
          </div>
        </header>

        <main className="page-content">
          {activeTab === 'dashboard' && (
            <DashboardPage
              data={dashboardData}
              loading={loadingDash}
              onDrillDown={(t) => setSelectedTicker(t)}
              onNavigate={(tab) => setActiveTab(tab as TabKey)}
            />
          )}
          {activeTab === 'history' && <HistoryPage onDrillDown={(t) => setSelectedTicker(t)} />}
          {activeTab === 'explore' && <ExplorePage onDrillDown={(t) => setSelectedTicker(t)} />}
          {activeTab === 'market' && <MarketOverviewPage onDrillDown={(t) => setSelectedTicker(t)} />}
          {activeTab === 'model' && (
            <ModelPerformancePage
              onRetrained={() => {
                loadDashboard();
                showToast('Walk-forward backtest and predictive weights updated.');
              }}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsPage
              onSaved={(msg) => {
                loadDashboard();
                showToast(msg);
              }}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              className={`mobile-nav-btn nav-kind-${item.kind} ${activeTab === item.key ? 'active' : ''}`}
              onClick={() => setActiveTab(item.key)}
            >
              <Icon size={18} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Drill-Down Asset Analysis Modal */}
      <AssetDetailModal
        ticker={selectedTicker}
        onClose={() => setSelectedTicker(null)}
        onSnapshotSaved={showToast}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: 84,
            right: 20,
            zIndex: 80,
            maxWidth: 420,
            background: '#0f172a',
            border: '1px solid rgba(56, 189, 248, 0.45)',
            color: '#f1f5f9',
            padding: '12px 16px',
            borderRadius: 12,
            fontSize: 13,
            boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
};
export default App;
