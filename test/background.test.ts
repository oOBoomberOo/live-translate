import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersistentCache } from '../src/background/cache';
import { callGoogle, describeGoogleError } from '../src/background/google-api';
import { eraseLettering } from '../src/background/ocr/erase';
import { findFreeSpace, type Pixels } from '../src/background/ocr/free-space';
import { paragraphText, recognizeText, toBoxes } from '../src/background/ocr/google-vision';
import { RequestQueue } from '../src/background/request-queue';
import { isLikelyTargetLanguage, sourceLanguage } from '../src/background/translation/language-match';
import { toBatches } from '../src/background/translation/manager';

describe('PersistentCache', () => {
  const limits = { memory: 2, disk: 3 };

  it('survives a service worker restart', async () => {
    new PersistentCache<string>('translation', limits).set([['a', 'A']], { persist: true });
    await vi.waitFor(async () => {
      expect(await new PersistentCache<string>('translation', limits).get('a')).toBe('A');
    });
  });

  it('keeps private-window content off the disk', async () => {
    const cache = new PersistentCache<string>('translation', limits);
    cache.set([['private', 'P']], { persist: false });
    expect(await cache.get('private')).toBe('P');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await new PersistentCache<string>('translation', limits).get('private')).toBeUndefined();
  });

  it('prunes the least recently used rows', async () => {
    const cache = new PersistentCache<string>('ocr', limits);
    for (const key of ['1', '2', '3', '4', '5']) {
      cache.set([[key, key]], { persist: true });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await cache.prune();
    const kept = await new PersistentCache<string>('ocr', { memory: 9, disk: 9 }).getMany(['1', '2', '3', '4', '5']);
    expect([...kept.keys()].sort()).toEqual(['3', '4', '5']);
  });
});

describe('RequestQueue', () => {
  it('limits concurrency and lets urgent work overtake', async () => {
    const queue = new RequestQueue({ concurrency: 1, perSecond: 100 });
    const order: string[] = [];
    const job = (name: string, urgent: boolean) => queue.run(async () => void order.push(name), urgent);
    await Promise.all([job('first', false), job('ahead 1', false), job('ahead 2', false), job('on screen', true)]);
    expect(order).toEqual(['first', 'on screen', 'ahead 1', 'ahead 2']);
  });

  it('delays work over the rate instead of failing it', async () => {
    vi.useFakeTimers();
    try {
      const queue = new RequestQueue({ concurrency: 10, perSecond: 2 });
      let done = 0;
      const all = Promise.all([1, 2, 3].map(() => queue.run(async () => void done++)));
      await vi.advanceTimersByTimeAsync(500);
      expect(done).toBe(2);
      await vi.advanceTimersByTimeAsync(600);
      expect(done).toBe(3);
      await all;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Google errors', () => {
  const body = (message: string, reason?: string) => ({ error: { message, details: reason ? [{ reason }] : [] } });

  it('names the thing to fix', () => {
    expect(describeGoogleError(400, body('API key not valid.', 'API_KEY_INVALID')).code).toBe('bad-key');
    expect(describeGoogleError(403, body('x', 'SERVICE_DISABLED')).code).toBe('api-disabled');
    expect(describeGoogleError(403, body('Requests are blocked.', 'API_KEY_SERVICE_BLOCKED')).code).toBe('api-disabled');
    expect(describeGoogleError(403, body('This API method requires billing to be enabled.')).code).toBe('billing');
    expect(describeGoogleError(429, body('Quota exceeded')).code).toBe('quota');
  });
});

describe('callGoogle', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('retries a busy server and keeps the key out of the address', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const result = callGoogle('https://example.test/x', {}, 'secret');
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).not.toContain('secret');
  });

  it('does not retry a rejected key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ error: { message: 'API key not valid' } }, { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(callGoogle('https://example.test/x', {}, 'secret')).rejects.toMatchObject({ code: 'bad-key' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('Vision text', () => {
  it('still reads images if Google rejects the trimmed response', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('fields=')
        ? Response.json({ error: { message: 'Invalid field selection' } }, { status: 400 })
        : Response.json({ responses: [{}] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const image = { bytes: new Uint8Array([1]), width: 10, height: 10 } as Parameters<typeof recognizeText>[0];
    expect((await recognizeText(image, 'secret')).boxes).toEqual([]);
    await recognizeText(image, 'secret');
    // Rejected, accepted, then straight to the full response.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    vi.unstubAllGlobals();
  });

  const words = (...items: Array<[string, string?]>) => ({
    words: items.map(([text, type]) => ({
      symbols: [...text].map((ch, i) => ({
        text: ch,
        ...(type && i === text.length - 1 ? { property: { detectedBreak: { type } } } : {}),
      })),
    })),
  });

  it('spaces words the way they were printed', () => {
    expect(paragraphText(words(['Hello'], [',', 'SPACE'], ['world'], ['!', 'LINE_BREAK']))).toBe('Hello, world!');
    expect(paragraphText(words(['trans', 'HYPHEN'], ['late', 'LINE_BREAK']))).toBe('translate');
    expect(paragraphText(words(['안녕', 'SPACE'], ['세상', 'LINE_BREAK']))).toBe('안녕 세상');
    expect(paragraphText(words(['君の', 'LINE_BREAK'], ['名は', 'LINE_BREAK']))).toBe('君の名は');
  });

  it('keeps the spaces of Korean that contains Chinese characters', () => {
    expect(paragraphText(words(['韓國', 'SPACE'], ['사람', 'LINE_BREAK']))).toBe('韓國 사람');
  });

  it('falls back to separate words when there are no paragraphs', () => {
    const at = (x: number) => ({ vertices: [{ x, y: 0 }, { x: x + 40, y: 0 }, { x: x + 40, y: 20 }, { x, y: 20 }] });
    const boxes = toBoxes({
      textAnnotations: [
        { description: 'all of it' },
        { description: 'Bonjour', boundingPoly: at(0) },
        { description: 'toi', boundingPoly: at(45) },
      ],
    });
    expect(boxes.map((b) => b.text)).toEqual(['Bonjour toi']);
  });
});

describe('language check', () => {
  it('does not mistake Japanese for Chinese', () => {
    expect(isLikelyTargetLanguage('東京へ行きたい', 'zh')).toBe(false);
    expect(isLikelyTargetLanguage('我想去东京', 'zh')).toBe(true);
  });
});

describe('batching', () => {
  it('respects Google’s limits on count and size', () => {
    expect(toBatches(Array.from({ length: 300 }, () => 'a')).map((b) => b.length)).toEqual([128, 128, 44]);
    expect(toBatches(['x'.repeat(4000), 'y'.repeat(4000), 'z'])).toHaveLength(2);
    expect(toBatches(['x'.repeat(9000)])).toHaveLength(1);
    expect(toBatches([])).toEqual([]);
  });
});

describe('finding the bubble', () => {
  /** A white 100x100 bubble with a black outline on grey art, with dark lettering in the middle. */
  function bubble(background: number): Pixels {
    const width = 200;
    const data = new Uint8ClampedArray(width * width * 4).fill(128);
    const fill = (x1: number, y1: number, x2: number, y2: number, value: number) => {
      for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) data.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3);
    };
    fill(48, 48, 152, 152, 255 - background);
    fill(50, 50, 150, 150, background);
    fill(92, 65, 108, 135, 255 - background);
    return { data, width, height: width, scale: 1 };
  }
  const lettering = { text: '一緒に帰ろう', x: 92, y: 65, width: 16, height: 70, confidence: 99 };

  it.each([255, 0])('uses the space up to the outline (background %i)', (background) => {
    const space = findFreeSpace(lettering, bubble(background));
    expect(space).toMatchObject({ color: [background, background, background], plain: true });
    for (const rect of space!.rects) {
      expect(rect.width).toBeGreaterThan(80);
      expect(rect.x).toBeGreaterThanOrEqual(50);
      expect(rect.x + rect.width).toBeLessThanOrEqual(150);
      expect(rect.y).toBeGreaterThanOrEqual(50);
    }
  });

  it('reports nothing for lettering drawn on artwork', () => {
    const pixels = bubble(255);
    for (let i = 0; i < pixels.data.length; i += 4) pixels.data.fill((i * 7919) % 256, i, i + 3);
    expect(findFreeSpace(lettering, pixels)).toBeUndefined();
  });
});

describe('eraseLettering', () => {
  const width = 160;
  const height = 200;
  const region = { x: 60, y: 40, width: 40, height: 120 };

  type Shade = (x: number, y: number) => number;
  /** Three crosses with an outline, standing in for a column of characters. */
  const lettering =
    (ink: number, outline: number | null, artwork: Shade): Shade =>
    (x, y) => {
      const dx = Math.abs(x - 80);
      const dy = Math.abs(((y - 40 + 400) % 40) - 20);
      const within = (by: number) => y >= 40 && y < 160 && ((dx <= 2 + by && dy <= 13 + by) || (dy <= 2 + by && dx <= 13 + by));
      if (within(0)) return ink;
      return outline !== null && within(3) ? outline : artwork(x, y);
    };
  const paint = (shade: Shade) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) data.fill(shade(i % width, Math.floor(i / width)), i * 4, i * 4 + 3);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    return { data, width, height };
  };
  const gradient: Shade = (x, y) => 90 + x * 0.4 + y * 0.4;
  const screentone: Shade = (x, y) => (x % 6 < 2 && y % 6 < 2 ? 70 : 235);

  it.each([
    ['black with a white outline', 10, 250],
    ['white with a black outline', 250, 10],
    ['plain black', 10, null],
  ])('restores a gradient under %s lettering', (_name, ink, outline) => {
    const picture = paint(lettering(ink, outline, gradient));
    const { data } = eraseLettering(picture, region, 40);
    let worst = 0;
    let touched = 0;
    for (let i = 0; i < width * height; i++) {
      const alpha = data[i * 4 + 3] / 255;
      if (alpha) touched += 1;
      const shown = data[i * 4] * alpha + picture.data[i * 4] * (1 - alpha);
      worst = Math.max(worst, Math.abs(shown - gradient(i % width, Math.floor(i / width))));
    }
    expect(worst).toBeLessThan(25);
    // The artwork between and around the letters is the original.
    expect(touched).toBeLessThan(region.width * region.height * 0.9);
  });

  it('continues a screentone pattern instead of smearing it', () => {
    const { data } = eraseLettering(paint(lettering(10, 250, screentone)), region, 40);
    let dots = 0;
    let gaps = 0;
    for (let i = 0; i < width * height; i++) {
      if (data[i * 4 + 3] !== 255) continue;
      if (data[i * 4] < 120) dots += 1;
      if (data[i * 4] > 200) gaps += 1;
    }
    expect(dots / (dots + gaps)).toBeGreaterThan(0.06);
    expect(dots / (dots + gaps)).toBeLessThan(0.17); // 4 of every 36 pixels in the pattern.
  });
});

describe('sourceLanguage', () => {
  it.each([
    ['안녕하세요', 'ja', 'ko'],
    ['네', 'auto', 'ko'],
    ['こんにちは', 'ko', 'ja'],
    ['K-POP 아이돌', 'en', 'ko'],
    ['漢字', 'ja', 'ja'],
    ['漢字', 'auto', 'auto'],
    ['Bonjour', 'fr', 'fr'],
  ])('%s with %s selected is sent as %s', (text, selected, expected) => {
    expect(sourceLanguage(text, selected)).toBe(expected);
  });
});
