import { describe, expect, it } from 'vitest';
import {
  clip,
  estimateFont,
  paintedRect,
  placeTranslations,
  preferredFontSize,
  widenNarrowRegions,
  type BubbleText,
} from '../src/content/overlay-geometry';

const box = { x: 0, y: 0, width: 400, height: 200 };
const square = { box, naturalWidth: 100, naturalHeight: 100, objectPosition: '50% 50%' };

describe('paintedRect', () => {
  it('follows object-fit', () => {
    expect(paintedRect({ ...square, objectFit: 'fill' })).toEqual(box);
    expect(paintedRect({ ...square, objectFit: 'contain' })).toEqual({ x: 100, y: 0, width: 200, height: 200 });
    expect(paintedRect({ ...square, objectFit: 'cover' })).toEqual({ x: 0, y: -100, width: 400, height: 400 });
    expect(paintedRect({ ...square, objectFit: 'scale-down' })).toEqual({ x: 150, y: 50, width: 100, height: 100 });
  });

  it('follows object-position', () => {
    expect(paintedRect({ ...square, objectFit: 'contain', objectPosition: '0% 0%' }).x).toBe(0);
    expect(paintedRect({ ...square, objectFit: 'contain', objectPosition: '12px 50%' }).x).toBe(12);
  });
});

describe('clip', () => {
  it('keeps the visible part and drops the rest', () => {
    expect(clip({ x: -50, y: 10, width: 100, height: 20 }, box)).toEqual({ x: 0, y: 10, width: 50, height: 20 });
    expect(clip({ x: 500, y: 10, width: 100, height: 20 }, box)).toBeNull();
  });
});

const page = { x: 0, y: 0, width: 600, height: 800 };
const tall = (x: number, translated = 'Let’s go home together.'): BubbleText => ({
  rect: { x, y: 100, width: 24, height: 144 },
  original: '一緒に帰ろう',
  translated,
});

describe('narrow Japanese regions', () => {
  it('become wide enough that no word is split, around the same centre', () => {
    const [rect] = widenNarrowRegions([tall(300)], page);
    expect(rect.width).toBeGreaterThan(24 * 4);
    expect(rect.x + rect.width / 2).toBeCloseTo(312);
  });

  it('stay inside the picture and out of each other', () => {
    const [left, right] = widenNarrowRegions([tall(5), tall(70)], page);
    expect(left.x).toBeGreaterThanOrEqual(0);
    expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  });

  it('leave ordinary horizontal text alone', () => {
    const line = { rect: { x: 10, y: 10, width: 300, height: 30 }, original: 'Bonjour le monde', translated: 'Hello world' };
    expect(widenNarrowRegions([line], page)).toEqual([line.rect]);
  });
});

describe('placeTranslations', () => {
  it('moves into the speech bubble when that makes larger text possible', () => {
    const space = { x: 262, y: 110, width: 100, height: 120 };
    const item = { ...tall(300), spaces: [space] };
    expect(placeTranslations([item], page)).toEqual([space]);
    expect(estimateFont(item.translated, space, preferredFontSize(item))).toBeGreaterThan(15);
  });

  it('stays on the original lettering when the text already fits there', () => {
    const rect = { x: 10, y: 10, width: 300, height: 30 };
    const item = { rect, original: 'Bonjour le monde', translated: 'Hello world', spaces: [{ ...rect, x: 0, width: 320 }] };
    expect(placeTranslations([item], page)).toEqual([rect]);
  });
});
