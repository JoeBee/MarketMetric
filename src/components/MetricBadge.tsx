import React from 'react';
import { AssetType, DataFreshness, MarketRegime, RiskLevel } from '../../shared/types';

export function fmtPct(val: number | null | undefined, signed = true): string {
  if (val == null || !Number.isFinite(val)) return '—';
  const sign = signed && val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}%`;
}

export function fmtCurrency(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val);
}

export function fmtTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function assetTypeLabel(type: AssetType): string {
  switch (type) {
    case 'STOCK':
      return 'Stock';
    case 'ETF':
      return 'ETF';
    case 'INDEX_FUND':
      return 'Index Fund';
    case 'MUTUAL_FUND':
      return 'Mutual Fund';
  }
}

export const AssetTypeBadge: React.FC<{ type: AssetType }> = ({ type }) => {
  const cls =
    type === 'STOCK'
      ? 'badge-sky'
      : type === 'ETF'
      ? 'badge-indigo'
      : type === 'INDEX_FUND'
      ? 'badge-emerald'
      : 'badge-amber';
  return <span className={`badge ${cls}`}>{assetTypeLabel(type)}</span>;
};

export const RiskBadge: React.FC<{ level: RiskLevel; score?: number }> = ({ level, score }) => {
  const cls =
    level === 'LOW'
      ? 'badge-emerald'
      : level === 'MODERATE'
      ? 'badge-sky'
      : level === 'ELEVATED'
      ? 'badge-amber'
      : 'badge-rose';
  return (
    <span className={`badge ${cls}`}>
      {level} RISK{score !== undefined ? ` (${score})` : ''}
    </span>
  );
};

export const FreshnessBadge: React.FC<{ freshness: DataFreshness; source?: string }> = ({
  freshness,
  source,
}) => {
  const map: Record<DataFreshness, { label: string; cls: string }> = {
    LIVE: { label: 'LIVE', cls: 'badge-emerald' },
    DELAYED: { label: 'DELAYED', cls: 'badge-sky' },
    HISTORICAL: { label: 'HISTORICAL', cls: 'badge-indigo' },
    CACHED: { label: 'CACHED', cls: 'badge-slate' },
    FALLBACK_SIMULATED: { label: 'OFFLINE FALLBACK', cls: 'badge-amber' },
  };
  const info = map[freshness] ?? { label: freshness, cls: 'badge-slate' };
  return (
    <span className={`badge ${info.cls}`} title={source ?? info.label}>
      {info.label}
    </span>
  );
};

export const RegimeBadge: React.FC<{ regime: MarketRegime }> = ({ regime }) => {
  const map: Record<MarketRegime, { label: string; cls: string }> = {
    BULL_TRENDING: { label: 'Bull / Expansion', cls: 'badge-emerald' },
    BEAR_DRAWDOWN: { label: 'Bear / Drawdown', cls: 'badge-rose' },
    HIGH_VOLATILITY: { label: 'High Volatility', cls: 'badge-amber' },
    SIDEWAYS_TRANSITION: { label: 'Sideways / Transition', cls: 'badge-sky' },
  };
  const info = map[regime];
  return <span className={`badge ${info.cls}`}>{info.label}</span>;
};
