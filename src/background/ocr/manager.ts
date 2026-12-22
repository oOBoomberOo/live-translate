import { AppError } from '../../shared/errors';
import { prepareImage, type PreparedImage } from '../../shared/image-prep';
import type { TranslateImageMessage } from '../../shared/messages';
import { MIN_SOURCE_EDGE_PX } from '../../shared/settings';
import type { OcrResult, TranslatedImage } from '../../shared/types';
import { PersistentCache } from '../cache';
import { downloadImage } from '../fetch-image';
import { RequestQueue } from '../request-queue';
import { translateTexts } from '../translation/manager';
import { addUsage, getUsage } from '../../shared/usage';
import { addBackdrops, openBackdrop } from './backdrop';
import { recognizeText } from './google-vision';

/** Bump when a change makes previously cached OCR results wrong. */
const CACHE_VERSION = 'v3';

export const ocrCache = new PersistentCache<OcrResult>('ocr', { memory: 300, disk: 3_000 });
const queue = new RequestQueue({ concurrency: 8, perSecond: 15 });
/** The same image requested twice at once (several frames, repeated art) is only read once. */
const inFlight = new Map<string, Promise<OcrResult>>();

export interface ImageContext {
  key: string;
  monthlyImageLimit: number;
  persist: boolean;
}

/** Returns `null` when the page should send the image itself and call again. */
export async function translateImage(
  request: TranslateImageMessage,
  context: ImageContext,
): Promise<TranslatedImage | null> {
  const id = await digest([CACHE_VERSION, request.from, request.url || (request.image?.data ?? '')].join('|'));

  let ocr = await (inFlight.get(id) ?? ocrCache.get(id));
  if (!ocr) {
    if (!request.image && request.canSendImage) return null;
    // Another request may have started while the cache was being read.
    let work = inFlight.get(id);
    if (!work) {
      work = readImage(request, context);
      inFlight.set(id, work);
      void work.catch(() => {}).finally(() => inFlight.delete(id));
      ocr = await work;
      ocrCache.set([[id, ocr]], context);
    } else {
      ocr = await work;
    }
  }

  const translations = await translateBoxes(ocr, request, context);
  return {
    imageWidth: ocr.imageWidth,
    imageHeight: ocr.imageHeight,
    boxes: ocr.boxes.flatMap((box, i) => {
      const translated = translations[i]?.trim();
      return translated ? [{ ...box, translated }] : [];
    }),
  };
}

function translateBoxes({ boxes }: OcrResult, { from, to, urgent }: TranslateImageMessage, context: ImageContext) {
  return translateTexts(
    boxes.map((box) => box.text),
    { from, to, urgent, ...context },
  );
}

async function readImage(request: TranslateImageMessage, context: ImageContext): Promise<OcrResult> {
  if (!context.key) throw new AppError('no-key', 'Add your Google API key in Settings to start translating.');
  const image = await loadImage(request);
  if (Math.min(image.width, image.height) < MIN_SOURCE_EDGE_PX) {
    return { boxes: [], imageWidth: image.width, imageHeight: image.height };
  }
  return queue.run(async () => {
    if (context.monthlyImageLimit > 0 && (await getUsage()).images >= context.monthlyImageLimit) {
      throw new AppError('image-limit', `Your limit of ${context.monthlyImageLimit} images this month is used up.`);
    }
    // Decoding the picture takes a moment of its own, spent while Google is busy.
    const [result, backdrop] = await Promise.all([
      recognizeText(image, request.from, context.key).then((found) => {
        // Translate while the artwork is being rebuilt. The caller picks this up from the queue or the cache.
        void translateBoxes(found, request, context).catch(() => {});
        return found;
      }),
      openBackdrop(image),
    ]);
    void addUsage({ images: 1 });
    return addBackdrops(result, backdrop);
  }, request.urgent);
}

async function loadImage(request: TranslateImageMessage): Promise<PreparedImage> {
  if (request.image) {
    const { data, width, height } = request.image;
    return { bytes: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), width, height };
  }
  const bytes = await downloadImage(request.url, request.referer, request.urgent);
  try {
    return await prepareImage(bytes);
  } catch {
    throw new AppError('image', 'The image format is not supported');
  }
}

async function digest(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
