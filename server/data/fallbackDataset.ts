import { DataProvenance, FundamentalMetrics, MacroIndicatorItem, PriceBar } from '../../shared/types.js';

/**
 * Deterministic, mathematically consistent 6-year daily market & macro fallback generator.
 * Used ONLY when live external APIs (Yahoo Finance / FRED) are unreachable or rate-limited.
 * Every record generated here is explicitly tagged `FALLBACK_SIMULATED` for full transparency.
 */

function seededRandom(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

interface SyntheticProfile {
  startPrice: number;
  annualDrift: number;
  annualVol: number;
  beta: number;
  divYield: number;
  pe: number | null;
  forwardPe: number | null;
  ps: number | null;
  pb: number | null;
  fcfYield: number | null;
  fcfGrowth: number | null;
  revGrowth: number | null;
  earnGrowth: number | null;
  de: number | null;
  roic: number | null;
  divGrowth5Y: number | null;
  revision3M: number | null;
  expenseRatio: number | null;
  marketCapB: number | null;
  collapseAtFraction?: number; // For survivorship-bias delisted controls
}

const PROFILES: Record<string, SyntheticProfile> = {
  SPY: { startPrice: 365, annualDrift: 0.115, annualVol: 0.16, beta: 1.0, divYield: 1.32, pe: 23.4, forwardPe: 20.8, ps: 2.9, pb: 4.5, fcfYield: 3.9, fcfGrowth: 8.5, revGrowth: 6.4, earnGrowth: 9.8, de: 0.85, roic: 15.2, divGrowth5Y: 6.2, revision3M: 1.4, expenseRatio: 0.09, marketCapB: 580 },
  VOO: { startPrice: 335, annualDrift: 0.116, annualVol: 0.16, beta: 1.0, divYield: 1.35, pe: 23.4, forwardPe: 20.8, ps: 2.9, pb: 4.5, fcfYield: 3.9, fcfGrowth: 8.5, revGrowth: 6.4, earnGrowth: 9.8, de: 0.85, roic: 15.2, divGrowth5Y: 6.3, revision3M: 1.4, expenseRatio: 0.03, marketCapB: 520 },
  QQQ: { startPrice: 300, annualDrift: 0.165, annualVol: 0.225, beta: 1.24, divYield: 0.58, pe: 31.2, forwardPe: 26.4, ps: 5.4, pb: 7.8, fcfYield: 3.4, fcfGrowth: 15.8, revGrowth: 12.1, earnGrowth: 17.5, de: 0.62, roic: 22.8, divGrowth5Y: 8.9, revision3M: 3.8, expenseRatio: 0.20, marketCapB: 310 },
  DIA: { startPrice: 298, annualDrift: 0.098, annualVol: 0.145, beta: 0.91, divYield: 1.85, pe: 21.1, forwardPe: 18.6, ps: 2.2, pb: 4.1, fcfYield: 4.4, fcfGrowth: 6.8, revGrowth: 5.2, earnGrowth: 7.9, de: 0.94, roic: 14.5, divGrowth5Y: 5.8, revision3M: 0.9, expenseRatio: 0.16, marketCapB: 38 },
  IWM: { startPrice: 185, annualDrift: 0.072, annualVol: 0.23, beta: 1.18, divYield: 1.42, pe: 17.8, forwardPe: 15.9, ps: 1.4, pb: 2.1, fcfYield: 3.2, fcfGrowth: 4.5, revGrowth: 5.8, earnGrowth: 6.1, de: 1.32, roic: 7.8, divGrowth5Y: 3.9, revision3M: -1.1, expenseRatio: 0.19, marketCapB: 72 },
  BND: { startPrice: 84, annualDrift: 0.022, annualVol: 0.062, beta: 0.12, divYield: 4.25, pe: null, forwardPe: null, ps: null, pb: null, fcfYield: null, fcfGrowth: null, revGrowth: null, earnGrowth: null, de: null, roic: null, divGrowth5Y: 2.1, revision3M: 0.2, expenseRatio: 0.03, marketCapB: 118 },
  SCHD: { startPrice: 63, annualDrift: 0.112, annualVol: 0.138, beta: 0.78, divYield: 3.48, pe: 16.4, forwardPe: 15.1, ps: 2.1, pb: 3.2, fcfYield: 5.8, fcfGrowth: 9.2, revGrowth: 5.9, earnGrowth: 8.6, de: 0.74, roic: 19.4, divGrowth5Y: 11.2, revision3M: 2.1, expenseRatio: 0.06, marketCapB: 64 },
  VTI: { startPrice: 192, annualDrift: 0.112, annualVol: 0.164, beta: 1.01, divYield: 1.38, pe: 22.8, forwardPe: 20.1, ps: 2.7, pb: 4.2, fcfYield: 3.9, fcfGrowth: 8.1, revGrowth: 6.3, earnGrowth: 9.2, de: 0.89, roic: 14.4, divGrowth5Y: 6.1, revision3M: 1.2, expenseRatio: 0.03, marketCapB: 440 },
  VUG: { startPrice: 245, annualDrift: 0.158, annualVol: 0.215, beta: 1.19, divYield: 0.54, pe: 33.4, forwardPe: 27.6, ps: 5.8, pb: 8.6, fcfYield: 3.2, fcfGrowth: 16.2, revGrowth: 12.8, earnGrowth: 18.4, de: 0.58, roic: 23.6, divGrowth5Y: 7.4, revision3M: 3.4, expenseRatio: 0.04, marketCapB: 148 },
  VTV: { startPrice: 118, annualDrift: 0.101, annualVol: 0.145, beta: 0.86, divYield: 2.38, pe: 16.9, forwardPe: 15.4, ps: 1.9, pb: 2.7, fcfYield: 5.2, fcfGrowth: 7.1, revGrowth: 4.8, earnGrowth: 7.4, de: 0.96, roic: 12.6, divGrowth5Y: 6.5, revision3M: 1.1, expenseRatio: 0.04, marketCapB: 126 },

  MSFT: { startPrice: 215, annualDrift: 0.185, annualVol: 0.24, beta: 1.12, divYield: 0.74, pe: 32.8, forwardPe: 27.9, ps: 11.4, pb: 10.8, fcfYield: 3.5, fcfGrowth: 18.4, revGrowth: 15.6, earnGrowth: 18.2, de: 0.31, roic: 29.4, divGrowth5Y: 10.2, revision3M: 4.6, expenseRatio: null, marketCapB: 3280 },
  AAPL: { startPrice: 124, annualDrift: 0.145, annualVol: 0.245, beta: 1.15, divYield: 0.48, pe: 31.5, forwardPe: 28.4, ps: 8.4, pb: 44.2, fcfYield: 3.4, fcfGrowth: 9.1, revGrowth: 5.8, earnGrowth: 10.4, de: 1.48, roic: 48.2, divGrowth5Y: 5.4, revision3M: 1.8, expenseRatio: null, marketCapB: 3420 },
  NVDA: { startPrice: 14, annualDrift: 0.42, annualVol: 0.47, beta: 1.72, divYield: 0.03, pe: 46.2, forwardPe: 31.8, ps: 24.5, pb: 41.0, fcfYield: 2.4, fcfGrowth: 58.0, revGrowth: 64.0, earnGrowth: 68.0, de: 0.18, roic: 56.5, divGrowth5Y: 14.0, revision3M: 9.4, expenseRatio: null, marketCapB: 3350 },
  GOOGL: { startPrice: 88, annualDrift: 0.168, annualVol: 0.265, beta: 1.09, divYield: 0.45, pe: 22.1, forwardPe: 19.2, ps: 6.2, pb: 6.8, fcfYield: 4.4, fcfGrowth: 17.2, revGrowth: 13.8, earnGrowth: 21.5, de: 0.09, roic: 27.8, divGrowth5Y: 5.0, revision3M: 4.1, expenseRatio: null, marketCapB: 2260 },
  AMZN: { startPrice: 158, annualDrift: 0.152, annualVol: 0.295, beta: 1.26, divYield: 0.0, pe: 39.4, forwardPe: 31.2, ps: 3.4, pb: 8.1, fcfYield: 3.1, fcfGrowth: 36.0, revGrowth: 11.4, earnGrowth: 34.2, de: 0.56, roic: 18.6, divGrowth5Y: 0.0, revision3M: 5.2, expenseRatio: null, marketCapB: 2180 },
  META: { startPrice: 268, annualDrift: 0.21, annualVol: 0.36, beta: 1.34, divYield: 0.34, pe: 25.4, forwardPe: 21.8, ps: 8.9, pb: 8.7, fcfYield: 4.1, fcfGrowth: 24.5, revGrowth: 18.8, earnGrowth: 26.4, de: 0.24, roic: 31.2, divGrowth5Y: 6.0, revision3M: 5.9, expenseRatio: null, marketCapB: 1540 },
  AVGO: { startPrice: 41, annualDrift: 0.285, annualVol: 0.33, beta: 1.32, divYield: 1.38, pe: 36.5, forwardPe: 26.8, ps: 14.2, pb: 11.4, fcfYield: 3.8, fcfGrowth: 22.8, revGrowth: 24.6, earnGrowth: 21.4, de: 0.98, roic: 24.1, divGrowth5Y: 14.2, revision3M: 6.3, expenseRatio: null, marketCapB: 840 },
  JPM: { startPrice: 118, annualDrift: 0.158, annualVol: 0.225, beta: 1.06, divYield: 2.25, pe: 12.6, forwardPe: 12.2, ps: 3.6, pb: 2.0, fcfYield: 6.9, fcfGrowth: 11.4, revGrowth: 9.2, earnGrowth: 12.5, de: 1.15, roic: 16.4, divGrowth5Y: 8.4, revision3M: 3.6, expenseRatio: null, marketCapB: 660 },
  'BRK-B': { startPrice: 228, annualDrift: 0.142, annualVol: 0.158, beta: 0.74, divYield: 0.0, pe: 19.4, forwardPe: 18.8, ps: 2.5, pb: 1.54, fcfYield: 5.4, fcfGrowth: 10.6, revGrowth: 7.4, earnGrowth: 11.8, de: 0.22, roic: 14.8, divGrowth5Y: 0.0, revision3M: 2.4, expenseRatio: null, marketCapB: 980 },
  LLY: { startPrice: 168, annualDrift: 0.295, annualVol: 0.29, beta: 0.62, divYield: 0.68, pe: 58.2, forwardPe: 36.4, ps: 18.4, pb: 48.0, fcfYield: 1.8, fcfGrowth: 29.4, revGrowth: 31.2, earnGrowth: 42.0, de: 1.72, roic: 28.4, divGrowth5Y: 15.1, revision3M: 5.4, expenseRatio: null, marketCapB: 790 },
  UNH: { startPrice: 342, annualDrift: 0.118, annualVol: 0.20, beta: 0.64, divYield: 1.52, pe: 20.6, forwardPe: 18.1, ps: 1.35, pb: 5.4, fcfYield: 5.1, fcfGrowth: 9.8, revGrowth: 8.6, earnGrowth: 11.2, de: 0.76, roic: 19.6, divGrowth5Y: 13.4, revision3M: 1.2, expenseRatio: null, marketCapB: 520 },
  V: { startPrice: 206, annualDrift: 0.132, annualVol: 0.195, beta: 0.88, divYield: 0.78, pe: 27.6, forwardPe: 24.1, ps: 15.8, pb: 14.2, fcfYield: 3.9, fcfGrowth: 12.6, revGrowth: 10.4, earnGrowth: 13.8, de: 0.52, roic: 33.5, divGrowth5Y: 15.8, revision3M: 2.9, expenseRatio: null, marketCapB: 590 },
  COST: { startPrice: 368, annualDrift: 0.184, annualVol: 0.205, beta: 0.81, divYield: 0.54, pe: 48.5, forwardPe: 43.2, ps: 1.55, pb: 16.4, fcfYield: 2.2, fcfGrowth: 12.4, revGrowth: 8.1, earnGrowth: 13.2, de: 0.34, roic: 26.8, divGrowth5Y: 12.6, revision3M: 2.7, expenseRatio: null, marketCapB: 395 },
  XOM: { startPrice: 44, annualDrift: 0.145, annualVol: 0.255, beta: 0.78, divYield: 3.35, pe: 13.4, forwardPe: 12.9, ps: 1.45, pb: 1.92, fcfYield: 7.4, fcfGrowth: 8.2, revGrowth: 4.5, earnGrowth: 7.4, de: 0.19, roic: 14.9, divGrowth5Y: 3.1, revision3M: 1.5, expenseRatio: null, marketCapB: 515 },
  CAT: { startPrice: 176, annualDrift: 0.162, annualVol: 0.26, beta: 1.12, divYield: 1.54, pe: 16.8, forwardPe: 15.9, ps: 2.75, pb: 9.2, fcfYield: 5.6, fcfGrowth: 12.1, revGrowth: 6.2, earnGrowth: 11.4, de: 1.85, roic: 21.2, divGrowth5Y: 8.1, revision3M: 2.5, expenseRatio: null, marketCapB: 186 },
  PG: { startPrice: 136, annualDrift: 0.088, annualVol: 0.148, beta: 0.48, divYield: 2.42, pe: 25.1, forwardPe: 23.4, ps: 4.6, pb: 7.8, fcfYield: 4.2, fcfGrowth: 6.4, revGrowth: 3.8, earnGrowth: 6.9, de: 0.68, roic: 18.8, divGrowth5Y: 6.1, revision3M: 0.8, expenseRatio: null, marketCapB: 392 },
  INTC: { startPrice: 49, annualDrift: -0.095, annualVol: 0.39, beta: 1.24, divYield: 0.0, pe: null, forwardPe: 34.5, ps: 2.1, pb: 1.15, fcfYield: -3.2, fcfGrowth: -24.0, revGrowth: -6.2, earnGrowth: -28.0, de: 0.49, roic: 1.4, divGrowth5Y: -18.0, revision3M: -11.5, expenseRatio: null, marketCapB: 105 },
  PFE: { startPrice: 36, annualDrift: -0.032, annualVol: 0.25, beta: 0.64, divYield: 5.95, pe: 14.2, forwardPe: 10.6, ps: 2.5, pb: 1.75, fcfYield: 6.2, fcfGrowth: -8.4, revGrowth: -4.1, earnGrowth: -7.5, de: 0.72, roic: 6.8, divGrowth5Y: 3.2, revision3M: -2.4, expenseRatio: null, marketCapB: 158 },

  VFIAX: { startPrice: 340, annualDrift: 0.116, annualVol: 0.16, beta: 1.0, divYield: 1.34, pe: 23.4, forwardPe: 20.8, ps: 2.9, pb: 4.5, fcfYield: 3.9, fcfGrowth: 8.5, revGrowth: 6.4, earnGrowth: 9.8, de: 0.85, roic: 15.2, divGrowth5Y: 6.2, revision3M: 1.4, expenseRatio: 0.04, marketCapB: 540 },
  FXAIX: { startPrice: 128, annualDrift: 0.117, annualVol: 0.16, beta: 1.0, divYield: 1.36, pe: 23.4, forwardPe: 20.8, ps: 2.9, pb: 4.5, fcfYield: 3.9, fcfGrowth: 8.5, revGrowth: 6.4, earnGrowth: 9.8, de: 0.85, roic: 15.2, divGrowth5Y: 6.3, revision3M: 1.4, expenseRatio: 0.015, marketCapB: 590 },
  VTSAX: { startPrice: 92, annualDrift: 0.112, annualVol: 0.164, beta: 1.01, divYield: 1.36, pe: 22.8, forwardPe: 20.1, ps: 2.7, pb: 4.2, fcfYield: 3.9, fcfGrowth: 8.1, revGrowth: 6.3, earnGrowth: 9.2, de: 0.89, roic: 14.4, divGrowth5Y: 6.1, revision3M: 1.2, expenseRatio: 0.04, marketCapB: 380 },
  FCNTX: { startPrice: 15.8, annualDrift: 0.148, annualVol: 0.188, beta: 1.06, divYield: 0.42, pe: 26.8, forwardPe: 23.1, ps: 4.4, pb: 6.1, fcfYield: 3.8, fcfGrowth: 14.2, revGrowth: 11.4, earnGrowth: 16.2, de: 0.48, roic: 24.4, divGrowth5Y: 7.2, revision3M: 3.9, expenseRatio: 0.39, marketCapB: 146 },
  DODGX: { startPrice: 192, annualDrift: 0.114, annualVol: 0.168, beta: 0.94, divYield: 1.72, pe: 14.8, forwardPe: 13.6, ps: 1.85, pb: 2.4, fcfYield: 5.9, fcfGrowth: 8.4, revGrowth: 5.6, earnGrowth: 9.4, de: 0.72, roic: 15.6, divGrowth5Y: 6.8, revision3M: 1.9, expenseRatio: 0.51, marketCapB: 108 },
  VWELX: { startPrice: 43, annualDrift: 0.086, annualVol: 0.108, beta: 0.65, divYield: 2.65, pe: 18.6, forwardPe: 16.9, ps: 2.3, pb: 3.3, fcfYield: 4.8, fcfGrowth: 7.2, revGrowth: 5.5, earnGrowth: 7.8, de: 0.65, roic: 15.1, divGrowth5Y: 5.4, revision3M: 1.1, expenseRatio: 0.26, marketCapB: 114 },

  // Sector ETFs
  XLK: { startPrice: 126, annualDrift: 0.182, annualVol: 0.23, beta: 1.22, divYield: 0.68, pe: 31.8, forwardPe: 27.1, ps: 6.8, pb: 9.2, fcfYield: 3.4, fcfGrowth: 16.2, revGrowth: 12.6, earnGrowth: 17.8, de: 0.52, roic: 26.4, divGrowth5Y: 9.2, revision3M: 3.8, expenseRatio: 0.09, marketCapB: 72 },
  XLV: { startPrice: 111, annualDrift: 0.095, annualVol: 0.152, beta: 0.68, divYield: 1.56, pe: 21.8, forwardPe: 18.9, ps: 2.1, pb: 4.6, fcfYield: 4.6, fcfGrowth: 8.8, revGrowth: 7.4, earnGrowth: 10.2, de: 0.78, roic: 16.2, divGrowth5Y: 7.8, revision3M: 1.4, expenseRatio: 0.09, marketCapB: 42 },
  XLF: { startPrice: 29, annualDrift: 0.128, annualVol: 0.205, beta: 1.05, divYield: 1.62, pe: 16.2, forwardPe: 14.9, ps: 2.8, pb: 2.1, fcfYield: 6.1, fcfGrowth: 9.6, revGrowth: 7.1, earnGrowth: 10.8, de: 1.12, roic: 14.1, divGrowth5Y: 7.4, revision3M: 2.8, expenseRatio: 0.09, marketCapB: 48 },
  XLY: { startPrice: 158, annualDrift: 0.118, annualVol: 0.235, beta: 1.21, divYield: 0.82, pe: 26.4, forwardPe: 23.2, ps: 2.6, pb: 7.8, fcfYield: 3.7, fcfGrowth: 13.2, revGrowth: 8.6, earnGrowth: 14.8, de: 0.92, roic: 19.2, divGrowth5Y: 6.8, revision3M: 2.1, expenseRatio: 0.09, marketCapB: 22 },
  XLP: { startPrice: 66, annualDrift: 0.072, annualVol: 0.132, beta: 0.56, divYield: 2.68, pe: 22.1, forwardPe: 20.5, ps: 1.7, pb: 5.8, fcfYield: 4.7, fcfGrowth: 5.4, revGrowth: 4.2, earnGrowth: 5.9, de: 0.88, roic: 15.8, divGrowth5Y: 5.6, revision3M: 0.4, expenseRatio: 0.09, marketCapB: 17 },
  XLE: { startPrice: 39, annualDrift: 0.148, annualVol: 0.285, beta: 0.85, divYield: 3.24, pe: 13.8, forwardPe: 13.2, ps: 1.3, pb: 2.1, fcfYield: 7.8, fcfGrowth: 7.2, revGrowth: 4.1, earnGrowth: 6.8, de: 0.34, roic: 14.4, divGrowth5Y: 6.2, revision3M: 1.2, expenseRatio: 0.09, marketCapB: 36 },
  XLI: { startPrice: 87, annualDrift: 0.132, annualVol: 0.192, beta: 1.08, divYield: 1.44, pe: 22.4, forwardPe: 20.1, ps: 2.4, pb: 5.4, fcfYield: 4.5, fcfGrowth: 10.4, revGrowth: 6.8, earnGrowth: 11.2, de: 1.05, roic: 17.5, divGrowth5Y: 7.5, revision3M: 2.4, expenseRatio: 0.09, marketCapB: 21 },
  XLC: { startPrice: 66, annualDrift: 0.138, annualVol: 0.228, beta: 1.12, divYield: 0.94, pe: 20.4, forwardPe: 18.2, ps: 3.4, pb: 4.3, fcfYield: 4.8, fcfGrowth: 15.4, revGrowth: 10.6, earnGrowth: 17.2, de: 0.64, roic: 20.8, divGrowth5Y: 5.2, revision3M: 3.5, expenseRatio: 0.09, marketCapB: 19 },
  XLU: { startPrice: 62, annualDrift: 0.082, annualVol: 0.168, beta: 0.54, divYield: 3.12, pe: 19.6, forwardPe: 18.1, ps: 2.5, pb: 2.2, fcfYield: 3.1, fcfGrowth: 4.8, revGrowth: 5.4, earnGrowth: 6.5, de: 1.46, roic: 7.4, divGrowth5Y: 4.2, revision3M: 1.6, expenseRatio: 0.09, marketCapB: 18 },
  XLRE: { startPrice: 36, annualDrift: 0.056, annualVol: 0.198, beta: 0.82, divYield: 3.42, pe: 34.2, forwardPe: 29.8, ps: 5.8, pb: 2.8, fcfYield: 4.2, fcfGrowth: 3.4, revGrowth: 4.5, earnGrowth: 4.2, de: 1.38, roic: 6.1, divGrowth5Y: 3.5, revision3M: 0.1, expenseRatio: 0.09, marketCapB: 7 },
  XLB: { startPrice: 71, annualDrift: 0.088, annualVol: 0.205, beta: 1.06, divYield: 1.92, pe: 20.8, forwardPe: 18.8, ps: 2.2, pb: 3.1, fcfYield: 4.4, fcfGrowth: 5.8, revGrowth: 3.9, earnGrowth: 6.4, de: 0.74, roic: 11.4, divGrowth5Y: 5.8, revision3M: 0.5, expenseRatio: 0.09, marketCapB: 6 },

  // Survivorship-bias control cohort (historical failures)
  SIVB_DELIST: { startPrice: 360, annualDrift: 0.04, annualVol: 0.42, beta: 1.35, divYield: 0.0, pe: 12.1, forwardPe: 11.4, ps: 2.8, pb: 1.3, fcfYield: 2.1, fcfGrowth: -18.0, revGrowth: -12.0, earnGrowth: -22.0, de: 2.8, roic: 4.2, divGrowth5Y: 0.0, revision3M: -18.0, expenseRatio: null, marketCapB: 16, collapseAtFraction: 0.52 },
  FRC_DELIST: { startPrice: 145, annualDrift: 0.02, annualVol: 0.38, beta: 1.25, divYield: 0.7, pe: 14.5, forwardPe: 13.8, ps: 3.4, pb: 1.5, fcfYield: 1.8, fcfGrowth: -15.0, revGrowth: -9.5, earnGrowth: -19.0, de: 3.1, roic: 3.8, divGrowth5Y: 2.0, revision3M: -15.0, expenseRatio: null, marketCapB: 22, collapseAtFraction: 0.55 },
  BBBY_DELIST: { startPrice: 24, annualDrift: -0.25, annualVol: 0.65, beta: 1.55, divYield: 0.0, pe: null, forwardPe: null, ps: 0.3, pb: 0.8, fcfYield: -14.0, fcfGrowth: -45.0, revGrowth: -28.0, earnGrowth: -55.0, de: 4.2, roic: -12.0, divGrowth5Y: -30.0, revision3M: -32.0, expenseRatio: null, marketCapB: 1.4, collapseAtFraction: 0.54 },
};

// Shared market factor returns across 1,500 trading days (~6 years) with realistic bull/bear/vol regimes
let cachedDates: string[] | null = null;
let cachedMarketReturns: number[] | null = null;

function getTradingCalendar(): { dates: string[]; marketReturns: number[] } {
  if (cachedDates && cachedMarketReturns) {
    return { dates: cachedDates, marketReturns: cachedMarketReturns };
  }

  const dates: string[] = [];
  const end = new Date();
  const cursor = new Date(end);
  cursor.setFullYear(cursor.getFullYear() - 6);

  while (cursor <= end) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  const rng = seededRandom('MARKET_FACTOR_GLOBAL_2020_2026');
  const marketReturns: number[] = [];
  const n = dates.length;

  for (let i = 0; i < n; i++) {
    const frac = i / n;
    // Inject realistic multi-regime cycle:
    // 0.00-0.25: Post-stimulus Bull
    // 0.25-0.42: Inflation Rate-Hike Bear Market (-24% drawdown)
    // 0.42-0.55: High-Vol Transition / Regional Bank Stress
    // 0.55-0.82: AI & Soft-Landing Bull
    // 0.82-0.90: Volatility Pullback / Correction
    // 0.90-1.00: Constructive Expansion
    let dailyDrift = 0.00042;
    let dailyVol = 0.0092;
    if (frac >= 0.25 && frac < 0.42) {
      dailyDrift = -0.00095;
      dailyVol = 0.0155;
    } else if (frac >= 0.42 && frac < 0.55) {
      dailyDrift = 0.00025;
      dailyVol = 0.0135;
    } else if (frac >= 0.55 && frac < 0.82) {
      dailyDrift = 0.00068;
      dailyVol = 0.0085;
    } else if (frac >= 0.82 && frac < 0.90) {
      dailyDrift = -0.00035;
      dailyVol = 0.0142;
    } else if (frac >= 0.90) {
      dailyDrift = 0.00052;
      dailyVol = 0.0095;
    }

    const r = dailyDrift + dailyVol * gaussian(rng);
    marketReturns.push(r);
  }

  cachedDates = dates;
  cachedMarketReturns = marketReturns;
  return { dates, marketReturns };
}

export function generateFallbackPrices(ticker: string): { bars: PriceBar[]; provenance: DataProvenance } {
  const upper = ticker.toUpperCase();
  const profile = PROFILES[upper] ?? {
    startPrice: 75,
    annualDrift: 0.095,
    annualVol: 0.24,
    beta: 1.05,
    divYield: 1.1,
    pe: 21.0,
    forwardPe: 19.0,
    ps: 2.8,
    pb: 3.4,
    fcfYield: 4.1,
    fcfGrowth: 7.5,
    revGrowth: 6.5,
    earnGrowth: 8.2,
    de: 0.78,
    roic: 14.0,
    divGrowth5Y: 5.0,
    revision3M: 0.6,
    expenseRatio: null,
    marketCapB: 45,
  };

  const { dates, marketReturns } = getTradingCalendar();
  const rng = seededRandom(`ASSET_${upper}_SERIES`);
  const bars: PriceBar[] = [];

  let price = profile.startPrice;
  let adjPrice = profile.startPrice;
  const idioVol = Math.sqrt(Math.max(0.00001, (profile.annualVol ** 2) / 252 - (profile.beta ** 2) * (0.16 ** 2) / 252));
  const dailyAlpha = (profile.annualDrift - profile.beta * 0.105) / 252;
  const dailyDivRate = profile.divYield / 100 / 252;

  for (let i = 0; i < dates.length; i++) {
    const frac = i / dates.length;
    let totalRet = profile.beta * marketReturns[i] + dailyAlpha + idioVol * gaussian(rng);

    // Add persistent fundamental momentum waves so cross-sectional indicators exhibit realistic empirical IC
    const wave = Math.sin(frac * Math.PI * 5 + upper.charCodeAt(0)) * 0.00025;
    totalRet += wave;

    if (profile.collapseAtFraction && frac >= profile.collapseAtFraction) {
      if (frac < profile.collapseAtFraction + 0.025) {
        totalRet = -0.14 - Math.abs(gaussian(rng)) * 0.08;
      } else {
        totalRet = -0.02;
      }
    }

    totalRet = Math.max(-0.45, Math.min(0.28, totalRet));
    const priceRet = totalRet - dailyDivRate;
    const prevClose = price;
    price = Math.max(0.15, price * (1 + priceRet));
    adjPrice = Math.max(0.15, adjPrice * (1 + totalRet));

    const intradaySpread = Math.max(0.003, Math.abs(totalRet) * 0.8 + 0.006);
    const high = Math.max(prevClose, price) * (1 + intradaySpread * 0.45);
    const low = Math.min(prevClose, price) * (1 - intradaySpread * 0.45);
    const dividend = i > 0 && i % 63 === 0 && profile.divYield > 0 ? Number(((price * profile.divYield) / 100 / 4).toFixed(4)) : 0;

    bars.push({
      date: dates[i],
      open: Number(prevClose.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(Math.max(0.1, low).toFixed(2)),
      close: Number(price.toFixed(2)),
      adjClose: Number(adjPrice.toFixed(2)),
      volume: Math.round((4_000_000 + rng() * 18_000_000) * (1 + Math.abs(totalRet) * 15)),
      dividend,
      splitRatio: 1,
    });
  }

  // Normalize adjClose so latest bar adjClose equals latest bar close (standard Yahoo convention)
  const latest = bars[bars.length - 1];
  const scale = latest.close / latest.adjClose;
  for (const b of bars) {
    b.adjClose = Number((b.adjClose * scale).toFixed(4));
  }

  return {
    bars,
    provenance: {
      source: 'Offline Fallback Historical Model',
      freshness: 'FALLBACK_SIMULATED',
      fetchedAt: new Date().toISOString(),
      asOfDate: latest.date,
      corporateActionsAdjusted: true,
      notes: 'Live API unreachable or cached fallback active; modeled multi-regime series used for continuity.',
    },
  };
}

export function generateFallbackFundamentals(ticker: string): FundamentalMetrics {
  const upper = ticker.toUpperCase();
  const p = PROFILES[upper] ?? {
    startPrice: 75,
    annualDrift: 0.095,
    annualVol: 0.24,
    beta: 1.05,
    divYield: 1.1,
    pe: 21.0,
    forwardPe: 19.0,
    ps: 2.8,
    pb: 3.4,
    fcfYield: 4.1,
    fcfGrowth: 7.5,
    revGrowth: 6.5,
    earnGrowth: 8.2,
    de: 0.78,
    roic: 14.0,
    divGrowth5Y: 5.0,
    revision3M: 0.6,
    expenseRatio: null,
    marketCapB: 45,
  };

  const now = new Date().toISOString();
  return {
    asOfDate: now.slice(0, 10),
    peRatio: p.pe,
    forwardPe: p.forwardPe,
    priceToSales: p.ps,
    priceToBook: p.pb,
    fcfYield: p.fcfYield,
    fcfGrowthYoY: p.fcfGrowth,
    revenueGrowthYoY: p.revGrowth,
    earningsGrowthYoY: p.earnGrowth,
    debtToEquity: p.de,
    roic: p.roic,
    dividendYield: p.divYield,
    dividendGrowth5Y: p.divGrowth5Y,
    analystRevision3M: p.revision3M,
    expenseRatio: p.expenseRatio,
    marketCapBillions: p.marketCapB,
    beta: p.beta,
    provenance: {
      source: 'Offline Fundamental Reference Dataset',
      freshness: 'FALLBACK_SIMULATED',
      fetchedAt: now,
      asOfDate: now.slice(0, 10),
      corporateActionsAdjusted: true,
      notes: 'Used when live fundamental endpoints are unavailable or rate-limited.',
    },
  };
}

export function generateFallbackMacroIndicators(): MacroIndicatorItem[] {
  const now = new Date();
  const months: string[] = [];
  for (let i = 35; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(d.toISOString().slice(0, 10));
  }

  const makeSeries = (values: number[]) =>
    months.map((date, idx) => ({
      date,
      value: values[Math.min(idx, values.length - 1)],
    }));

  const fedVals = [5.33, 5.33, 5.33, 5.33, 5.33, 5.33, 5.33, 5.33, 5.33, 5.13, 4.83, 4.64, 4.48, 4.33, 4.33, 4.33, 4.33, 4.18, 4.08, 3.92, 3.83, 3.83, 3.75, 3.75, 3.65, 3.58, 3.58, 3.50, 3.50, 3.50, 3.45, 3.45, 3.40, 3.38, 3.35, 3.35];
  const dgs10Vals = [4.22, 4.10, 4.25, 4.38, 4.52, 4.41, 4.28, 3.95, 3.79, 4.12, 4.36, 4.44, 4.58, 4.48, 4.32, 4.25, 4.31, 4.19, 4.12, 4.05, 4.16, 4.22, 4.18, 4.09, 4.04, 3.98, 4.05, 4.11, 4.08, 4.02, 3.99, 4.04, 4.08, 4.03, 3.98, 4.01];
  const dgs2Vals = [4.62, 4.45, 4.64, 4.78, 4.89, 4.75, 4.48, 3.98, 3.65, 3.96, 4.25, 4.28, 4.32, 4.22, 4.02, 3.92, 3.88, 3.79, 3.72, 3.65, 3.68, 3.64, 3.58, 3.52, 3.48, 3.44, 3.49, 3.52, 3.48, 3.45, 3.42, 3.46, 3.49, 3.44, 3.41, 3.42];
  const cpiVals = [3.4, 3.2, 3.5, 3.4, 3.3, 3.0, 2.9, 2.5, 2.4, 2.6, 2.7, 2.9, 2.8, 2.7, 2.6, 2.5, 2.5, 2.4, 2.5, 2.4, 2.3, 2.4, 2.5, 2.4, 2.3, 2.3, 2.4, 2.3, 2.2, 2.3, 2.4, 2.3, 2.2, 2.3, 2.2, 2.3];
  const unrateVals = [3.7, 3.9, 3.8, 3.9, 4.0, 4.1, 4.3, 4.2, 4.1, 4.1, 4.2, 4.1, 4.0, 4.1, 4.2, 4.1, 4.2, 4.2, 4.1, 4.1, 4.0, 4.1, 4.2, 4.1, 4.1, 4.0, 4.0, 4.1, 4.1, 4.0, 4.0, 4.1, 4.0, 4.0, 4.1, 4.0];
  const hyVals = [3.82, 3.56, 3.38, 3.45, 3.22, 3.31, 3.44, 3.68, 3.42, 3.15, 2.98, 3.04, 2.95, 3.12, 3.35, 3.48, 3.32, 3.25, 3.18, 3.29, 3.41, 3.34, 3.22, 3.15, 3.12, 3.08, 3.16, 3.24, 3.19, 3.14, 3.11, 3.18, 3.22, 3.15, 3.12, 3.16];
  const vixVals = [13.8, 14.2, 13.5, 16.4, 13.1, 12.8, 16.5, 18.2, 16.9, 19.4, 15.2, 17.1, 16.4, 15.8, 17.6, 19.2, 16.8, 15.4, 14.9, 15.8, 17.2, 16.1, 15.3, 14.8, 14.4, 15.1, 16.2, 15.5, 14.7, 14.2, 15.0, 15.6, 14.9, 14.5, 14.8, 15.2];
  const spreadVals = dgs10Vals.map((v, i) => Number((v - dgs2Vals[i]).toFixed(2)));

  const fetchedAt = now.toISOString();
  const asOfDate = months[months.length - 1];
  const prov: DataProvenance = {
    source: 'Offline Macro Fallback Dataset',
    freshness: 'FALLBACK_SIMULATED',
    fetchedAt,
    asOfDate,
    corporateActionsAdjusted: true,
    notes: 'FRED live macro endpoints unavailable; displaying calibrated fallback series.',
  };

  return [
    {
      id: 'FEDFUNDS',
      name: 'Federal Funds Rate',
      value: fedVals[fedVals.length - 1],
      previousValue: fedVals[fedVals.length - 2],
      change: Number((fedVals[fedVals.length - 1] - fedVals[fedVals.length - 2]).toFixed(2)),
      unit: '%',
      signal: 'NEUTRAL',
      description: 'Effective US central bank policy rate governing risk-free yields and equity discount rates.',
      history: makeSeries(fedVals),
      provenance: prov,
    },
    {
      id: 'DGS10',
      name: '10-Year Treasury Yield',
      value: dgs10Vals[dgs10Vals.length - 1],
      previousValue: dgs10Vals[dgs10Vals.length - 2],
      change: Number((dgs10Vals[dgs10Vals.length - 1] - dgs10Vals[dgs10Vals.length - 2]).toFixed(2)),
      unit: '%',
      signal: 'BULLISH',
      description: 'Long-term sovereign benchmark yield used to price growth stock duration and credit.',
      history: makeSeries(dgs10Vals),
      provenance: prov,
    },
    {
      id: 'T10Y2Y',
      name: '10Y–2Y Yield Curve Spread',
      value: spreadVals[spreadVals.length - 1],
      previousValue: spreadVals[spreadVals.length - 2],
      change: Number((spreadVals[spreadVals.length - 1] - spreadVals[spreadVals.length - 2]).toFixed(2)),
      unit: '%',
      signal: 'BULLISH',
      description: 'Slope of US Treasury yield curve; positive un-inverted curve supports credit expansion.',
      history: makeSeries(spreadVals),
      provenance: prov,
    },
    {
      id: 'CPI_YOY',
      name: 'US Inflation (CPI YoY)',
      value: cpiVals[cpiVals.length - 1],
      previousValue: cpiVals[cpiVals.length - 2],
      change: Number((cpiVals[cpiVals.length - 1] - cpiVals[cpiVals.length - 2]).toFixed(2)),
      unit: '%',
      signal: 'BULLISH',
      description: 'Headline Consumer Price Index year-over-year change tracking purchasing power and Fed policy pressure.',
      history: makeSeries(cpiVals),
      provenance: prov,
    },
    {
      id: 'UNRATE',
      name: 'US Unemployment Rate',
      value: unrateVals[unrateVals.length - 1],
      previousValue: unrateVals[unrateVals.length - 2],
      change: Number((unrateVals[unrateVals.length - 1] - unrateVals[unrateVals.length - 2]).toFixed(2)),
      unit: '%',
      signal: 'BULLISH',
      description: 'Civilian labor force unemployment rate; steady low readings support consumer earnings resilience.',
      history: makeSeries(unrateVals),
      provenance: prov,
    },
    {
      id: 'HY_SPREAD',
      name: 'High-Yield Credit Spread',
      value: hyVals[hyVals.length - 1],
      previousValue: hyVals[hyVals.length - 2],
      change: Number((hyVals[hyVals.length - 1] - hyVals[hyVals.length - 2]).toFixed(2)),
      unit: '%',
      signal: 'BULLISH',
      description: 'ICE BofA US High Yield OAS over Treasuries; tight spreads indicate healthy corporate credit access.',
      history: makeSeries(hyVals),
      provenance: prov,
    },
    {
      id: 'VIX',
      name: 'CBOE Volatility Index (VIX)',
      value: vixVals[vixVals.length - 1],
      previousValue: vixVals[vixVals.length - 2],
      change: Number((vixVals[vixVals.length - 1] - vixVals[vixVals.length - 2]).toFixed(2)),
      unit: 'pts',
      signal: 'BULLISH',
      description: '30-day implied S&P 500 volatility; gauges options market fear and near-term downside tail risk.',
      history: makeSeries(vixVals),
      provenance: prov,
    },
  ];
}
