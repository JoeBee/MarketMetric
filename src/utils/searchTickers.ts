export const SAVED_SEARCH_TICKERS_KEY = 'mm_saved_search_tickers_v1';

export function loadSavedSearchTickers(): string[] {
  try {
    const raw = localStorage.getItem(SAVED_SEARCH_TICKERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((t) => (typeof t === 'string' ? t.trim().toUpperCase() : ''))
      .filter(Boolean)
      .filter((t, idx, arr) => arr.indexOf(t) === idx);
  } catch {
    return [];
  }
}

export function persistSearchTickers(tickers: string[]): void {
  try {
    if (tickers.length === 0) {
      localStorage.removeItem(SAVED_SEARCH_TICKERS_KEY);
    } else {
      localStorage.setItem(SAVED_SEARCH_TICKERS_KEY, JSON.stringify(tickers));
    }
  } catch {
    // Ignore storage quota/privacy errors
  }
}
