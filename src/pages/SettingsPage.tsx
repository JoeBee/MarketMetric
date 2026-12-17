import React, { useEffect, useState } from 'react';
import { KeyRound, Plus, Save, Sliders, Trash2 } from 'lucide-react';
import { AppSettings } from '../../shared/types';
import { apiClient } from '../api/client';
import { InfoTooltip } from '../components/InfoTooltip';

interface SettingsPageProps {
  onSaved: (msg: string) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ onSaved }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [newTicker, setNewTicker] = useState('');

  useEffect(() => {
    apiClient.getSettings().then(setSettings);
  }, []);

  if (!settings) {
    return <div className="card" style={{ padding: 36, textAlign: 'center' }}>Loading settings...</div>;
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await apiClient.updateSettings(settings);
      setSettings(updated);
      onSaved('Settings saved and predictive models re-calibrated to your horizons and preferences.');
    } catch (err) {
      onSaved(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const addCustomTicker = () => {
    const clean = newTicker.trim().toUpperCase();
    if (!/^[A-Z0-9.\-^]{1,10}$/.test(clean)) return;
    if (settings.customTickers.includes(clean)) return;
    setSettings({ ...settings, customTickers: [...settings.customTickers, clean] });
    setNewTicker('');
  };

  const removeCustomTicker = (ticker: string) => {
    setSettings({
      ...settings,
      customTickers: settings.customTickers.filter((t) => t !== ticker),
    });
  };

  return (
    <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="section-header">
        <div>
          <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sliders size={18} className="text-sky" /> Platform Settings & Model Configuration
            <InfoTooltip
              title="Persistent Configuration"
              content="All settings are saved in the local SQLite database. Saving automatically re-runs the walk-forward backtest and recalculates forecasts for your updated horizons and risk preferences."
              align="left"
            />
          </h2>
          <p className="section-sub">
            Customize investment horizons, default benchmark, risk preference, universe filters, and optional external data provider keys.
          </p>
        </div>

        <button type="submit" className="btn btn-primary" disabled={saving}>
          <Save size={15} /> {saving ? 'Saving & Re-Calibrating...' : 'Save & Recalculate Predictions'}
        </button>
      </div>

      {/* Configurable Investment Horizons */}
      <div className="card">
        <h3 className="section-title" style={{ marginBottom: 4, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          Configurable Investment Horizons
          <InfoTooltip
            title="Why Horizons Matter"
            content="Different indicators work best over different holding periods—momentum and earnings revisions dominate short-term windows, whereas valuation, ROIC, and free cash flow drive multi-year returns."
            align="left"
          />
        </h3>
        <p className="section-sub" style={{ marginBottom: 16 }}>
          Changing horizons dynamically re-calibrates the walk-forward backtest windows and horizon-specific return projections.
        </p>

        <div className="grid-3">
          <div className="card-elevated">
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>Short-Term Horizon (Months)</span>
              <InfoTooltip
                title="Short-Term Window"
                content="Tactical 1–6 month horizon emphasizing momentum, trend alignment, short-term RSI balance, earnings revisions, and volatility stability."
              />
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Min Months
                <input
                  type="number"
                  min={1}
                  max={5}
                  className="input"
                  style={{ marginTop: 4 }}
                  value={settings.horizons.shortMinMonths}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      horizons: { ...settings.horizons, shortMinMonths: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Max Months
                <input
                  type="number"
                  min={1}
                  max={6}
                  className="input"
                  style={{ marginTop: 4 }}
                  value={settings.horizons.shortMaxMonths}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      horizons: { ...settings.horizons, shortMaxMonths: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="card-elevated">
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>Medium-Term Horizon (Months)</span>
              <InfoTooltip
                title="Medium-Term Window"
                content="Core 6–12+ month horizon blending intermediate momentum, analyst estimate revisions, earnings/FCF growth, ROIC quality, and valuation."
              />
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Min Months
                <input
                  type="number"
                  min={4}
                  max={18}
                  className="input"
                  style={{ marginTop: 4 }}
                  value={settings.horizons.mediumMinMonths}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      horizons: { ...settings.horizons, mediumMinMonths: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Max Months
                <input
                  type="number"
                  min={6}
                  max={24}
                  className="input"
                  style={{ marginTop: 4 }}
                  value={settings.horizons.mediumMaxMonths}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      horizons: { ...settings.horizons, mediumMaxMonths: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="card-elevated">
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>Long-Term Horizon (Years)</span>
              <InfoTooltip
                title="Long-Term Window"
                content="Multi-year compounding horizon (default 3–5 years) driven primarily by valuation multiples, free cash flow yield, ROIC, balance sheet health, and dividend durability."
                align="right"
              />
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Min Years
                <input
                  type="number"
                  min={2}
                  max={7}
                  className="input"
                  style={{ marginTop: 4 }}
                  value={settings.horizons.longMinYears}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      horizons: { ...settings.horizons, longMinYears: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Max Years
                <input
                  type="number"
                  min={3}
                  max={10}
                  className="input"
                  style={{ marginTop: 4 }}
                  value={settings.horizons.longMaxYears}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      horizons: { ...settings.horizons, longMaxYears: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Benchmark, Risk Preference & Asset Classes */}
      <div className="grid-2">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h3 className="section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            Benchmarks & Risk Preferences
            <InfoTooltip
              title="Benchmarks & Risk Tilts"
              content="Your benchmark sets the yardstick for measuring alpha and outperformance probability. Risk tolerance adjusts how strongly high volatility penalizes composite rankings—without ever hiding an asset's true Risk Score."
              align="left"
            />
          </h3>

          <label style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Default Performance Benchmark
            <select
              className="select"
              style={{ marginTop: 5 }}
              value={settings.defaultBenchmark}
              onChange={(e) => setSettings({ ...settings, defaultBenchmark: e.target.value })}
            >
              <option value="SPY">SPY — S&P 500 Large Cap</option>
              <option value="QQQ">QQQ — Nasdaq-100 Growth</option>
              <option value="IWM">IWM — Russell 2000 Small Cap</option>
              <option value="DIA">DIA — Dow Jones Industrial Average</option>
              <option value="BND">BND — US Total Bond Market</option>
            </select>
          </label>

          <label style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Risk Tolerance Ranking Tilt (True risk score is always shown transparently)
            <select
              className="select"
              style={{ marginTop: 5 }}
              value={settings.riskTolerance}
              onChange={(e) =>
                setSettings({ ...settings, riskTolerance: e.target.value as AppSettings['riskTolerance'] })
              }
            >
              <option value="CONSERVATIVE">Conservative — Strongly penalize high volatility & drawdowns</option>
              <option value="BALANCED">Balanced — Moderate risk-adjusted composite</option>
              <option value="GROWTH">Growth — Prioritize expected alpha with light volatility penalty</option>
              <option value="AGGRESSIVE">Aggressive — Pure expected alpha ranking (higher drawdown tolerance)</option>
            </select>
          </label>

          <label style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Automatic Background Data Refresh (Minutes)
            <input
              type="number"
              min={5}
              max={240}
              className="input"
              style={{ marginTop: 5 }}
              value={settings.autoRefreshMinutes}
              onChange={(e) => setSettings({ ...settings, autoRefreshMinutes: Number(e.target.value) })}
            />
          </label>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h3 className="section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            Top-5 Eligible Asset Categories & Custom Tickers
            <InfoTooltip
              title="Universe Management"
              content="Choose which investment types are eligible for the Dashboard's Top 5 recommendations, and add any extra US stock, ETF, index fund, or mutual fund symbols you want scored automatically."
              align="right"
            />
          </h3>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[
              ['includeStocks', 'Individual Stocks (US Equities)'],
              ['includeEtfs', 'Exchange-Traded Funds (ETFs)'],
              ['includeMutualFunds', 'Index Funds & Active Mutual Funds'],
            ].map(([key, label]) => (
              <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings[key as keyof AppSettings])}
                  onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>

          <div style={{ marginTop: 6 }}>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Add Custom Tickers to Screened Universe
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                placeholder="e.g., TSLA, AMD, VIG, SWPPX"
                value={newTicker}
                onChange={(e) => setNewTicker(e.target.value)}
              />
              <button type="button" className="btn" onClick={addCustomTicker}>
                <Plus size={14} /> Add
              </button>
            </div>
            {settings.customTickers.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                {settings.customTickers.map((t) => (
                  <span key={t} className="badge badge-sky" style={{ gap: 6 }}>
                    {t}
                    <button
                      type="button"
                      onClick={() => removeCustomTicker(t)}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'inherit',
                        cursor: 'pointer',
                        padding: 0,
                        display: 'inline-flex',
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Optional Data Provider API Keys */}
      <div className="card">
        <h3 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
          <KeyRound size={16} className="text-sky" /> Optional Market Data API Keys
          <InfoTooltip
            title="Optional External Keys"
            content="No API keys are required—Yahoo Finance adjusted prices and FRED public CSV macro indicators work automatically. Adding a free FRED API key enables higher-rate official JSON queries."
            align="left"
          />
        </h3>
        <p className="section-sub" style={{ marginBottom: 14 }}>
          Yahoo Finance daily adjusted prices and FRED public macro CSV series work out of the box with no API key. Provide an optional FRED API key for higher-rate JSON queries.
        </p>
        <div className="grid-3">
          <label style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            FRED API Key (St. Louis Fed — Free)
            <input
              type="password"
              className="input"
              style={{ marginTop: 5 }}
              placeholder="Optional FRED key"
              value={settings.apiKeys.fredApiKey ?? ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  apiKeys: { ...settings.apiKeys, fredApiKey: e.target.value },
                })
              }
            />
          </label>
          <label style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Alpha Vantage Key (Optional)
            <input
              type="password"
              className="input"
              style={{ marginTop: 5 }}
              placeholder="Optional Alpha Vantage key"
              value={settings.apiKeys.alphaVantageApiKey ?? ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  apiKeys: { ...settings.apiKeys, alphaVantageApiKey: e.target.value },
                })
              }
            />
          </label>
          <label style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Finnhub API Key (Optional)
            <input
              type="password"
              className="input"
              style={{ marginTop: 5 }}
              placeholder="Optional Finnhub key"
              value={settings.apiKeys.finnhubApiKey ?? ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  apiKeys: { ...settings.apiKeys, finnhubApiKey: e.target.value },
                })
              }
            />
          </label>
        </div>
      </div>
    </form>
  );
};
