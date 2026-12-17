import {
  AssetProfile,
  DataProvenance,
  FundamentalMetrics,
  MacroIndicatorItem,
  PriceBar,
} from '../../shared/types.js';
import { BENCHMARK_TICKERS, CORE_UNIVERSE, SECTOR_ETFS, SURVIVORSHIP_CONTROL_COHORT } from '../config.js';
import { MarketMetricRepository } from '../db/repository.js';
import {
  generateFallbackFundamentals,
  generateFallbackMacroIndicators,
  generateFallbackPrices,
} from './fallbackDataset.js';
import { fetchFredMacroIndicators } from './fredProvider.js';
import { fetchYahooFundamentals, fetchYahooHistory, searchYahooTickers, YahooSearchMatch } from './yahooProvider.js';

export interface LoadedAssetData {
  profile: AssetProfile;
  bars: PriceBar[];
  priceProvenance: DataProvenance;
  fundamentals: FundamentalMetrics;
}

async function runWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;

  async function next() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current]);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

export class MarketDataService {
  private repo: MarketMetricRepository;
  private customProfiles = new Map<string, AssetProfile>();
  private lastNetworkAttemptAt = 0;

  constructor(repo: MarketMetricRepository) {
    this.repo = repo;
  }

  getUniverseProfiles(): AssetProfile[] {
    const settings = this.repo.getSettings();
    const list: AssetProfile[] = [...CORE_UNIVERSE];
    const existing = new Set(list.map((a) => a.ticker));

    for (const custom of settings.customTickers) {
      const upper = custom.toUpperCase();
      if (!existing.has(upper)) {
        const cachedProfile = this.customProfiles.get(upper);
        list.push(
          cachedProfile ?? {
            ticker: upper,
            name: `${upper} (Custom Tracked)`,
            assetType: 'STOCK',
            sector: 'Custom',
            benchmarkTicker: settings.defaultBenchmark,
            description: 'User-added ticker monitored by the Market Metric predictive engine.',
          }
        );
        existing.add(upper);
      }
    }
    return list;
  }

  getAllRequiredTickers(): string[] {
    const set = new Set<string>();
    for (const b of BENCHMARK_TICKERS) set.add(b);
    for (const s of SECTOR_ETFS) set.add(s.ticker);
    for (const a of this.getUniverseProfiles()) set.add(a.ticker);
    return Array.from(set);
  }

  private isCacheFresh(fetchedAtIso: string, maxAgeMinutes: number): boolean {
    const ageMs = Date.now() - new Date(fetchedAtIso).getTime();
    return ageMs >= 0 && ageMs < maxAgeMinutes * 60 * 1000;
  }

  async getPricesForTicker(
    ticker: string,
    options: { forceRefresh?: boolean; skipNetwork?: boolean } = {}
  ): Promise<{ bars: PriceBar[]; provenance: DataProvenance; discoveredName?: string; discoveredType?: AssetProfile['assetType'] }> {
    const upper = ticker.toUpperCase();

    // Survivorship-bias delisted controls always use deterministic historical collapse series
    if (SURVIVORSHIP_CONTROL_COHORT.some((c) => c.ticker === upper)) {
      const generated = generateFallbackPrices(upper);
      generated.provenance.source = 'Historical Delisted Control Series';
      generated.provenance.freshness = 'HISTORICAL';
      return generated;
    }

    const settings = this.repo.getSettings();
    const cached = this.repo.getPriceHistory(upper);

    if (
      !options.forceRefresh &&
      cached.bars.length >= 60 &&
      cached.provenance &&
      (options.skipNetwork ||
        (cached.provenance.freshness !== 'FALLBACK_SIMULATED' &&
          this.isCacheFresh(cached.provenance.fetchedAt, settings.autoRefreshMinutes)))
    ) {
      return {
        bars: cached.bars,
        provenance: {
          ...cached.provenance,
          freshness: cached.provenance.freshness === 'LIVE' ? 'CACHED' : cached.provenance.freshness,
        },
      };
    }

    if (!options.skipNetwork && process.env.MARKET_METRIC_OFFLINE !== '1') {
      const live = await fetchYahooHistory(upper, '6y');
      if (live && live.bars.length >= 60) {
        this.repo.savePriceHistory(upper, live.bars, live.provenance);
        return {
          bars: live.bars,
          provenance: live.provenance,
          discoveredName: live.name,
          discoveredType: live.assetType,
        };
      }
    }

    // Fall back to existing SQLite cache if available
    if (cached.bars.length >= 60 && cached.provenance) {
      return {
        bars: cached.bars,
        provenance: {
          ...cached.provenance,
          freshness: cached.provenance.freshness === 'FALLBACK_SIMULATED' ? 'FALLBACK_SIMULATED' : 'CACHED',
          notes: 'Served from local SQLite cache because live upstream refresh did not respond.',
        },
      };
    }

    // Final graceful fallback: deterministic calibrated historical dataset (clearly labeled)
    const fallback = generateFallbackPrices(upper);
    this.repo.savePriceHistory(upper, fallback.bars, fallback.provenance);
    return fallback;
  }

  async getFundamentalsForTicker(
    ticker: string,
    options: { forceRefresh?: boolean; skipNetwork?: boolean } = {}
  ): Promise<FundamentalMetrics> {
    const upper = ticker.toUpperCase();
    const cached = this.repo.getFundamentals(upper);
    if (
      !options.forceRefresh &&
      cached &&
      (options.skipNetwork ||
        (cached.provenance.freshness !== 'FALLBACK_SIMULATED' &&
          this.isCacheFresh(cached.provenance.fetchedAt, 240)))
    ) {
      return cached;
    }

    if (!options.skipNetwork && process.env.MARKET_METRIC_OFFLINE !== '1') {
      const live = await fetchYahooFundamentals(upper);
      if (live) {
        // Fill any missing metrics with fallback defaults only where appropriate, keeping live provenance
        this.repo.saveFundamentals(upper, live);
        return live;
      }
    }

    if (cached) return cached;

    const fallback = generateFallbackFundamentals(upper);
    this.repo.saveFundamentals(upper, fallback);
    return fallback;
  }

  async getMacroIndicators(options: { forceRefresh?: boolean; skipNetwork?: boolean } = {}): Promise<MacroIndicatorItem[]> {
    const cached = this.repo.getMacroIndicators();
    const settings = this.repo.getSettings();

    if (
      !options.forceRefresh &&
      cached.length >= 5 &&
      (options.skipNetwork ||
        (cached[0].provenance.freshness !== 'FALLBACK_SIMULATED' &&
          this.isCacheFresh(cached[0].provenance.fetchedAt, 360)))
    ) {
      return cached;
    }

    if (!options.skipNetwork && process.env.MARKET_METRIC_OFFLINE !== '1') {
      const live = await fetchFredMacroIndicators(settings.apiKeys.fredApiKey);
      if (live && live.length >= 4) {
        for (const item of live) {
          this.repo.saveMacroIndicator(item);
        }
        return live;
      }
    }

    if (cached.length >= 5) return cached;

    const fallback = generateFallbackMacroIndicators();
    for (const item of fallback) {
      this.repo.saveMacroIndicator(item);
    }
    return fallback;
  }

  async loadFullMarketDataset(options: { forceRefresh?: boolean; skipNetwork?: boolean } = {}): Promise<{
    assets: Map<string, LoadedAssetData>;
    benchmarks: Map<string, { bars: PriceBar[]; provenance: DataProvenance }>;
    sectors: Map<string, { ticker: string; sector: string; bars: PriceBar[]; provenance: DataProvenance }>;
    delistedControls: Map<string, LoadedAssetData>;
    macro: MacroIndicatorItem[];
  }> {
    this.lastNetworkAttemptAt = Date.now();
    const profiles = this.getUniverseProfiles();

    // Quick connectivity probe on SPY when network is allowed to avoid 40 sequential timeouts if offline
    let effectiveSkipNetwork = Boolean(options.skipNetwork || process.env.MARKET_METRIC_OFFLINE === '1');
    const spyData = await this.getPricesForTicker('SPY', {
      forceRefresh: options.forceRefresh,
      skipNetwork: effectiveSkipNetwork,
    });
    if (!effectiveSkipNetwork && spyData.provenance.freshness === 'FALLBACK_SIMULATED') {
      effectiveSkipNetwork = true;
    }

    const macroPromise = this.getMacroIndicators({
      forceRefresh: options.forceRefresh,
      skipNetwork: effectiveSkipNetwork,
    });

    const benchmarkEntries = await runWithConcurrency([...BENCHMARK_TICKERS], 4, async (ticker) => {
      if (ticker === 'SPY') return [ticker, { bars: spyData.bars, provenance: spyData.provenance }] as const;
      const res = await this.getPricesForTicker(ticker, {
        forceRefresh: options.forceRefresh,
        skipNetwork: effectiveSkipNetwork,
      });
      return [ticker, { bars: res.bars, provenance: res.provenance }] as const;
    });

    const sectorEntries = await runWithConcurrency(SECTOR_ETFS, 4, async (sec) => {
      const res = await this.getPricesForTicker(sec.ticker, {
        forceRefresh: options.forceRefresh,
        skipNetwork: effectiveSkipNetwork,
      });
      return [sec.ticker, { ...sec, bars: res.bars, provenance: res.provenance }] as const;
    });

    const assetEntries = await runWithConcurrency(profiles, 4, async (profile) => {
      const [priceRes, fundamentals] = await Promise.all([
        this.getPricesForTicker(profile.ticker, {
          forceRefresh: options.forceRefresh,
          skipNetwork: effectiveSkipNetwork,
        }),
        this.getFundamentalsForTicker(profile.ticker, {
          forceRefresh: options.forceRefresh,
          skipNetwork: effectiveSkipNetwork,
        }),
      ]);

      return [
        profile.ticker,
        {
          profile,
          bars: priceRes.bars,
          priceProvenance: priceRes.provenance,
          fundamentals,
        } satisfies LoadedAssetData,
      ] as const;
    });

    const delistedControls = new Map<string, LoadedAssetData>();
    for (const ctrl of SURVIVORSHIP_CONTROL_COHORT) {
      const priceRes = await this.getPricesForTicker(ctrl.ticker, { skipNetwork: true });
      const fundamentals = generateFallbackFundamentals(ctrl.ticker);
      fundamentals.provenance.source = 'Historical Delisted Control Dataset';
      fundamentals.provenance.freshness = 'HISTORICAL';
      delistedControls.set(ctrl.ticker, {
        profile: ctrl,
        bars: priceRes.bars,
        priceProvenance: priceRes.provenance,
        fundamentals,
      });
    }

    const macro = await macroPromise;

    return {
      assets: new Map(assetEntries),
      benchmarks: new Map(benchmarkEntries),
      sectors: new Map(sectorEntries),
      delistedControls,
      macro,
    };
  }

  async lookupExternalTicker(ticker: string): Promise<LoadedAssetData | null> {
    const upper = ticker.trim().toUpperCase();
    if (!/^[A-Z0-9.\-^]{1,10}$/.test(upper)) return null;

    const existing = this.getUniverseProfiles().find((p) => p.ticker === upper);
    const priceRes = await this.getPricesForTicker(upper, { forceRefresh: false });
    if (priceRes.bars.length < 30) return null;

    const fundamentals = await this.getFundamentalsForTicker(upper, { forceRefresh: false });
    const profile: AssetProfile = existing ?? {
      ticker: upper,
      name: priceRes.discoveredName ?? `${upper} Security`,
      assetType: priceRes.discoveredType ?? 'STOCK',
      sector: 'Broad / General',
      benchmarkTicker: this.repo.getSettings().defaultBenchmark,
      description: `On-demand analyzed security (${upper}) evaluated using Market Metric's quantitative factor model.`,
    };
    this.customProfiles.set(upper, profile);

    return {
      profile,
      bars: priceRes.bars,
      priceProvenance: priceRes.provenance,
      fundamentals,
    };
  }

  async searchSymbols(query: string): Promise<YahooSearchMatch[]> {
    const q = query.trim().toLowerCase();
    const localMatches: YahooSearchMatch[] = this.getUniverseProfiles()
      .filter(
        (p) =>
          p.ticker.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          p.sector.toLowerCase().includes(q) ||
          p.assetType.toLowerCase().includes(q)
      )
      .map((p) => ({
        ticker: p.ticker,
        name: p.name,
        assetType: p.assetType,
        exchange: 'Tracked Universe',
        sector: p.sector,
      }));

    if (process.env.MARKET_METRIC_OFFLINE === '1' || q.length < 1) {
      return localMatches;
    }

    const remote = await searchYahooTickers(query);
    const seen = new Set(localMatches.map((m) => m.ticker));
    for (const r of remote) {
      if (!seen.has(r.ticker)) {
        localMatches.push(r);
        seen.add(r.ticker);
      }
    }
    return localMatches.slice(0, 18);
  }
}
