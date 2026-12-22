import { AppError } from '../../shared/errors';
import { toBase64, type PreparedImage } from '../../shared/image-prep';
import { groupOcrBoxes, mergeVerticalBubbleColumns } from '../../shared/ocr-group';
import type { OcrBox, OcrResult } from '../../shared/types';
import { callGoogle, describeGoogleError } from '../google-api';

/** Leaves out per-letter geometry, which is most of a full response. */
const FIELDS =
  'responses(error,textAnnotations(description,boundingPoly),fullTextAnnotation/pages(blocks/paragraphs(' +
  'boundingBox,confidence,words/symbols(text,property/detectedBreak/type))))';
const ENDPOINT = 'https://vision.googleapis.com/v1/images:annotate';
let trimResponses = true;

interface Polygon {
  vertices?: Array<{ x?: number; y?: number }>;
}

export interface VisionParagraph {
  boundingBox?: Polygon;
  confidence?: number;
  words?: Array<{
    symbols?: Array<{ text?: string; property?: { detectedBreak?: { type?: string } } }>;
  }>;
}

export interface VisionAnnotation {
  error?: { code?: number; message?: string };
  fullTextAnnotation?: { pages?: Array<{ blocks?: Array<{ paragraphs?: VisionParagraph[] }> }> };
  textAnnotations?: Array<{ description?: string; boundingPoly?: Polygon }>;
}

/** The trimmed response only saves time, so images must still be read if Google ever rejects the trimming. */
async function annotate(body: unknown, key: string): Promise<{ responses?: VisionAnnotation[] }> {
  if (!trimResponses) return callGoogle(ENDPOINT, body, key);
  try {
    return await callGoogle(`${ENDPOINT}?fields=${encodeURIComponent(FIELDS)}`, body, key);
  } catch (err) {
    if (!(err instanceof AppError) || err.status !== 400) throw err;
    const response = await callGoogle<{ responses?: VisionAnnotation[] }>(ENDPOINT, body, key);
    trimResponses = false;
    return response;
  }
}

export async function recognizeText(image: PreparedImage, sourceLang: string, key: string): Promise<OcrResult> {
  const response = await annotate(
    {
      requests: [
        {
          image: { content: toBase64(image.bytes) },
          // Document text gives paragraph/block structure — better for manga bubbles.
          features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
          imageContext: { languageHints: languageHints(sourceLang) },
        },
      ],
    },
    key,
  );
  const annotation = response.responses?.[0] ?? {};
  // Vision reports a failed image inside a successful response. It must not be cached as "no text".
  if (annotation.error) {
    if (annotation.error.code === 3) throw new AppError('image', 'Google could not read this image');
    throw describeGoogleError(annotation.error.code === 8 ? 429 : 500, { error: annotation.error });
  }
  return { boxes: toBoxes(annotation), imageWidth: image.width, imageHeight: image.height };
}

export function toBoxes(annotation: VisionAnnotation): OcrBox[] {
  // Prefer Vision's paragraph-level boxes. Regrouping horizontal paragraphs can
  // bridge separate speech bubbles, but vertical JP columns inside one bubble
  // must be merged or English overlays become letter-thin strips.
  const paragraphs = (annotation.fullTextAnnotation?.pages?.[0]?.blocks ?? [])
    .flatMap((block) => block.paragraphs ?? [])
    .flatMap((paragraph): OcrBox[] => {
      const text = paragraphText(paragraph);
      const bounds = polygonBounds(paragraph.boundingBox);
      if (!text || !bounds) return [];
      return [{ text, ...bounds, confidence: Math.round((paragraph.confidence ?? 0.9) * 100) }];
    });
  if (paragraphs.length > 0) return mergeVerticalBubbleColumns(paragraphs);

  // Fallback: the first annotation is the full text, the rest are single words.
  const words = (annotation.textAnnotations ?? []).slice(1).flatMap((item): OcrBox[] => {
    const bounds = polygonBounds(item.boundingPoly);
    return bounds ? [{ text: item.description ?? '', ...bounds, confidence: 90 }] : [];
  });
  return mergeVerticalBubbleColumns(groupOcrBoxes(words));
}

/** Rebuild a paragraph using the breaks Vision detected, so punctuation and Korean keep their spacing. */
export function paragraphText(paragraph: VisionParagraph): string {
  const words = paragraph.words ?? [];
  const plain = words.map((word) => (word.symbols ?? []).map((s) => s.text ?? '').join(''));
  // Chinese and Japanese do not separate words, and a line break is not a space either.
  if (/[\u3040-\u30ff\u3400-\u9fff]/.test(plain.join(''))) return plain.join('').trim();

  let text = '';
  let sawBreak = false;
  for (const symbol of words.flatMap((word) => word.symbols ?? [])) {
    text += symbol.text ?? '';
    const type = symbol.property?.detectedBreak?.type;
    if (!type) continue;
    sawBreak = true;
    if (type !== 'HYPHEN') text += ' ';
  }
  return (sawBreak ? text : plain.join(' ')).trim();
}

function polygonBounds(polygon: Polygon | undefined) {
  const vertices = polygon?.vertices ?? [];
  if (vertices.length < 2) return null;
  const xs = vertices.map((v) => v.x ?? 0);
  const ys = vertices.map((v) => v.y ?? 0);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const width = Math.max(...xs) - x;
  const height = Math.max(...ys) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

export function languageHints(sourceLang: string): string[] {
  // Chinese, Japanese and English are the common cases for comics.
  return [...new Set([...(sourceLang === 'auto' ? [] : [sourceLang]), 'zh', 'ja', 'en'])];
}
