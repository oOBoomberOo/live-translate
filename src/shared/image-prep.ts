/**
 * Turns a page image into the smallest upload that still reads well.
 *
 * Upload size dominates the wait for OCR, so an already compact file is sent
 * untouched (no decode, no re-encode) and everything else becomes a JPEG
 * within a pixel budget.
 */
export interface PreparedImage {
  bytes: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
}

export interface ImageHeader {
  type: 'png' | 'jpeg' | 'gif' | 'webp';
  width: number;
  height: number;
  /** EXIF orientation is set, so stored pixels differ from what the page shows. */
  rotated: boolean;
}

const PASS_THROUGH_BYTES = 600_000;
const MAX_PIXELS = 2_500_000;
const JPEG_QUALITY = 0.75;
/** Long webtoon strips keep at least this much width, or the lettering turns to mush. */
const MIN_SHORT_EDGE = 1_000;
/** Vision rejects JSON bodies over 10 MB; base64 adds a third. */
const MAX_UPLOAD_BYTES = 7_000_000;

export async function prepareImage(bytes: Uint8Array<ArrayBuffer>): Promise<PreparedImage> {
  const header = readImageHeader(bytes);
  if (
    header &&
    !header.rotated &&
    bytes.length <= PASS_THROUGH_BYTES &&
    targetScale(header.width, header.height) === 1
  ) {
    return { bytes, width: header.width, height: header.height };
  }

  const bitmap = await createImageBitmap(new Blob([bytes]));
  try {
    return await encodeForOcr(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

export async function encodeForOcr(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
): Promise<PreparedImage> {
  const scale = targetScale(sourceWidth, sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas is unavailable');
  // JPEG has no transparency; without this, transparent art turns black.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);

  let blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
  if (blob.size > MAX_UPLOAD_BYTES) blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.5 });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

export function targetScale(width: number, height: number): number {
  const byPixels = Math.sqrt(MAX_PIXELS / (width * height));
  const byShortEdge = MIN_SHORT_EDGE / Math.min(width, height);
  return Math.min(1, Math.max(byPixels, byShortEdge));
}

/** Read format and size from the first bytes, without decoding the image. */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < 30) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));

  if (view.getUint32(0) === 0x89504e47) {
    return { type: 'png', width: view.getUint32(16), height: view.getUint32(20), rotated: false };
  }
  if (ascii(0, 3) === 'GIF') {
    return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true), rotated: false };
  }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return readWebpHeader(bytes, view, ascii(12, 4));
  if (view.getUint16(0) === 0xffd8) return readJpegHeader(view);
  return null;
}

function readWebpHeader(bytes: Uint8Array, view: DataView, chunk: string): ImageHeader | null {
  const uint24 = (at: number) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
  switch (chunk) {
    case 'VP8 ':
      return {
        type: 'webp',
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
        rotated: false,
      };
    case 'VP8L': {
      const bits = view.getUint32(21, true);
      return { type: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, rotated: false };
    }
    case 'VP8X': {
      const hasExif = (bytes[20] & 0x08) !== 0;
      return { type: 'webp', width: uint24(24) + 1, height: uint24(27) + 1, rotated: hasExif };
    }
    default:
      return null;
  }
}

function readJpegHeader(view: DataView): ImageHeader | null {
  let rotated = false;
  let at = 2;
  while (at + 9 < view.byteLength) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const length = view.getUint16(at + 2);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      return { type: 'jpeg', width: view.getUint16(at + 7), height: view.getUint16(at + 5), rotated };
    }
    if (marker === 0xe1 && exifOrientation(view, at + 4, length - 2) > 1) rotated = true;
    at += 2 + length;
  }
  return null;
}

function exifOrientation(view: DataView, start: number, length: number): number {
  const end = Math.min(view.byteLength, start + length);
  if (start + 14 > end || view.getUint32(start) !== 0x45786966) return 1; // "Exif"
  const tiff = start + 6;
  const little = view.getUint16(tiff) === 0x4949;
  const directory = tiff + view.getUint32(tiff + 4, little);
  if (directory + 2 > end) return 1;
  const count = view.getUint16(directory, little);
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * 12;
    if (entry + 12 > end) return 1;
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
  }
  return 1;
}

export function toBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
