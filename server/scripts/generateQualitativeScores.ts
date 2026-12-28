import '../env.js';
import fs from 'node:fs';
import path from 'node:path';
import type {
  QualitativeAssetScore,
  QualitativeCatalyst,
  QualitativeScoresFile,
} from '../../shared/types.js';
import { CORE_UNIVERSE } from '../config.js';

const DATA_PATH = path.resolve(process.cwd(), 'data', 'qualitative-scores.json');
const STATIC_PATH = path.resolve(
  process.cwd(),
  'public',
  'static-data',
  'qualitative-scores.json'
);

const HALF_LIFE_DAYS = 7;
const MAX_AGE_DAYS = 30;
const MAX_MODIFIER = 10;

interface RawHeadline {
  headline: string;
  date: string; // YYYY-MM-DD
  source: string;
  url?: string;
}

function clamp(min: number, max: number, value: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function computeTimeWeight(dateStr: string, nowMs: number): number {
  const ts = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(ts)) return 1;
  const ageDays = Math.max(0, (nowMs - ts) / (24 * 60 * 60 * 1000));
  if (ageDays > MAX_AGE_DAYS) return 0;
  return Number(Math.pow(0.5, ageDays / HALF_LIFE_DAYS).toFixed(3));
}

function sentimentForScore(score: number): 'BULLISH' | 'NEUTRAL' | 'BEARISH' {
  if (score >= 1.5) return 'BULLISH';
  if (score <= -1.5) return 'BEARISH';
  return 'NEUTRAL';
}

function loadExistingFile(): QualitativeScoresFile | null {
  if (!fs.existsSync(DATA_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(DATA_PATH, 'utf8')) as QualitativeScoresFile;
  } catch (err) {
    console.warn('[Qualitative] Could not parse existing qualitative-scores.json:', err);
    return null;
  }
}

function writeOutput(file: QualitativeScoresFile): void {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(STATIC_PATH), { recursive: true });
  const json = `${JSON.stringify(file, null, 2)}\n`;
  fs.writeFileSync(DATA_PATH, json, 'utf8');
  fs.writeFileSync(STATIC_PATH, JSON.stringify(file), 'utf8');
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .trim();
}

async function fetchFinnhubHeadlines(ticker: string, apiKey: string): Promise<RawHeadline[]> {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const url = `https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(
    ticker
  )}&from=${from}&to=${to}&token=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return [];
  const rows = (await res.json()) as Array<{
    headline?: string;
    datetime?: number;
    source?: string;
    url?: string;
  }>;
  if (!Array.isArray(rows)) return [];

  return rows
    .filter((r) => Boolean(r.headline))
    .slice(0, 6)
    .map((r) => ({
      headline: String(r.headline).trim(),
      date: r.datetime
        ? new Date(r.datetime * 1000).toISOString().slice(0, 10)
        : to,
      source: r.source ? String(r.source).trim() : 'Finnhub',
      url: r.url ? String(r.url) : undefined,
    }));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchGoogleNewsRss(ticker: string, companyName: string): Promise<RawHeadline[]> {
  const query = `${ticker} ${companyName.split(' ')[0]} stock OR ETF news`;
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(
    query
  )}+when:14d&hl=en-US&gl=US&ceid=US:en`;

  const res = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MarketMetric-Bot/1.0)' },
  });
  if (!res.ok) {
    console.warn(`[Qualitative] Google News RSS failed for ${ticker}: HTTP ${res.status}`);
    return [];
  }
  const xml = await res.text();

  const items: RawHeadline[] = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  for (const match of itemMatches) {
    if (items.length >= 6) break;
    const block = match[1];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
    const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
    const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/);

    const headline = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    if (!headline) continue;

    const parsedDate = pubDateMatch ? new Date(decodeXmlEntities(pubDateMatch[1])) : new Date();
    const date = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString().slice(0, 10)
      : parsedDate.toISOString().slice(0, 10);

    items.push({
      headline,
      date,
      source: sourceMatch ? decodeXmlEntities(sourceMatch[1]) : 'Google News',
      url: linkMatch ? decodeXmlEntities(linkMatch[1]) : undefined,
    });
  }
  return items;
}

async function fetchHeadlines(
  ticker: string,
  name: string,
  finnhubApiKey?: string
): Promise<RawHeadline[]> {
  if (finnhubApiKey) {
    const finnhub = await fetchFinnhubHeadlines(ticker, finnhubApiKey).catch((err) => {
      console.warn(`[Qualitative] Finnhub error for ${ticker}:`, err instanceof Error ? err.message : err);
      return [];
    });
    if (finnhub.length > 0) return finnhub;
  }
  return fetchGoogleNewsRss(ticker, name).catch((err) => {
    console.warn(`[Qualitative] RSS error for ${ticker}:`, err instanceof Error ? err.message : err);
    return [];
  });
}

interface LlmScoreResponse {
  score: number;
  rationale: string;
  catalysts: Array<{ headline: string; date: string; source?: string; impact: number }>;
}

function buildPrompt(ticker: string, name: string, sector: string, headlines: RawHeadline[]): string {
  const lines = headlines
    .map((h, i) => `${i + 1}. [${h.date}] (${h.source}) ${h.headline}`)
    .join('\n');

  return [
    `You are a disciplined financial news analyst scoring ONLY non-numerical qualitative risk/catalyst factors for ${ticker} (${name}, Sector: ${sector}).`,
    `Consider geopolitical risk, regulatory/policy headwinds or tailwinds, supply-chain disruption, and public sentiment.`,
    `Do NOT predict long-term fundamentals or repeat price targets. If news is routine or immaterial, return score 0.`,
    `Return strict JSON ONLY with this exact shape:`,
    `{`,
    `  "score": number (integer or 0.5 step between -10 and 10, where 0 is neutral),`,
    `  "rationale": string (one concise sentence explaining the modifier),`,
    `  "catalysts": [{ "headline": string, "date": "YYYY-MM-DD", "source": string, "impact": number (-10 to 10) }] (at most 3 items)`,
    `}`,
    ``,
    `Recent headlines:`,
    lines,
  ].join('\n');
}

interface BatchAssetInput {
  ticker: string;
  name: string;
  sector: string;
  headlines: RawHeadline[];
}

function buildBatchPrompt(items: BatchAssetInput[]): string {
  const sections = items
    .map((item) => {
      const lines = item.headlines
        .slice(0, 5)
        .map((h, i) => `  ${i + 1}. [${h.date}] (${h.source}) ${h.headline}`)
        .join('\n');
      return `TICKER: ${item.ticker} (${item.name}, Sector: ${item.sector})\n${lines}`;
    })
    .join('\n\n');

  return [
    `You are a disciplined financial news analyst scoring ONLY non-numerical qualitative risk/catalyst factors for each ticker below.`,
    `Consider geopolitical risk, regulatory/policy headwinds or tailwinds, supply-chain disruption, and public sentiment.`,
    `Do NOT predict long-term fundamentals or repeat price targets. If news is routine or immaterial for a ticker, return score 0.`,
    `Return strict JSON ONLY as an object keyed by ticker symbol:`,
    `{`,
    `  "TICKER": {`,
    `    "score": number (-10 to 10, 0 is neutral),`,
    `    "rationale": string (one concise sentence),`,
    `    "catalysts": [{ "headline": string, "date": "YYYY-MM-DD", "source": string, "impact": number (-10 to 10) }] (at most 3 items)`,
    `  }`,
    `}`,
    ``,
    sections,
  ].join('\n');
}

function normalizeLlmEntry(raw: Partial<LlmScoreResponse> | undefined): LlmScoreResponse | null {
  if (!raw || typeof raw.score !== 'number' || !Number.isFinite(raw.score)) return null;
  const score = round1(clamp(-MAX_MODIFIER, MAX_MODIFIER, raw.score));
  const rationale =
    typeof raw.rationale === 'string' && raw.rationale.trim()
      ? raw.rationale.trim()
      : 'No material qualitative catalyst identified.';
  const catalysts = Array.isArray(raw.catalysts)
    ? raw.catalysts
        .filter((c) => c && typeof c.headline === 'string')
        .slice(0, 3)
        .map((c) => ({
          headline: String(c.headline).trim(),
          date: typeof c.date === 'string' ? c.date : new Date().toISOString().slice(0, 10),
          source: typeof c.source === 'string' ? c.source : undefined,
          impact: round1(clamp(-MAX_MODIFIER, MAX_MODIFIER, Number(c.impact) || 0)),
        }))
    : [];
  return { score, rationale, catalysts };
}

function parseLlmBatchJson(rawText: string): Record<string, LlmScoreResponse> {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const out: Record<string, LlmScoreResponse> = {};
  try {
    const parsed = JSON.parse(cleaned) as Record<string, Partial<LlmScoreResponse>>;
    if (!parsed || typeof parsed !== 'object') return out;
    for (const [key, val] of Object.entries(parsed)) {
      const normalized = normalizeLlmEntry(val);
      if (normalized) out[key.toUpperCase()] = normalized;
    }
  } catch {
    return out;
  }
  return out;
}

function parseLlmJson(rawText: string): LlmScoreResponse | null {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return normalizeLlmEntry(JSON.parse(cleaned) as Partial<LlmScoreResponse>);
  } catch {
    return null;
  }
}

let activeGeminiModel = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
const deadGeminiModels = new Set<string>();

async function discoverGeminiModels(apiKey: string): Promise<string[]> {
  const defaults = [
    process.env.GEMINI_MODEL,
    'gemini-flash-lite-latest',
    'gemini-flash-latest',
    'gemini-3-flash-preview',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
  ].filter((m): m is string => Boolean(m));

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) return defaults;
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const available = (data.models ?? [])
      .filter(
        (m) =>
          m.name &&
          (m.supportedGenerationMethods ?? []).includes('generateContent') &&
          /gemini/i.test(m.name) &&
          /flash/i.test(m.name) &&
          !/image|audio|tts|live|embedding|thinking|exp/i.test(m.name)
      )
      .map((m) => m.name!.replace(/^models\//, ''));

    // Prefer explicit GEMINI_MODEL first, then flash-lite / latest (faster, higher free-tier limits)
    const ranked = [
      ...(process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : []),
      ...available.filter((m) => /flash-lite-latest/i.test(m)),
      ...available.filter((m) => /flash-lite/i.test(m) && !/latest/i.test(m)),
      ...available.filter((m) => /^gemini-flash-latest$/i.test(m)),
      ...available.filter((m) => !/flash-lite/i.test(m) && !/^gemini-flash-latest$/i.test(m)),
      ...defaults,
    ];
    const unique = ranked.filter((m, idx, arr) => arr.indexOf(m) === idx);
    console.log(`[Qualitative] Discovered Gemini models: ${unique.slice(0, 6).join(', ')}`);
    return unique;
  } catch {
    return defaults;
  }
}

async function callGeminiRaw(
  label: string,
  prompt: string,
  apiKey: string,
  candidateModels: string[]
): Promise<{ text: string; model: string } | null> {
  const ordered = [activeGeminiModel, ...candidateModels]
    .filter((m, idx, arr) => arr.indexOf(m) === idx && !deadGeminiModels.has(m));

  for (const model of ordered) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          signal: AbortSignal.timeout(35000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0,
              responseMimeType: 'application/json',
            },
          }),
        });

        if (res.ok) {
          activeGeminiModel = model;
          const data = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) return { text, model };
          console.warn(`[Qualitative] Gemini (${model}) returned empty text for ${label}.`);
          break;
        }

        const body = await res.text().catch(() => '');
        const snippet = body.replace(/\s+/g, ' ').slice(0, 220);
        if (res.status === 404) {
          deadGeminiModels.add(model);
          console.warn(`[Qualitative] Gemini model ${model} returned 404; skipping for rest of run.`);
          break;
        }
        if ((res.status === 429 || res.status === 503) && attempt === 0) {
          console.warn(`[Qualitative] Gemini (${model}) HTTP ${res.status} for ${label}, retrying in 4s...`);
          await sleep(4000);
          continue;
        }
        console.warn(`[Qualitative] Gemini (${model}) failed for ${label}: HTTP ${res.status} — ${snippet}`);
        break;
      } catch (err) {
        console.warn(
          `[Qualitative] Gemini (${model}) exception for ${label}:`,
          err instanceof Error ? err.message : err
        );
        if (attempt === 0) {
          await sleep(2000);
          continue;
        }
        break;
      }
    }
  }
  return null;
}

async function scoreWithAnthropic(prompt: string, apiKey: string): Promise<LlmScoreResponse | null> {
  const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 400,
      temperature: 0,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = data.content?.find((c) => c.type === 'text')?.text;
  return text ? parseLlmJson(text) : null;
}

function buildBaselineEntry(ticker: string, nowIso: string): QualitativeAssetScore {
  return {
    ticker,
    score: 0,
    rawScore: 0,
    timeWeight: 1,
    sentiment: 'NEUTRAL',
    rationale: 'No active AI news modifier yet — showing pure numerical quant score.',
    catalysts: [],
    source: 'Neutral Baseline',
    updatedAt: nowIso,
  };
}

export function loadQualitativeScores(): QualitativeScoresFile | null {
  const existing = loadExistingFile();
  if (!existing) return null;
  const nowMs = Date.now();
  const scores: Record<string, QualitativeAssetScore> = {};
  for (const [ticker, entry] of Object.entries(existing.scores ?? {})) {
    if (entry.rawScore !== 0) {
      const latestDate = entry.catalysts?.[0]?.date ?? entry.updatedAt.slice(0, 10);
      const timeWeight = computeTimeWeight(latestDate, nowMs);
      const decayed = round1(clamp(-MAX_MODIFIER, MAX_MODIFIER, entry.rawScore * timeWeight));
      scores[ticker] = {
        ...entry,
        timeWeight,
        score: decayed,
        sentiment: sentimentForScore(decayed),
      };
    } else {
      scores[ticker] = entry;
    }
  }
  return {
    ...existing,
    scores,
  };
}

export interface RefreshQualitativeOptions {
  geminiKey?: string;
  anthropicKey?: string;
  finnhubKey?: string;
  skipFetch?: boolean;
}

export async function refreshQualitativeScores(
  options: RefreshQualitativeOptions = {}
): Promise<QualitativeScoresFile> {
  const now = new Date();
  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  const geminiKey = (options.geminiKey ?? process.env.GEMINI_API_KEY)?.trim();
  const anthropicKey = (options.anthropicKey ?? process.env.ANTHROPIC_API_KEY)?.trim();
  const finnhubKey = (options.finnhubKey ?? process.env.FINNHUB_API_KEY)?.trim();
  const skipFetch = options.skipFetch ?? process.env.SKIP_QUALITATIVE_FETCH === '1';

  const existing = loadExistingFile();
  const scores: Record<string, QualitativeAssetScore> = {};

  if (!geminiKey && !anthropicKey) {
    console.log(
      '[Qualitative] No GEMINI_API_KEY or ANTHROPIC_API_KEY set; keeping neutral/existing baseline.'
    );
    let updatedHeadlines = 0;
    for (const asset of CORE_UNIVERSE) {
      const prev = existing?.scores?.[asset.ticker];
      if (prev && prev.rawScore !== 0) {
        const latestDate = prev.catalysts[0]?.date ?? prev.updatedAt.slice(0, 10);
        const timeWeight = computeTimeWeight(latestDate, nowMs);
        const decayed = round1(clamp(-MAX_MODIFIER, MAX_MODIFIER, prev.rawScore * timeWeight));
        scores[asset.ticker] = {
          ...prev,
          timeWeight,
          score: decayed,
          sentiment: sentimentForScore(decayed),
        };
        continue;
      }

      if (skipFetch) {
        scores[asset.ticker] = prev ?? buildBaselineEntry(asset.ticker, nowIso);
        continue;
      }

      const headlines = await fetchHeadlines(asset.ticker, asset.name, finnhubKey);
      if (headlines.length > 0) {
        updatedHeadlines++;
        const catalysts: QualitativeCatalyst[] = headlines.slice(0, 3).map((h) => ({
          headline: h.headline,
          date: h.date,
          source: h.source,
          impact: 0,
          url: h.url,
        }));
        scores[asset.ticker] = {
          ticker: asset.ticker,
          score: 0,
          rawScore: 0,
          timeWeight: 1,
          sentiment: 'NEUTRAL',
          rationale: 'Recent headlines collected. Add GEMINI_API_KEY or ANTHROPIC_API_KEY to enable AI scoring.',
          catalysts,
          source: finnhubKey ? 'Finnhub News (Unscored)' : 'Google News RSS (Unscored)',
          updatedAt: nowIso,
        };
      } else {
        scores[asset.ticker] = prev ?? buildBaselineEntry(asset.ticker, nowIso);
      }
    }

    const out: QualitativeScoresFile = {
      generatedAt: nowIso,
      model: 'none',
      mode: updatedHeadlines > 0 ? 'HEADLINE_ONLY' : 'NEUTRAL_BASELINE',
      halfLifeDays: HALF_LIFE_DAYS,
      scores,
    };
    writeOutput(out);
    console.log(
      `[Qualitative] Wrote ${Object.keys(scores).length} entries (mode=${out.mode}, headlines=${updatedHeadlines}).`
    );
    return out;
  }

  const providerLabel = geminiKey ? 'Gemini AI' : 'Claude AI';
  const modelLabel = geminiKey
    ? process.env.GEMINI_MODEL || 'gemini-2.5-flash'
    : process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5';
  const newsLabel = finnhubKey ? 'Finnhub' : 'Google News RSS';

  let scoredCount = 0;
  let reusedCount = 0;
  let emptyHeadlinesCount = 0;
  let llmFailCount = 0;

  const toScore: BatchAssetInput[] = [];

  for (const asset of CORE_UNIVERSE) {
    const prev = existing?.scores?.[asset.ticker];
    const headlines = await fetchHeadlines(asset.ticker, asset.name, finnhubKey);

    if (headlines.length === 0) {
      emptyHeadlinesCount++;
      if (prev && prev.rawScore !== 0) {
        const latestDate = prev.catalysts[0]?.date ?? prev.updatedAt.slice(0, 10);
        const timeWeight = computeTimeWeight(latestDate, nowMs);
        const decayed = round1(clamp(-MAX_MODIFIER, MAX_MODIFIER, prev.rawScore * timeWeight));
        scores[asset.ticker] = {
          ...prev,
          timeWeight,
          score: decayed,
          sentiment: sentimentForScore(decayed),
        };
      } else {
        scores[asset.ticker] = prev ?? buildBaselineEntry(asset.ticker, nowIso);
      }
      continue;
    }

    // Deduplicate: if top headlines match previous AI run, keep prior raw score and only update decay
    const prevHeadlines = new Set((prev?.catalysts ?? []).map((c) => c.headline.toLowerCase()));
    const hasNewHeadline = headlines.some((h) => !prevHeadlines.has(h.headline.toLowerCase()));
    if (prev && !hasNewHeadline && prev.source.includes('AI')) {
      const latestDate = prev.catalysts[0]?.date ?? nowIso.slice(0, 10);
      const timeWeight = computeTimeWeight(latestDate, nowMs);
      const decayed = round1(clamp(-MAX_MODIFIER, MAX_MODIFIER, prev.rawScore * timeWeight));
      scores[asset.ticker] = {
        ...prev,
        timeWeight,
        score: decayed,
        sentiment: sentimentForScore(decayed),
      };
      reusedCount++;
      continue;
    }

    toScore.push({
      ticker: asset.ticker,
      name: asset.name,
      sector: asset.sector,
      headlines,
    });
  }

  if (geminiKey && toScore.length > 0) {
    const candidateModels = await discoverGeminiModels(geminiKey);
    const BATCH_SIZE = 8;
    for (let i = 0; i < toScore.length; i += BATCH_SIZE) {
      const batch = toScore.slice(i, i + BATCH_SIZE);
      const label = `batch ${Math.floor(i / BATCH_SIZE) + 1} (${batch.map((b) => b.ticker).join(',')})`;
      const prompt = buildBatchPrompt(batch);
      const res = await callGeminiRaw(label, prompt, geminiKey, candidateModels);
      const parsedMap = res ? parseLlmBatchJson(res.text) : {};

      for (const item of batch) {
        const llm = parsedMap[item.ticker.toUpperCase()];
        if (!llm) {
          llmFailCount++;
          scores[item.ticker] = existing?.scores?.[item.ticker] ?? buildBaselineEntry(item.ticker, nowIso);
          continue;
        }
        const latestDate = llm.catalysts[0]?.date ?? item.headlines[0].date;
        const timeWeight = computeTimeWeight(latestDate, nowMs);
        const decayedScore = round1(clamp(-MAX_MODIFIER, MAX_MODIFIER, llm.score * timeWeight));
        const urlByHeadline = new Map(item.headlines.map((h) => [h.headline.toLowerCase(), h.url]));
        const catalysts: QualitativeCatalyst[] = llm.catalysts.map((c) => ({
          ...c,
          url: urlByHeadline.get(c.headline.toLowerCase()),
        }));
        scores[item.ticker] = {
          ticker: item.ticker,
          score: decayedScore,
          rawScore: llm.score,
          timeWeight,
          sentiment: sentimentForScore(decayedScore),
          rationale: llm.rationale,
          catalysts,
          source: `${providerLabel} + ${newsLabel}`,
          updatedAt: nowIso,
        };
        scoredCount++;
      }

      if (i + BATCH_SIZE < toScore.length) await sleep(1500);
    }
  } else if (anthropicKey && toScore.length > 0) {
    for (const item of toScore) {
      const prompt = buildPrompt(item.ticker, item.name, item.sector, item.headlines);
      const llm = await scoreWithAnthropic(prompt, anthropicKey).catch((err) => {
        console.warn(`[Qualitative] Anthropic exception for ${item.ticker}:`, err instanceof Error ? err.message : err);
        return null;
      });
      if (!llm) {
        llmFailCount++;
        scores[item.ticker] = existing?.scores?.[item.ticker] ?? buildBaselineEntry(item.ticker, nowIso);
        continue;
      }
      const latestDate = llm.catalysts[0]?.date ?? item.headlines[0].date;
      const timeWeight = computeTimeWeight(latestDate, nowMs);
      const decayedScore = round1(clamp(-MAX_MODIFIER, MAX_MODIFIER, llm.score * timeWeight));
      const urlByHeadline = new Map(item.headlines.map((h) => [h.headline.toLowerCase(), h.url]));
      const catalysts: QualitativeCatalyst[] = llm.catalysts.map((c) => ({
        ...c,
        url: urlByHeadline.get(c.headline.toLowerCase()),
      }));
      scores[item.ticker] = {
        ticker: item.ticker,
        score: decayedScore,
        rawScore: llm.score,
        timeWeight,
        sentiment: sentimentForScore(decayedScore),
        rationale: llm.rationale,
        catalysts,
        source: `${providerLabel} + ${newsLabel}`,
        updatedAt: nowIso,
      };
      scoredCount++;
    }
  }

  const out: QualitativeScoresFile = {
    generatedAt: nowIso,
    model: geminiKey ? activeGeminiModel : modelLabel,
    mode: 'LIVE_AI',
    halfLifeDays: HALF_LIFE_DAYS,
    scores,
  };
  writeOutput(out);
  console.log(
    `[Qualitative] Completed AI scoring: ${scoredCount} newly scored, ${reusedCount} reused, ${emptyHeadlinesCount} no-headlines, ${llmFailCount} llm-failed (model=${out.model}).`
  );
  return out;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  (process.argv[1].endsWith('generateQualitativeScores.ts') ||
    process.argv[1].endsWith('generateQualitativeScores.js'));

if (isMainModule) {
  refreshQualitativeScores().catch((err) => {
    console.error('[Qualitative] Failed:', err);
    process.exit(1);
  });
}
