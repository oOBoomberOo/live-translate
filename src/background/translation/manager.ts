import { PersistentCache } from '../cache';
import { callGoogle } from '../google-api';
import { RequestQueue } from '../request-queue';
import { addUsage } from '../../shared/usage';
import { isLikelyTargetLanguage, sourceLanguage } from './language-match';

const ENDPOINT = 'https://translation.googleapis.com/language/translate/v2';
const MAX_BATCH_TEXTS = 128;
const MAX_BATCH_CHARACTERS = 5_000;

export interface TranslateOptions {
  from: string;
  to: string;
  key: string;
  urgent: boolean;
  /** False for private windows, whose content must not reach the disk. */
  persist: boolean;
}

export const translationCache = new PersistentCache<string>('translation', { memory: 5_000, disk: 50_000 });
const queue = new RequestQueue({ concurrency: 8, perSecond: 20 });
/** Texts being translated right now, so that asking twice is never billed twice. */
const inFlight = new Map<string, Promise<string>>();

const baseLanguage = (code: string) => code.toLowerCase().split('-')[0];

/** Translate each text; `null` marks one that already reads in the target language. */
export async function translateTexts(texts: string[], options: TranslateOptions): Promise<Array<string | null>> {
  const { to } = options;
  const source = (text: string) => sourceLanguage(text, options.from);
  const wanted = new Set(
    texts.filter((text) => baseLanguage(source(text)) !== baseLanguage(to) && !isLikelyTargetLanguage(text, to)),
  );
  if (wanted.size === 0) return texts.map(() => null);

  const cacheKey = (text: string) => `${source(text)}|${to}|${text}`;
  const cached = await translationCache.getMany([...wanted].map(cacheKey));
  const translations = new Map<string, string>();
  const missing = new Map<string, string[]>();
  const underway: Array<Promise<unknown>> = [];
  for (const text of wanted) {
    const hit = cached.get(cacheKey(text));
    const running = inFlight.get(cacheKey(text));
    if (hit !== undefined) translations.set(text, hit);
    else if (running) underway.push(running.then((translated) => translations.set(text, translated)));
    else missing.set(source(text), [...(missing.get(source(text)) ?? []), text]);
  }

  const batches = [...missing].flatMap(([from, group]) => toBatches(group).map((batch) => ({ from, batch })));
  for (const { from, batch } of batches) {
    const request = queue.run(() => requestTranslation(batch, { ...options, from }), options.urgent).then((translated) => {
      translationCache.set(
        batch.map((text, i) => [cacheKey(text), translated[i]]),
        options,
      );
      return translated;
    });
    batch.forEach((text, i) => {
      const one = request.then((translated) => translated[i]);
      inFlight.set(cacheKey(text), one);
      underway.push(one.then((translated) => translations.set(text, translated)));
      void one.catch(() => {}).finally(() => inFlight.delete(cacheKey(text)));
    });
  }
  await Promise.all(underway);

  return texts.map((text) => {
    const translated = translations.get(text);
    return translated === undefined || translated === text ? null : translated;
  });
}

export function toBatches(texts: string[]): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let characters = 0;
  for (const text of texts) {
    if (batch.length === MAX_BATCH_TEXTS || (batch.length > 0 && characters + text.length > MAX_BATCH_CHARACTERS)) {
      batches.push(batch);
      batch = [];
      characters = 0;
    }
    batch.push(text);
    characters += text.length;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

export async function requestTranslation(
  texts: string[],
  { from, to, key }: Pick<TranslateOptions, 'from' | 'to' | 'key'>,
): Promise<string[]> {
  const response = await callGoogle<{ data: { translations: Array<{ translatedText: string }> } }>(
    ENDPOINT,
    { q: texts, target: to, format: 'text', ...(from === 'auto' ? {} : { source: from }) },
    key,
  );
  void addUsage({ characters: texts.reduce((sum, text) => sum + text.length, 0) });
  return texts.map((text, i) => response.data.translations[i]?.translatedText ?? text);
}
