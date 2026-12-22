import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  enabled: false,
  sourceLang: 'auto',
  targetLang: 'en',
  translateImages: true,
  readAhead: true,
  monthlyImageLimit: 0,
  siteBlocklist: [],
};

export const LANGUAGES: Array<{ code: string; name: string }> = [
  { code: 'auto', name: 'Auto-detect' },
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'it', name: 'Italian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'ru', name: 'Russian' },
  { code: 'ja', name: 'Japanese' },
  { code: 'ko', name: 'Korean' },
  { code: 'zh', name: 'Chinese' },
  { code: 'ar', name: 'Arabic' },
  { code: 'hi', name: 'Hindi' },
  { code: 'th', name: 'Thai' },
  { code: 'vi', name: 'Vietnamese' },
];

export const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur']);

/**
 * Images whose *larger* displayed edge is below this (CSS px) are treated as
 * thumbnails and deferred until enlarged.
 */
export const MIN_OCR_DISPLAY_EDGE_PX = 300;

/** Minimum on-screen area (px²) — defers very thin strips even if one edge is long. */
export const MIN_OCR_DISPLAY_AREA_PX = 70_000;

/** Source images smaller than this on either edge are icons or spacers, not content. */
export const MIN_SOURCE_EDGE_PX = 48;

const SETTINGS_KEY = 'settings';
const API_KEY = 'googleApiKey';

/** Keep only known fields of the right type, so old or damaged data cannot break the extension. */
export function normalizeSettings(raw: unknown): Settings {
  const input = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    const value = input[key];
    if (typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback)) result[key] = value;
  }
  const settings = result as unknown as Settings;
  settings.siteBlocklist = settings.siteBlocklist.filter((site) => typeof site === 'string');
  settings.monthlyImageLimit = Math.max(0, Math.floor(settings.monthlyImageLimit) || 0);
  return settings;
}

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.sync.get(SETTINGS_KEY);
  return normalizeSettings(stored[SETTINGS_KEY]);
}

export async function updateSettings(changes: Partial<Settings>): Promise<void> {
  const current = await getSettings();
  await chrome.storage.sync.set({ [SETTINGS_KEY]: normalizeSettings({ ...current, ...changes }) });
}

/**
 * The key lives in `storage.local`, which content scripts are locked out of,
 * and is never synced. Version 1 kept it in synced settings; move it over.
 */
export async function getApiKey(): Promise<string> {
  const local = await chrome.storage.local.get(API_KEY);
  if (typeof local[API_KEY] === 'string') return local[API_KEY];

  const synced = (await chrome.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY] as
    | { apiKeys?: { google?: string; googleVision?: string } }
    | undefined;
  if (!synced?.apiKeys) return '';
  const legacy = synced.apiKeys.google || synced.apiKeys.googleVision || '';
  await setApiKey(legacy);
  await chrome.storage.sync.set({ [SETTINGS_KEY]: normalizeSettings(synced) });
  return legacy;
}

export async function setApiKey(key: string): Promise<void> {
  await chrome.storage.local.set({ [API_KEY]: key.trim() });
}

export function isSettingsChange(changes: Record<string, unknown>, area: string): boolean {
  return (area === 'sync' && SETTINGS_KEY in changes) || (area === 'local' && API_KEY in changes);
}

/** Accept what people paste ("https://www.example.com/page") and store the bare host. */
export function normalizeSite(entry: string): string {
  const trimmed = entry.trim().toLowerCase();
  if (!trimmed) return '';
  try {
    return new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function isSiteBlocked(hostname: string, blocklist: string[]): boolean {
  return blocklist.some((site) => hostname === site || hostname.endsWith(`.${site}`));
}
