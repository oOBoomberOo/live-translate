import { describe, expect, it } from 'vitest';
import { readImageHeader, targetScale } from '../src/shared/image-prep';
import { mergeVerticalBubbleColumns } from '../src/shared/ocr-group';
import { DEFAULT_SETTINGS, isSiteBlocked, normalizeSettings, normalizeSite } from '../src/shared/settings';
import type { OcrBox } from '../src/shared/types';

describe('settings', () => {
  it('falls back to defaults for missing or damaged values', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ targetLang: 5, siteBlocklist: 'x', readAhead: null })).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ monthlyImageLimit: -3.5 }).monthlyImageLimit).toBe(0);
  });

  it('drops version 1 fields, including the API key', () => {
    const settings = normalizeSettings({ targetLang: 'fr', apiKeys: { google: 'secret' }, provider: 'google' });
    expect(settings.targetLang).toBe('fr');
    expect(JSON.stringify(settings)).not.toContain('secret');
  });

  it('accepts pasted addresses in the blocklist', () => {
    expect(normalizeSite(' https://www.Example.com/a?b ')).toBe('example.com');
    expect(normalizeSite('news.example.com')).toBe('news.example.com');
    expect(normalizeSite('not a site')).toBe('');
  });

  it('blocks a site and its subdomains only', () => {
    expect(isSiteBlocked('m.example.com', ['example.com'])).toBe(true);
    expect(isSiteBlocked('notexample.com', ['example.com'])).toBe(false);
  });
});

describe('image headers', () => {
  const bytes = (...parts: Array<number[] | string>) => {
    const flat = parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p));
    return new Uint8Array([...flat, ...new Array(40).fill(0)]);
  };

  it('reads each supported format', () => {
    const png = bytes([0x89], 'PNG', [13, 10, 26, 10, 0, 0, 0, 13], 'IHDR', [0, 0, 5, 0x78, 0, 0, 7, 0xd0]);
    expect(readImageHeader(png)).toMatchObject({ type: 'png', width: 1400, height: 2000 });
    expect(readImageHeader(bytes('GIF89a', [0x40, 1, 0xf0, 0]))).toMatchObject({ width: 320, height: 240 });
    const webp = bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, 0, 0, 0, 0, 0x77, 5, 0, 0xcf, 7, 0]);
    expect(readImageHeader(webp)).toMatchObject({ type: 'webp', width: 1400, height: 2000, rotated: false });
  });

  it('notices rotated photos, whose stored pixels differ from what is shown', () => {
    const frame = [0xff, 0xc0, 0, 17, 8, 0x07, 0xd0, 0x05, 0x78];
    const exif = [0xff, 0xe1, 0, 34];
    const tiff = [0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    expect(readImageHeader(bytes([0xff, 0xd8], frame))).toEqual({ type: 'jpeg', width: 1400, height: 2000, rotated: false });
    expect(readImageHeader(bytes([0xff, 0xd8], exif, 'Exif', tiff, frame))).toMatchObject({ width: 1400, rotated: true });
  });

  it('rejects anything else', () => {
    expect(readImageHeader(bytes('<!doctype html><title>Login</title>'))).toBeNull();
  });
});

describe('upload size', () => {
  it('leaves normal pages alone, shrinks scans, and keeps long strips readable', () => {
    expect(targetScale(1080, 1600)).toBe(1);
    expect(targetScale(4000, 6000) * 4000).toBeCloseTo(1291, 0);
    expect(targetScale(800, 12000)).toBe(1);
    expect(Math.round(targetScale(1600, 20000) * 1600)).toBe(1000);
  });
});

describe('merging vertical columns', () => {
  const column = (text: string, x: number, y: number, size = 30): OcrBox => ({
    text,
    x,
    y,
    width: size,
    height: size * text.length,
    confidence: 99,
  });

  it('joins the columns of one bubble, right to left', () => {
    const merged = mergeVerticalBubbleColumns([column('探していた', 0, 0), column('ずっと前から', 80, 0), column('君のことを', 40, 0)]);
    expect(merged.map((b) => b.text)).toEqual(['ずっと前から君のことを探していた']);
  });

  it('includes a short last column', () => {
    const merged = mergeVerticalBubbleColumns([column('早く逃げろ', 40, 0), column('！', 0, 0)]);
    expect(merged.map((b) => b.text)).toEqual(['早く逃げろ！']);
  });

  it('keeps separate bubbles apart', () => {
    expect(mergeVerticalBubbleColumns([column('こんにちは', 0, 0), column('さようなら', 200, 0)])).toHaveLength(2);
    expect(mergeVerticalBubbleColumns([column('こんにちは', 0, 0), column('さようなら', 40, 400)])).toHaveLength(2);
  });

  it('leaves neighbouring Korean bubbles apart, since Korean is written in rows', () => {
    expect(mergeVerticalBubbleColumns([column('정말 괜찮아', 0, 0), column('빨리 도망쳐', 40, 0)])).toHaveLength(2);
  });
});
