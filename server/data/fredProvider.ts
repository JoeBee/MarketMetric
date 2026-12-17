import { MacroIndicatorItem } from '../../shared/types.js';

interface FredSeriesDef {
  id: string;
  fredCode: string;
  name: string;
  unit: string;
  description: string;
  transform?: 'YOY_PCT';
  evaluateSignal: (val: number, prev: number) => MacroIndicatorItem['signal'];
}

const FRED_SERIES: FredSeriesDef[] = [
  {
    id: 'FEDFUNDS',
    fredCode: 'FEDFUNDS',
    name: 'Federal Funds Rate',
    unit: '%',
    description: 'Effective US central bank policy rate governing risk-free yields and equity discount rates.',
    evaluateSignal: (v, p) => (v < p - 0.1 ? 'BULLISH' : v > 5.25 ? 'CAUTIOUS' : 'NEUTRAL'),
  },
  {
    id: 'DGS10',
    fredCode: 'DGS10',
    name: '10-Year Treasury Yield',
    unit: '%',
    description: 'Long-term sovereign benchmark yield used to price growth stock duration and credit.',
    evaluateSignal: (v) => (v < 4.3 ? 'BULLISH' : v > 5.0 ? 'BEARISH' : 'NEUTRAL'),
  },
  {
    id: 'DGS2',
    fredCode: 'DGS2',
    name: '2-Year Treasury Yield',
    unit: '%',
    description: 'Policy-sensitive short-term rate capturing market expectations for Federal Reserve rate path.',
    evaluateSignal: (v, p) => (v < p ? 'BULLISH' : v > 5.0 ? 'CAUTIOUS' : 'NEUTRAL'),
  },
  {
    id: 'CPI_YOY',
    fredCode: 'CPIAUCSL',
    name: 'US Inflation (CPI YoY)',
    unit: '%',
    transform: 'YOY_PCT',
    description: 'Headline Consumer Price Index year-over-year change tracking purchasing power and Fed policy pressure.',
    evaluateSignal: (v) => (v <= 2.7 ? 'BULLISH' : v <= 3.6 ? 'NEUTRAL' : v <= 5.0 ? 'CAUTIOUS' : 'BEARISH'),
  },
  {
    id: 'UNRATE',
    fredCode: 'UNRATE',
    name: 'US Unemployment Rate',
    unit: '%',
    description: 'Civilian labor force unemployment rate; rapid increases (>0.5% Sahm threshold) warn of recession.',
    evaluateSignal: (v, p) => (v - p > 0.35 ? 'BEARISH' : v < 4.4 ? 'BULLISH' : 'NEUTRAL'),
  },
  {
    id: 'HY_SPREAD',
    fredCode: 'BAMLH0A0HYM2',
    name: 'High-Yield Credit Spread',
    unit: '%',
    description: 'ICE BofA US High Yield OAS over Treasuries; widens sharply before equity bear markets.',
    evaluateSignal: (v) => (v < 3.8 ? 'BULLISH' : v < 5.0 ? 'NEUTRAL' : v < 6.5 ? 'CAUTIOUS' : 'BEARISH'),
  },
  {
    id: 'VIX',
    fredCode: 'VIXCLS',
    name: 'CBOE Volatility Index (VIX)',
    unit: 'pts',
    description: '30-day implied S&P 500 volatility; gauges options market fear and near-term downside tail risk.',
    evaluateSignal: (v) => (v < 16 ? 'BULLISH' : v < 22 ? 'NEUTRAL' : v < 30 ? 'CAUTIOUS' : 'BEARISH'),
  },
];

async function fetchFredSeriesPoints(
  fredCode: string,
  apiKey?: string
): Promise<Array<{ date: string; value: number }> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    if (apiKey && apiKey.trim().length > 8) {
      const start = new Date();
      start.setFullYear(start.getFullYear() - 6);
      const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(
        fredCode
      )}&api_key=${encodeURIComponent(apiKey.trim())}&file_type=json&observation_start=${start
        .toISOString()
        .slice(0, 10)}`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        observations?: Array<{ date: string; value: string }>;
      };
      return (json.observations ?? [])
        .map((o) => ({ date: o.date, value: Number(o.value) }))
        .filter((o) => Number.isFinite(o.value));
    }

    // Public FRED CSV endpoint (no API key required)
    const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(fredCode)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'MarketMetric/1.0' },
    });
    if (!res.ok) return null;
    const text = await res.text();
    const lines = text.trim().split('\n').slice(1);
    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - 6);
    const cutoffStr = cutoff.toISOString().slice(0, 10);

    const points: Array<{ date: string; value: number }> = [];
    for (const line of lines) {
      const [date, rawVal] = line.trim().split(',');
      if (!date || date < cutoffStr || !rawVal || rawVal === '.') continue;
      const val = Number(rawVal);
      if (Number.isFinite(val)) {
        points.push({ date, value: val });
      }
    }
    return points.length > 0 ? points : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function downsampleHistory(points: Array<{ date: string; value: number }>, maxPoints = 72) {
  if (points.length <= maxPoints) return points;
  const step = Math.ceil(points.length / maxPoints);
  const result: Array<{ date: string; value: number }> = [];
  for (let i = 0; i < points.length; i += step) {
    result.push(points[i]);
  }
  const last = points[points.length - 1];
  if (result[result.length - 1]?.date !== last.date) {
    result.push(last);
  }
  return result;
}

export async function fetchFredMacroIndicators(apiKey?: string): Promise<MacroIndicatorItem[] | null> {
  const fetchedAt = new Date().toISOString();
  const rawResults = await Promise.all(
    FRED_SERIES.map(async (def) => {
      const pts = await fetchFredSeriesPoints(def.fredCode, apiKey);
      return { def, pts };
    })
  );

  const succeeded = rawResults.filter((r) => r.pts && r.pts.length >= 13);
  if (succeeded.length < 3) return null;

  const items: MacroIndicatorItem[] = [];
  let dgs10Series: Array<{ date: string; value: number }> | null = null;
  let dgs2Series: Array<{ date: string; value: number }> | null = null;

  for (const { def, pts } of succeeded) {
    if (!pts) continue;
    let series = pts;
    if (def.transform === 'YOY_PCT') {
      const yoy: Array<{ date: string; value: number }> = [];
      for (let i = 12; i < pts.length; i++) {
        const prev12 = pts[i - 12].value;
        if (prev12 > 0) {
          yoy.push({
            date: pts[i].date,
            value: Number((((pts[i].value - prev12) / prev12) * 100).toFixed(2)),
          });
        }
      }
      series = yoy;
    }

    if (series.length < 2) continue;
    if (def.id === 'DGS10') dgs10Series = series;
    if (def.id === 'DGS2') dgs2Series = series;

    const latest = series[series.length - 1];
    const prev = series[Math.max(0, series.length - 2)];
    items.push({
      id: def.id,
      name: def.name,
      value: Number(latest.value.toFixed(2)),
      previousValue: Number(prev.value.toFixed(2)),
      change: Number((latest.value - prev.value).toFixed(2)),
      unit: def.unit,
      signal: def.evaluateSignal(latest.value, prev.value),
      description: def.description,
      history: downsampleHistory(series),
      provenance: {
        source: apiKey ? 'FRED API (St. Louis Fed)' : 'FRED Public CSV (St. Louis Fed)',
        freshness: 'HISTORICAL',
        fetchedAt,
        asOfDate: latest.date,
        corporateActionsAdjusted: true,
        notes: `Official Federal Reserve Economic Data series ${def.fredCode}.`,
      },
    });
  }

  // Derive 10Y-2Y Yield Curve Spread
  if (dgs10Series && dgs2Series) {
    const map2 = new Map(dgs2Series.map((p) => [p.date, p.value]));
    const spreadSeries = dgs10Series
      .filter((p) => map2.has(p.date))
      .map((p) => ({
        date: p.date,
        value: Number((p.value - map2.get(p.date)!).toFixed(2)),
      }));
    if (spreadSeries.length >= 2) {
      const latest = spreadSeries[spreadSeries.length - 1];
      const prev = spreadSeries[spreadSeries.length - 2];
      items.push({
        id: 'T10Y2Y',
        name: '10Y–2Y Yield Curve Spread',
        value: latest.value,
        previousValue: prev.value,
        change: Number((latest.value - prev.value).toFixed(2)),
        unit: '%',
        signal: latest.value > 0.2 ? 'BULLISH' : latest.value >= 0 ? 'NEUTRAL' : 'CAUTIOUS',
        description: 'Slope of US Treasury yield curve; sustained inversion historically precedes economic slowdowns.',
        history: downsampleHistory(spreadSeries),
        provenance: {
          source: 'FRED Derived (DGS10 - DGS2)',
          freshness: 'HISTORICAL',
          fetchedAt,
          asOfDate: latest.date,
          corporateActionsAdjusted: true,
        },
      });
    }
  }

  return items;
}
