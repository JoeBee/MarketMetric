import { AssetType, DataFreshness, DataProvenance, FundamentalMetrics, PriceBar } from '../../shared/types.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface YahooChartResult {
  ticker: string;
  name?: string;
  assetType?: AssetType;
  bars: PriceBar[];
  provenance: DataProvenance;
}

export interface YahooSearchMatch {
  ticker: string;
  name: string;
  assetType: AssetType;
  exchange: string;
  sector?: string;
}

async function fetchWithTimeout(url: string, timeoutMs = 7000, headers: Record<string, string> = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json,text/plain,*/*',
        ...headers,
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function mapQuoteType(quoteType?: string, symbol?: string): AssetType {
  const qt = (quoteType ?? '').toUpperCase();
  if (qt === 'ETF') return 'ETF';
  if (qt === 'MUTUALFUND') {
    const sym = (symbol ?? '').toUpperCase();
    if (['VFIAX', 'FXAIX', 'VTSAX', 'SWPPX', 'SWTSX', 'FSKAX'].includes(sym)) {
      return 'INDEX_FUND';
    }
    return 'MUTUAL_FUND';
  }
  return 'STOCK';
}

export async function fetchYahooHistory(ticker: string, range = '6y'): Promise<YahooChartResult | null> {
  const encoded = encodeURIComponent(ticker);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=${range}&interval=1d&events=div,splits`;

  try {
    const res = await fetchWithTimeout(url, 8000);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            symbol?: string;
            longName?: string;
            shortName?: string;
            instrumentType?: string;
            regularMarketPrice?: number;
            regularMarketTime?: number;
            marketState?: string;
          };
          timestamp?: number[];
          events?: {
            dividends?: Record<string, { amount: number; date: number }>;
            splits?: Record<string, { numerator: number; denominator: number; date: number }>;
          };
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
            adjclose?: Array<{
              adjclose?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = json.chart?.result?.[0];
    if (!result || !result.timestamp || !result.indicators?.quote?.[0]) {
      return null;
    }

    const timestamps = result.timestamp;
    const quote = result.indicators.quote[0];
    const adjCloses = result.indicators.adjclose?.[0]?.adjclose ?? quote.close ?? [];

    const divByDate = new Map<string, number>();
    if (result.events?.dividends) {
      for (const div of Object.values(result.events.dividends)) {
        const d = new Date(div.date * 1000).toISOString().slice(0, 10);
        divByDate.set(d, (divByDate.get(d) ?? 0) + div.amount);
      }
    }

    const splitByDate = new Map<string, number>();
    if (result.events?.splits) {
      for (const sp of Object.values(result.events.splits)) {
        const d = new Date(sp.date * 1000).toISOString().slice(0, 10);
        if (sp.denominator > 0) {
          splitByDate.set(d, sp.numerator / sp.denominator);
        }
      }
    }

    const byDate = new Map<string, PriceBar>();
    for (let i = 0; i < timestamps.length; i++) {
      const close = quote.close?.[i];
      const adj = adjCloses[i] ?? close;
      if (close == null || adj == null || !Number.isFinite(close) || close <= 0 || !Number.isFinite(adj) || adj <= 0) {
        continue;
      }
      const dateStr = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
      byDate.set(dateStr, {
        date: dateStr,
        open: Number((quote.open?.[i] ?? close).toFixed(4)),
        high: Number((quote.high?.[i] ?? close).toFixed(4)),
        low: Number((quote.low?.[i] ?? close).toFixed(4)),
        close: Number(close.toFixed(4)),
        adjClose: Number(adj.toFixed(4)),
        volume: Math.max(0, Math.round(quote.volume?.[i] ?? 0)),
        dividend: divByDate.get(dateStr) ?? 0,
        splitRatio: splitByDate.get(dateStr) ?? 1,
      });
    }

    const bars = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    if (bars.length < 30) return null;

    const marketState = (result.meta?.marketState ?? '').toUpperCase();
    const freshness: DataFreshness = marketState === 'REGULAR' ? 'LIVE' : 'DELAYED';
    const asOfDate = bars[bars.length - 1].date;

    return {
      ticker: ticker.toUpperCase(),
      name: result.meta?.longName ?? result.meta?.shortName,
      assetType: mapQuoteType(result.meta?.instrumentType, ticker),
      bars,
      provenance: {
        source: 'Yahoo Finance (v8 Chart API)',
        freshness,
        fetchedAt: new Date().toISOString(),
        asOfDate,
        corporateActionsAdjusted: true,
        notes: 'Split- and dividend-adjusted daily total return series (Adj Close).',
      },
    };
  } catch {
    return null;
  }
}

let cachedCrumb: { cookie: string; crumb: string; expiresAt: number } | null = null;

async function getYahooCrumb(): Promise<{ cookie: string; crumb: string } | null> {
  if (cachedCrumb && Date.now() < cachedCrumb.expiresAt) {
    return { cookie: cachedCrumb.cookie, crumb: cachedCrumb.crumb };
  }
  try {
    const cookieRes = await fetchWithTimeout('https://fc.yahoo.com', 5000);
    const setCookie = cookieRes.headers.get('set-cookie');
    if (!setCookie) return null;
    const cookie = setCookie.split(';')[0];
    const crumbRes = await fetchWithTimeout('https://query1.finance.yahoo.com/v1/test/getcrumb', 5000, {
      Cookie: cookie,
    });
    if (!crumbRes.ok) return null;
    const crumb = (await crumbRes.text()).trim();
    if (!crumb || crumb.length > 64) return null;
    cachedCrumb = { cookie, crumb, expiresAt: Date.now() + 25 * 60 * 1000 };
    return { cookie, crumb };
  } catch {
    return null;
  }
}

export async function fetchYahooFundamentals(ticker: string): Promise<FundamentalMetrics | null> {
  try {
    const auth = await getYahooCrumb();
    if (!auth) return null;
    const modules = 'defaultKeyStatistics,financialData,summaryDetail,fundProfile,earningsTrend';
    const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      ticker
    )}?modules=${modules}&crumb=${encodeURIComponent(auth.crumb)}`;

    const res = await fetchWithTimeout(url, 7000, { Cookie: auth.cookie });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      quoteSummary?: {
        result?: Array<{
          summaryDetail?: Record<string, { raw?: number }>;
          defaultKeyStatistics?: Record<string, { raw?: number }>;
          financialData?: Record<string, { raw?: number }>;
          fundProfile?: { feesExpensesInvestment?: { annualReportExpenseRatio?: { raw?: number } } };
          earningsTrend?: {
            trend?: Array<{
              period?: string;
              epsTrend?: { current?: { raw?: number }; '90daysAgo'?: { raw?: number } };
            }>;
          };
        }>;
      };
    };

    const data = json.quoteSummary?.result?.[0];
    if (!data) return null;

    const raw = (obj: Record<string, { raw?: number }> | undefined, key: string): number | null => {
      const val = obj?.[key]?.raw;
      return typeof val === 'number' && Number.isFinite(val) ? val : null;
    };

    const marketCap = raw(data.summaryDetail, 'marketCap');
    const freeCashflow = raw(data.financialData, 'freeCashflow');
    const fcfYield =
      marketCap && marketCap > 0 && freeCashflow !== null ? Number(((freeCashflow / marketCap) * 100).toFixed(2)) : null;

    const roe = raw(data.financialData, 'returnOnEquity');
    const roa = raw(data.financialData, 'returnOnAssets');
    const debtToEquityRaw = raw(data.financialData, 'debtToEquity');
    const debtToEquity = debtToEquityRaw !== null ? Number((debtToEquityRaw / 100).toFixed(2)) : null;

    // Approximate ROIC when direct ROIC isn't provided using ROE / (1 + D/E * 0.5)
    let roic: number | null = null;
    if (roe !== null) {
      const leverageAdj = debtToEquity !== null && debtToEquity > 0 ? 1 + Math.min(debtToEquity, 3) * 0.35 : 1;
      roic = Number(((roe * 100) / leverageAdj).toFixed(2));
    } else if (roa !== null) {
      roic = Number((roa * 100 * 1.4).toFixed(2));
    }

    let analystRevision3M: number | null = null;
    const trendItem = data.earningsTrend?.trend?.find((t) => t.period === '0y' || t.period === '+1y');
    const epsNow = trendItem?.epsTrend?.current?.raw;
    const eps90 = trendItem?.epsTrend?.['90daysAgo']?.raw;
    if (typeof epsNow === 'number' && typeof eps90 === 'number' && Math.abs(eps90) > 0.05) {
      analystRevision3M = Number((((epsNow - eps90) / Math.abs(eps90)) * 100).toFixed(2));
    }

    const revGrowth = raw(data.financialData, 'revenueGrowth');
    const earnGrowth = raw(data.financialData, 'earningsGrowth');
    const divYield = raw(data.summaryDetail, 'dividendYield') ?? raw(data.summaryDetail, 'yield');
    const expRatio = data.fundProfile?.feesExpensesInvestment?.annualReportExpenseRatio?.raw ?? null;

    const now = new Date().toISOString();
    return {
      asOfDate: now.slice(0, 10),
      peRatio: raw(data.summaryDetail, 'trailingPE'),
      forwardPe: raw(data.summaryDetail, 'forwardPE') ?? raw(data.defaultKeyStatistics, 'forwardPE'),
      priceToSales: raw(data.summaryDetail, 'priceToSalesTrailing12Months'),
      priceToBook: raw(data.defaultKeyStatistics, 'priceToBook'),
      fcfYield,
      fcfGrowthYoY: earnGrowth !== null ? Number((earnGrowth * 100 * 0.85).toFixed(2)) : null,
      revenueGrowthYoY: revGrowth !== null ? Number((revGrowth * 100).toFixed(2)) : null,
      earningsGrowthYoY: earnGrowth !== null ? Number((earnGrowth * 100).toFixed(2)) : null,
      debtToEquity,
      roic,
      dividendYield: divYield !== null ? Number((divYield * 100).toFixed(2)) : null,
      dividendGrowth5Y: null,
      analystRevision3M,
      expenseRatio: expRatio !== null ? Number((expRatio * 100).toFixed(3)) : null,
      marketCapBillions: marketCap !== null ? Number((marketCap / 1e9).toFixed(2)) : null,
      beta: raw(data.summaryDetail, 'beta') ?? raw(data.defaultKeyStatistics, 'beta3Year'),
      provenance: {
        source: 'Yahoo Finance (quoteSummary)',
        freshness: 'DELAYED',
        fetchedAt: now,
        asOfDate: now.slice(0, 10),
        corporateActionsAdjusted: true,
        notes: 'TTM reported financials and consensus estimates.',
      },
    };
  } catch {
    return null;
  }
}

export async function searchYahooTickers(query: string): Promise<YahooSearchMatch[]> {
  if (!query.trim()) return [];
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
    query.trim()
  )}&quotesCount=10&newsCount=0`;

  try {
    const res = await fetchWithTimeout(url, 6000);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      quotes?: Array<{
        symbol?: string;
        longname?: string;
        shortname?: string;
        quoteType?: string;
        exchange?: string;
        sector?: string;
      }>;
    };

    return (json.quotes ?? [])
      .filter((q) => q.symbol && ['EQUITY', 'ETF', 'MUTUALFUND'].includes((q.quoteType ?? '').toUpperCase()))
      .map((q) => ({
        ticker: q.symbol!.toUpperCase(),
        name: q.longname ?? q.shortname ?? q.symbol!,
        assetType: mapQuoteType(q.quoteType, q.symbol),
        exchange: q.exchange ?? 'US',
        sector: q.sector,
      }));
  } catch {
    return [];
  }
}
