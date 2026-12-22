/** Works out, for each region of lettering, how to clear it and where its translation can go. */
import { toBase64, type PreparedImage } from '../../shared/image-prep';
import { glyphSize } from '../../shared/ocr-group';
import type { OcrBox, OcrResult, Patch } from '../../shared/types';
import { eraseLettering } from './erase';
import { findFreeSpace, samplePixels, type Pixels } from './free-space';

/** Larger lettering is rebuilt at reduced size, which keeps posters from taking seconds. */
const MAX_GLYPH = 32;
/** So are large areas, down to the size at which strokes run together. */
const MAX_PIXELS = 24_000;
const MIN_GLYPH = 18;

export interface Backdrop {
  picture: ImageBitmap;
  pixels: Pixels | null;
}

export async function openBackdrop(image: PreparedImage): Promise<Backdrop | null> {
  try {
    const picture = await createImageBitmap(new Blob([image.bytes]));
    return { picture, pixels: samplePixels(picture) };
  } catch {
    return null; // Only the looks suffer.
  }
}

export async function addBackdrops(result: OcrResult, backdrop: Backdrop | null): Promise<OcrResult> {
  if (!backdrop) return result;
  const { picture, pixels } = backdrop;
  try {
    const boxes: OcrBox[] = [];
    for (const box of result.boxes) {
      const space = pixels ? findFreeSpace(box, pixels) : undefined;
      const patch = space?.plain ? undefined : await makePatch(picture, box, result.boxes);
      boxes.push({ ...box, space, patch });
      // Let requests that arrived in the meantime go first.
      await new Promise((resolve) => setTimeout(resolve));
    }
    return { ...result, boxes };
  } finally {
    picture.close();
  }
}

async function makePatch(picture: ImageBitmap, box: OcrBox, all: OcrBox[]): Promise<Patch | undefined> {
  const glyph = glyphSize(box, box.text);
  // Enough of the surroundings to learn what the artwork looks like.
  const margin = Math.max(12, glyph * 0.7);
  const x = Math.max(0, Math.floor(box.x - margin));
  const y = Math.max(0, Math.floor(box.y - margin));
  const width = Math.min(picture.width, Math.ceil(box.x + box.width + margin)) - x;
  const height = Math.min(picture.height, Math.ceil(box.y + box.height + margin)) - y;
  if (width < 8 || height < 8) return undefined;

  const affordable = Math.max(MIN_GLYPH / glyph, Math.sqrt(MAX_PIXELS / (width * height)));
  const scale = Math.min(1, MAX_GLYPH / glyph, affordable);
  const canvas = new OffscreenCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.drawImage(picture, x, y, width, height, 0, 0, canvas.width, canvas.height);
  const local = (other: OcrBox) => ({
    x: (other.x - x) * scale,
    y: (other.y - y) * scale,
    width: other.width * scale,
    height: other.height * scale,
  });
  const erased = eraseLettering(
    ctx.getImageData(0, 0, canvas.width, canvas.height),
    local(box),
    glyph * scale,
    all.filter((other) => other !== box).map(local),
  );
  ctx.putImageData(new ImageData(erased.data, erased.width, erased.height), 0, 0);
  const file = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  return {
    x,
    y,
    width,
    height,
    data: toBase64(new Uint8Array(await file.arrayBuffer())),
    dark: brightness(erased.data) < 120,
  };
}

/** Average over the pixels that are not transparent. */
function brightness(data: Uint8ClampedArray): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    count += 1;
  }
  return count ? sum / count : 255;
}
