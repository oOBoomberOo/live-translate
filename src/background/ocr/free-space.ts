/**
 * Finds the empty space around lettering, such as the inside of a speech
 * bubble, so a translation can use the bubble instead of the outline of the
 * original characters.
 */
import type { PreparedImage } from '../../shared/image-prep';
import type { FreeSpace, OcrBox, OcrResult } from '../../shared/types';

/** Reduced size is plenty for finding bubble outlines, and quick to scan. */
const MAX_SAMPLE_PIXELS = 1_000_000;
/** How far a pixel may stray from the background, per channel, and still count as empty. */
const TOLERANCE = 26;
/** Heights to try, as a share of the lettering's own height. */
const HEIGHTS = [1.25, 1, 0.8, 0.6];
const MARGIN = 3;

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  /** Sample pixels per image pixel. */
  scale: number;
}

export async function samplePixels(image: PreparedImage): Promise<Pixels | null> {
  try {
    const scale = Math.min(1, Math.sqrt(MAX_SAMPLE_PIXELS / (image.width * image.height)));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const bitmap = await createImageBitmap(new Blob([image.bytes]), { resizeWidth: width, resizeHeight: height });
    const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    ctx?.drawImage(bitmap, 0, 0);
    bitmap.close();
    return ctx ? { data: ctx.getImageData(0, 0, width, height).data, width, height, scale } : null;
  } catch {
    return null; // Only the layout suffers.
  }
}

export function addFreeSpace(result: OcrResult, pixels: Pixels | null): OcrResult {
  if (!pixels) return result;
  return { ...result, boxes: result.boxes.map((box) => ({ ...box, space: findFreeSpace(box, pixels) })) };
}

export function findFreeSpace(box: OcrBox, pixels: Pixels): FreeSpace | undefined {
  const { scale, width, height } = pixels;
  const left = Math.max(0, Math.floor(box.x * scale) - 2);
  const top = Math.max(0, Math.floor(box.y * scale) - 2);
  const right = Math.min(width - 1, Math.ceil((box.x + box.width) * scale) + 2);
  const bottom = Math.min(height - 1, Math.ceil((box.y + box.height) * scale) + 2);
  if (right - left < 4 || bottom - top < 4) return undefined;

  const color = backgroundColor(pixels, left, top, right, bottom);
  if (!color) return undefined;
  const isEmpty = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    return color.every((channel, i) => Math.abs(pixels.data[at + i] - channel) <= TOLERANCE);
  };
  const columnIsEmpty = (x: number, y1: number, y2: number) => {
    for (let y = y1; y <= y2; y++) if (!isEmpty(x, y)) return false;
    return true;
  };
  const rowIsEmpty = (y: number, x1: number, x2: number) => {
    for (let x = x1; x <= x2; x++) if (!isEmpty(x, y)) return false;
    return true;
  };

  const middle = (top + bottom) / 2;
  const rects = HEIGHTS.flatMap((share) => {
    const half = ((bottom - top) * share) / 2;
    const y1 = Math.max(0, Math.round(middle - half));
    const y2 = Math.min(height - 1, Math.round(middle + half));
    // Growing past the lettering is only allowed over empty rows.
    for (let y = y1; y < top; y++) if (!rowIsEmpty(y, left, right)) return [];
    for (let y = bottom + 1; y <= y2; y++) if (!rowIsEmpty(y, left, right)) return [];
    let x1 = left;
    let x2 = right;
    while (x1 > 0 && columnIsEmpty(x1 - 1, y1, y2)) x1--;
    while (x2 < width - 1 && columnIsEmpty(x2 + 1, y1, y2)) x2++;
    // Stay clear of the outline, but never become narrower than the lettering.
    x1 = Math.min(left, x1 + MARGIN);
    x2 = Math.max(right, x2 - MARGIN);
    // Keep the text centred on the lettering unless the space is lopsided by little.
    const centre = (left + right) / 2;
    const reach = Math.max(right - centre, Math.min(centre - x1, x2 - centre) * 1.25);
    x1 = Math.max(x1, centre - reach);
    x2 = Math.min(x2, centre + reach);
    return [{ x: x1 / scale, y: y1 / scale, width: (x2 - x1) / scale, height: (y2 - y1) / scale }];
  });
  return rects.length > 0 ? { color, rects } : undefined;
}

/** The plain colour framing the lettering, or null when it sits on artwork. */
function backgroundColor(
  { data, width }: Pixels,
  left: number,
  top: number,
  right: number,
  bottom: number,
): [number, number, number] | null {
  const frame: number[] = [];
  for (let x = left; x <= right; x++) frame.push(top * width + x, bottom * width + x);
  for (let y = top; y <= bottom; y++) frame.push(y * width + left, y * width + right);

  const median = (channel: number) => {
    const values = frame.map((at) => data[at * 4 + channel]).sort((a, b) => a - b);
    return values[values.length >> 1];
  };
  const color: [number, number, number] = [median(0), median(1), median(2)];
  const matching = frame.filter((at) => color.every((c, i) => Math.abs(data[at * 4 + i] - c) <= TOLERANCE)).length;
  // Allow for furigana and stray marks touching the frame.
  return matching >= frame.length * 0.92 ? color : null;
}
