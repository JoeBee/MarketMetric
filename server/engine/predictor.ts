import {
  AppSettings,
  AssetPrediction,
  HorizonKey,
  HorizonPrediction,
  IndicatorValue,
  MarketRegime,
  PriceBar,
  RiskLevel,
} from '../../shared/types.js';
import { MODEL_VERSION } from '../config.js';
import { LoadedAssetData } from '../data/marketDataService.js';
import { getHorizonTradingDays, TrainedHorizonModel } from './backtester.js';
import { extractRawFeaturesAtIndex, INDICATOR_DEFINITIONS, RawFeatureVector } from './indicators.js';
import { clamp, computeBeta, crossSectionalZScores, mean, sigmoid, stdDev } from './statistics.js';

const INDICATOR_IDS = INDICATOR_DEFINITIONS.map((d) => d.id);

function classifyRisk(
  annVolPct: number,
  maxDrawdown1YPct: number,
  downsideDevPct: number,
  beta: number,
  debtToEquity: number | null
): { riskScore: number; riskRating: RiskLevel } {
  const volComponent = clamp(((annVolPct - 10) / 35) * 45, 0, 45);
  const ddComponent = clamp((Math.abs(maxDrawdown1YPct) / 45) * 28, 0, 28);
  const betaComponent = clamp(((beta - 0.5) / 1.3) * 17, 0, 17);
  const levComponent =
    debtToEquity !== null ? clamp((debtToEquity / 2.5) * 10, 0, 10) : 3;

  const score = Math.round(clamp(volComponent + ddComponent + betaComponent + levComponent + (downsideDevPct > 22 ? 6 : 0), 8, 96));

  let rating: RiskLevel = 'MODERATE';
  if (score < 30) rating = 'LOW';
  else if (score < 54) rating = 'MODERATE';
  else if (score < 74) rating = 'ELEVATED';
  else rating = 'HIGH';

  return { riskScore: score, riskRating: rating };
}

function buildPlainEnglishIndicatorNote(id: string, zScore: number, formattedValue: string): string {
  const tier = zScore >= 0.75 ? 'Strong tailwind' : zScore >= 0.2 ? 'Modest positive' : zScore <= -0.75 ? 'Notable headwind' : zScore <= -0.2 ? 'Mild drag' : 'Near peer average';
  switch (id) {
    case 'mom_12_1':
      return `${tier} (${formattedValue}): sustained multi-quarter price strength relative to peers.`;
    case 'mom_3m':
      return `${tier} (${formattedValue}): recent 3-month market demand and trend velocity.`;
    case 'rel_strength_6m':
      return `${tier} (${formattedValue}): 6-month return relative to its benchmark index.`;
    case 'trend_50_200':
      return `${tier} (${formattedValue}): alignment between 50-day and 200-day moving averages.`;
    case 'rsi_balance':
      return `${tier} (${formattedValue}): short-term overbought/oversold balance.`;
    case 'low_vol_60d':
      return `${tier} (${formattedValue}): lower volatility historically improves risk-adjusted compounding.`;
    case 'downside_resilience':
      return `${tier} (${formattedValue}): historical protection during market drawdowns.`;
    case 'earnings_yield':
      return `${tier} (${formattedValue}): forward earnings generated per dollar invested.`;
    case 'fcf_yield':
      return `${tier} (${formattedValue}): actual free cash flow supporting valuation.`;
    case 'value_ps_pb':
      return `${tier} (${formattedValue}): sales and book value multiple discipline.`;
    case 'roic_quality':
      return `${tier} (${formattedValue}): efficiency turning capital into durable profits.`;
    case 'balance_sheet_strength':
      return `${tier} (${formattedValue}): financial resilience (low leverage or low fund fees).`;
    case 'growth_composite':
      return `${tier} (${formattedValue}): blended revenue, earnings, and cash-flow expansion.`;
    case 'analyst_revisions':
      return `${tier} (${formattedValue}): 90-day direction of consensus earnings estimates.`;
    case 'dividend_quality':
      return `${tier} (${formattedValue}): shareholder income yield and dividend growth durability.`;
    default:
      return `${tier} (${formattedValue}).`;
  }
}

function generateReasonsAndRisks(
  asset: LoadedAssetData,
  indicators: IndicatorValue[],
  raw: RawFeatureVector,
  riskScore: number,
  regime: MarketRegime
): { supportingReasons: string[]; riskFactors: string[] } {
  const sortedPos = [...indicators]
    .filter((i) => i.rawValue !== null)
    .sort((a, b) => b.zScore - a.zScore);
  const sortedNeg = [...indicators]
    .filter((i) => i.rawValue !== null)
    .sort((a, b) => a.zScore - b.zScore);

  const supportingReasons: string[] = [];
  for (const ind of sortedPos.slice(0, 4)) {
    if (ind.zScore > 0.25) {
      supportingReasons.push(
        `${ind.name} (${ind.formattedValue}) ranks in the top tier of the universe (z = +${ind.zScore.toFixed(1)}).`
      );
    }
  }
  if (supportingReasons.length < 2) {
    supportingReasons.push(
      `Balanced multi-factor profile across momentum, quality, and valuation with no severe structural red flags.`
    );
  }
  if (asset.profile.assetType !== 'STOCK' && asset.fundamentals.expenseRatio !== null && asset.fundamentals.expenseRatio <= 0.15) {
    supportingReasons.push(
      `Low ongoing fund cost (${asset.fundamentals.expenseRatio.toFixed(2)}% expense ratio) reduces fee drag on long-term compounding.`
    );
  }

  const riskFactors: string[] = [];
  if (raw.annualizedVolPct >= 26) {
    riskFactors.push(
      `Elevated price volatility (${raw.annualizedVolPct.toFixed(1)}% annualized) can produce sharp short-term swings even if long-term fundamentals remain intact.`
    );
  }
  if (raw.maxDrawdown1YPct <= -18) {
    riskFactors.push(
      `Experienced a ${raw.maxDrawdown1YPct.toFixed(1)}% drawdown over the past year, demonstrating meaningful downside sensitivity during pullbacks.`
    );
  }
  if (asset.fundamentals.peRatio !== null && asset.fundamentals.peRatio > 34) {
    riskFactors.push(
      `Rich valuation multiple (${asset.fundamentals.peRatio.toFixed(1)}x trailing P/E) leaves limited margin of safety if growth slows or interest rates rise.`
    );
  }
  if (asset.fundamentals.debtToEquity !== null && asset.fundamentals.debtToEquity > 1.3) {
    riskFactors.push(
      `Above-average balance sheet leverage (Debt/Equity ${asset.fundamentals.debtToEquity.toFixed(2)}x) increases sensitivity to tighter credit conditions.`
    );
  }
  for (const neg of sortedNeg.slice(0, 2)) {
    if (neg.zScore < -0.45 && riskFactors.length < 4) {
      riskFactors.push(
        `Weaker ${neg.name.toLowerCase()} (${neg.formattedValue}, z = ${neg.zScore.toFixed(1)}) could drag relative performance.`
      );
    }
  }
  if (regime === 'HIGH_VOLATILITY' || regime === 'BEAR_DRAWDOWN') {
    riskFactors.push(
      `Macro regime headwind: current ${regime.toLowerCase().replace('_', ' ')} environment increases correlation risk across equities.`
    );
  }
  if (riskScore >= 65 && !riskFactors.some((r) => r.includes('High predictive score'))) {
    riskFactors.push(
      `Higher-risk profile (Risk Score ${riskScore}/100): high expected return potential is NOT synonymous with capital safety.`
    );
  }
  if (riskFactors.length < 2) {
    riskFactors.push(
      `Broad equity market drawdowns, unexpected earnings misses, or interest-rate surprises could cause performance to trail expectations.`
    );
  }
  if (riskFactors.length < 2) {
    riskFactors.push(
      `Quantitative forecasts rely on historical factor relationships that can shift rapidly when market leadership or macro conditions change.`
    );
  }

  return {
    supportingReasons: supportingReasons.slice(0, 4),
    riskFactors: riskFactors.slice(0, 4),
  };
}

/**
 * Scores a cross-section of assets strictly at a given historical or current date using trained walk-forward models.
 */
export function scoreUniverseAtDate(
  assetsMap: Map<string, LoadedAssetData>,
  benchmarksMap: Map<string, { bars: PriceBar[] }>,
  models: Record<HorizonKey, TrainedHorizonModel>,
  settings: AppSettings,
  marketRegime: MarketRegime,
  asOfDate?: string // If omitted, uses latest bar for each asset
): AssetPrediction[] {
  const spyBars = benchmarksMap.get('SPY')?.bars ?? [];
  const horizonDefs = getHorizonTradingDays(settings);

  // 1. Extract raw features strictly on or before `asOfDate`
  const extracted: Array<{
    asset: LoadedAssetData;
    barIdx: number;
    benchBars: PriceBar[];
    raw: RawFeatureVector;
    beta: number;
  }> = [];

  for (const asset of assetsMap.values()) {
    const bars = asset.bars;
    if (bars.length < 60) continue;

    let barIdx = bars.length - 1;
    if (asOfDate) {
      barIdx = -1;
      for (let i = bars.length - 1; i >= 0; i--) {
        if (bars[i].date <= asOfDate) {
          barIdx = i;
          break;
        }
      }
      if (barIdx < 60) continue;
    }

    const benchTicker = asset.profile.benchmarkTicker || settings.defaultBenchmark;
    const benchBars = benchmarksMap.get(benchTicker)?.bars ?? spyBars;
    const isFund = asset.profile.assetType !== 'STOCK';

    const raw = extractRawFeaturesAtIndex(bars, benchBars, asset.fundamentals, barIdx, isFund);

    // Compute trailing 1Y beta strictly <= barIdx
    const aRets: number[] = [];
    const bRets: number[] = [];
    const curDate = bars[barIdx].date;
    const benchSlice = benchBars.filter((b) => b.date <= curDate);
    const lookback = Math.min(252, barIdx, benchSlice.length - 1);
    for (let k = lookback; k >= 1; k--) {
      const a0 = bars[barIdx - k].adjClose;
      const a1 = bars[barIdx - k + 1].adjClose;
      const b0 = benchSlice[benchSlice.length - 1 - k].adjClose;
      const b1 = benchSlice[benchSlice.length - k].adjClose;
      if (a0 > 0 && b0 > 0) {
        aRets.push((a1 - a0) / a0);
        bRets.push((b1 - b0) / b0);
      }
    }
    const beta = asset.fundamentals.beta ?? computeBeta(aRets, bRets);

    extracted.push({ asset, barIdx, benchBars, raw, beta });
  }

  if (extracted.length === 0) return [];

  // 2. Cross-sectional standardization (z-scores)
  const zByAsset: Record<string, number>[] = extracted.map(() => ({}));
  for (const id of INDICATOR_IDS) {
    const col = extracted.map((e) => e.raw.values[id]);
    const zCol = crossSectionalZScores(col);
    for (let i = 0; i < extracted.length; i++) {
      zByAsset[i][id] = Number(zCol[i].toFixed(3));
    }
  }

  // Risk tolerance preference tilt (adjusts composite ranking ONLY; never hides true risk rating!)
  const riskPenaltyCoeff =
    settings.riskTolerance === 'CONSERVATIVE'
      ? 0.22
      : settings.riskTolerance === 'BALANCED'
      ? 0.08
      : settings.riskTolerance === 'GROWTH'
      ? 0.02
      : -0.02;

  // Regime tilt: in BEAR/HIGH_VOL regimes, weight defensive quality/low-vol slightly higher
  const defensiveRegimeBoost =
    marketRegime === 'BEAR_DRAWDOWN' || marketRegime === 'HIGH_VOLATILITY' ? 1.25 : 1.0;

  // 3. Compute raw excess predictions across all assets so we can normalize scores cleanly
  const rawHorizonExcess: Record<HorizonKey, number[]> = { short: [], medium: [], long: [] };

  for (let i = 0; i < extracted.length; i++) {
    const z = zByAsset[i];
    for (const h of ['short', 'medium', 'long'] as HorizonKey[]) {
      const m = models[h];
      let pred = m.intercept;
      for (const def of INDICATOR_DEFINITIONS) {
        let w = m.weights[def.id] ?? 0;
        if (def.category === 'RISK' || def.category === 'QUALITY') {
          w *= defensiveRegimeBoost;
        }
        pred += (z[def.id] ?? 0) * w;
      }
      rawHorizonExcess[h].push(pred);
    }
  }

  const horizonMean: Record<HorizonKey, number> = {
    short: mean(rawHorizonExcess.short),
    medium: mean(rawHorizonExcess.medium),
    long: mean(rawHorizonExcess.long),
  };
  const horizonStd: Record<HorizonKey, number> = {
    short: stdDev(rawHorizonExcess.short) || 0.025,
    medium: stdDev(rawHorizonExcess.medium) || 0.04,
    long: stdDev(rawHorizonExcess.long) || 0.06,
  };

  // 4. Assemble full AssetPrediction objects
  const predictions: AssetPrediction[] = extracted.map((item, i) => {
    const { asset, barIdx, raw, beta } = item;
    const z = zByAsset[i];
    const bar = asset.bars[barIdx];
    const prevBar = asset.bars[Math.max(0, barIdx - 1)];
    const dailyChangePct = prevBar.close > 0 ? ((bar.close - prevBar.close) / prevBar.close) * 100 : 0;

    const { riskScore, riskRating } = classifyRisk(
      raw.annualizedVolPct,
      raw.maxDrawdown1YPct,
      raw.downsideDevPct,
      beta,
      asset.fundamentals.debtToEquity
    );

    // Data completeness & signal agreement drive Confidence Score (explicitly separate from expected return & risk!)
    const nonNullCount = INDICATOR_IDS.filter((id) => raw.values[id] !== null).length;
    const completenessRatio = nonNullCount / INDICATOR_IDS.length;
    const activeZs = INDICATOR_IDS.map((id) => z[id] ?? 0);
    const signalDispersion = stdDev(activeZs);
    const freshnessFactor =
      asset.priceProvenance.freshness === 'LIVE' || asset.priceProvenance.freshness === 'DELAYED'
        ? 1.0
        : asset.priceProvenance.freshness === 'CACHED'
        ? 0.94
        : 0.82;
    const regimeConfidenceMod = marketRegime === 'HIGH_VOLATILITY' ? 0.88 : 1.0;

    const horizonPredictions = {} as Record<HorizonKey, HorizonPrediction>;

    for (const h of ['short', 'medium', 'long'] as HorizonKey[]) {
      const m = models[h];
      const hDef = horizonDefs[h];
      const rawExcess = rawHorizonExcess[h][i];
      const normZ = (rawExcess - horizonMean[h]) / horizonStd[h];

      // Scale backtest-window excess return conservatively to user's configured target horizon
      const timeScale = Math.sqrt(hDef.targetDays / m.backtestWindowDays);
      const benchTargetPct =
        (Math.pow(1 + m.benchmarkAnnualizedReturnPct / 100, hDef.targetDays / 252) - 1) * 100;

      // Conservative cap on annualized alpha so forecasts remain realistic and humble
      const alphaCap = h === 'short' ? 12 : h === 'medium' ? 24 : 55;
      const expectedAlphaPct = clamp(rawExcess * 100 * timeScale, -alphaCap, alphaCap);
      const expectedReturnPct = benchTargetPct + expectedAlphaPct;

      // Prediction interval (15th to 85th percentile) driven by asset volatility + model residual error
      const horizonVolPct = raw.annualizedVolPct * Math.sqrt(hDef.targetDays / 252);
      const halfBand = Math.max(3.5, Math.sqrt(horizonVolPct ** 2 + (m.residualStdPct * timeScale) ** 2) * 0.85);

      const prob = clamp(sigmoid(m.logisticIntercept + m.logisticSlope * normZ) * 100, 14, 86);

      // Confidence score combines data completeness, freshness, low factor contradiction, and empirical IC
      const icStrengthBoost = clamp(Math.abs(m.meanOutOfSampleIC) * 90, 2, 14);
      const agreementScore = clamp(24 - signalDispersion * 8, 6, 22);
      const hConfidence = Math.round(
        clamp(
          (40 + completenessRatio * 24 + agreementScore + icStrengthBoost) *
            freshnessFactor *
            regimeConfidenceMod *
            (h === 'long' ? 0.93 : 1.0),
          32,
          89
        )
      );

      horizonPredictions[h] = {
        horizon: h,
        label: hDef.label,
        targetDays: hDef.targetDays,
        expectedReturnPct: Number(expectedReturnPct.toFixed(1)),
        returnRangeLowPct: Number((expectedReturnPct - halfBand).toFixed(1)),
        returnRangeHighPct: Number((expectedReturnPct + halfBand).toFixed(1)),
        benchmarkExpectedReturnPct: Number(benchTargetPct.toFixed(1)),
        expectedAlphaPct: Number(expectedAlphaPct.toFixed(1)),
        outperformanceProbability: Number(prob.toFixed(1)),
        confidenceScore: hConfidence,
        historicalHitRatePct: m.hitRatePct,
      };
    }

    // Build indicator breakdown with contributions per horizon
    const indicators: IndicatorValue[] = INDICATOR_DEFINITIONS.map((def) => {
      const zVal = z[def.id] ?? 0;
      const shortContrib = Number(((models.short.weights[def.id] ?? 0) * zVal * 100).toFixed(2));
      const medContrib = Number(((models.medium.weights[def.id] ?? 0) * zVal * 100).toFixed(2));
      const longContrib = Number(((models.long.weights[def.id] ?? 0) * zVal * 100).toFixed(2));
      return {
        id: def.id,
        name: def.name,
        category: def.category,
        rawValue: raw.values[def.id],
        formattedValue: raw.displayValues[def.id],
        zScore: zVal,
        historicalIC: {
          short: models.short.historicalIC[def.id] ?? 0,
          medium: models.medium.historicalIC[def.id] ?? 0,
          long: models.long.historicalIC[def.id] ?? 0,
        },
        contribution: {
          short: shortContrib,
          medium: medContrib,
          long: longContrib,
        },
        direction: zVal >= 0.25 ? 'POSITIVE' : zVal <= -0.25 ? 'NEGATIVE' : 'NEUTRAL',
        plainEnglish: buildPlainEnglishIndicatorNote(def.id, zVal, raw.displayValues[def.id]),
      };
    });

    // Overall predictive score (0-100): blended probability & standardized multi-horizon alpha minus user risk-tolerance tilt
    const blendedProb =
      horizonPredictions.short.outperformanceProbability * 0.25 +
      horizonPredictions.medium.outperformanceProbability * 0.45 +
      horizonPredictions.long.outperformanceProbability * 0.30;

    const blendedZ =
      ((rawHorizonExcess.short[i] - horizonMean.short) / horizonStd.short) * 0.25 +
      ((rawHorizonExcess.medium[i] - horizonMean.medium) / horizonStd.medium) * 0.45 +
      ((rawHorizonExcess.long[i] - horizonMean.long) / horizonStd.long) * 0.30;

    const rawScore = 52 + blendedZ * 15.5 + (blendedProb - 50) * 0.55 - (riskScore - 45) * riskPenaltyCoeff;
    const overallScore = Number(clamp(rawScore, 12, 95).toFixed(1));
    const overallConfidence = Math.round(
      (horizonPredictions.short.confidenceScore +
        horizonPredictions.medium.confidenceScore +
        horizonPredictions.long.confidenceScore) /
        3
    );

    const { supportingReasons, riskFactors } = generateReasonsAndRisks(
      asset,
      indicators,
      raw,
      riskScore,
      marketRegime
    );

    return {
      ticker: asset.profile.ticker,
      name: asset.profile.name,
      assetType: asset.profile.assetType,
      sector: asset.profile.sector,
      benchmarkTicker: asset.profile.benchmarkTicker,
      currentPrice: Number(bar.close.toFixed(2)),
      dailyChangePct: Number(dailyChangePct.toFixed(2)),
      overallScore,
      rank: 0,
      riskRating,
      riskScore,
      annualizedVolatilityPct: raw.annualizedVolPct,
      maxDrawdown1YPct: raw.maxDrawdown1YPct,
      downsideDeviationPct: raw.downsideDevPct,
      confidenceScore: overallConfidence,
      outperformanceProbability: Number(blendedProb.toFixed(1)),
      predictions: horizonPredictions,
      supportingReasons,
      riskFactors,
      indicators,
      fundamentals: asset.fundamentals,
      priceProvenance: asset.priceProvenance,
      analyzedAt: new Date().toISOString(),
      marketRegime,
      modelVersion: MODEL_VERSION,
    };
  });

  // Sort by overall predictive score descending and assign ranks
  predictions.sort((a, b) => b.overallScore - a.overallScore);
  predictions.forEach((p, idx) => {
    p.rank = idx + 1;
  });

  return predictions;
}

/**
 * Selects the Top 5 opportunities honoring user asset-type filters and ensuring representation
 * of BOTH individual stocks and funds (ETF / Index / Mutual Fund) when both are enabled.
 */
export function selectTop5Opportunities(
  allPredictions: AssetPrediction[],
  settings: AppSettings
): AssetPrediction[] {
  const allowed = allPredictions.filter((p) => {
    if (p.assetType === 'STOCK' && !settings.includeStocks) return false;
    if (p.assetType === 'ETF' && !settings.includeEtfs) return false;
    if ((p.assetType === 'MUTUAL_FUND' || p.assetType === 'INDEX_FUND') && !settings.includeMutualFunds) {
      return false;
    }
    return true;
  });

  const pool = allowed.length >= 5 ? allowed : allPredictions;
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

  // Guarantee balanced stock + fund inclusion when both exist in filtered pool (Section 3 requirement)
  if (stocks.length > 0 && funds.length > 0) {
    // Take top 3 overall, then ensure at least 2 stocks and 2 funds if available
    for (const item of pool.slice(0, 3)) add(item);
    const fundCount = () => top5.filter((x) => x.assetType !== 'STOCK').length;
    const stockCount = () => top5.filter((x) => x.assetType === 'STOCK').length;

    for (const f of funds) {
      if (fundCount() >= 2 || top5.length >= 5) break;
      add(f);
    }
    for (const s of stocks) {
      if (stockCount() >= 2 || top5.length >= 5) break;
      add(s);
    }
    for (const item of pool) {
      if (top5.length >= 5) break;
      add(item);
    }
  } else {
    for (const item of pool.slice(0, 5)) add(item);
  }

  return top5.sort((a, b) => b.overallScore - a.overallScore);
}
