/** Where a picture's pixels land inside its element, following CSS object-fit and object-position. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FitInput {
  /** The element's content box. */
  box: Rect;
  naturalWidth: number;
  naturalHeight: number;
  objectFit: string;
  /** Computed value, for example "50% 50%" or "0px 10px". */
  objectPosition: string;
}

export function paintedRect({ box, naturalWidth, naturalHeight, objectFit, objectPosition }: FitInput): Rect {
  const cover = Math.max(box.width / naturalWidth, box.height / naturalHeight);
  const contain = Math.min(box.width / naturalWidth, box.height / naturalHeight);
  let scale: number;
  switch (objectFit) {
    case 'cover':
      scale = cover;
      break;
    case 'contain':
      scale = contain;
      break;
    case 'none':
      scale = 1;
      break;
    case 'scale-down':
      scale = Math.min(1, contain);
      break;
    default:
      return box;
  }
  const width = naturalWidth * scale;
  const height = naturalHeight * scale;
  const [px = '50%', py = '50%'] = objectPosition.split(' ');
  return {
    x: box.x + offset(px, box.width - width),
    y: box.y + offset(py, box.height - height),
    width,
    height,
  };
}

function offset(position: string, free: number): number {
  const value = parseFloat(position);
  if (Number.isNaN(value)) return free / 2;
  return position.endsWith('%') ? (free * value) / 100 : value;
}

/** The visible part of `rect`, or null when it lies outside `bounds`. */
export function clip(rect: Rect, bounds: Rect): Rect | null {
  const x = Math.max(rect.x, bounds.x);
  const y = Math.max(rect.y, bounds.y);
  const width = Math.min(rect.x + rect.width, bounds.x + bounds.width) - x;
  const height = Math.min(rect.y + rect.height, bounds.y + bounds.height) - y;
  return width > 1 && height > 1 ? { x, y, width, height } : null;
}

export interface BubbleText {
  rect: Rect;
  original: string;
  translated: string;
  /** Empty areas around the region that the translation may use instead. */
  spaces?: Rect[];
}

/** Average advance of a character and height of a line, as a share of the font size. */
const CHAR_WIDTH = 0.56;
const WIDE_CHAR_WIDTH = 1;
const LINE_HEIGHT = 1.15;
const COMFORTABLE_LINE_CHARS = 11;
const MIN_READABLE_FONT = 12;
/** Latin letters look as large as Chinese or Japanese ones at about this share of the size. */
const LATIN_TO_CJK_SIZE = 0.8;
const GAP = 4;
export const MIN_FONT_PX = 10;

const WIDE_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** Tall/narrow regions, almost always vertical Japanese or Chinese lettering. */
export function isTall({ width, height }: Rect): boolean {
  return height / Math.max(1, width) > 1.4;
}

/** Regions whose translation needs lines longer than the original lettering left room for. */
function needsRoom({ rect, original }: BubbleText): boolean {
  // Several short vertical columns can add up to a squarish region.
  return isTall(rect) || (WIDE_SCRIPT.test(original) && rect.height / rect.width > 0.7);
}

/** Size of the original lettering, taking its characters to be square and to fill the region. */
export function glyphSize({ rect, original }: BubbleText): number {
  const characters = Math.max(1, original.replace(/\s/g, '').length);
  return Math.min(rect.width, Math.sqrt((rect.width * rect.height) / characters));
}

/** Font size that matches the original lettering, as the upper limit for its translation. */
export function preferredFontSize(item: BubbleText): number {
  const { rect, original, translated } = item;
  let size: number;
  if (isTall(rect) || WIDE_SCRIPT.test(original)) {
    size = glyphSize(item) * (WIDE_SCRIPT.test(translated) ? 0.92 : LATIN_TO_CJK_SIZE);
  } else {
    // Match original line height closely — poster glyphs sit near the box.
    size = (rect.height / estimateLineCount(original, rect.width, rect.height)) * 0.95;
  }
  return Math.max(MIN_FONT_PX, Math.round(size));
}

/** Infer how many visual lines the original text occupied in this box. */
export function estimateLineCount(original: string, width: number, height: number): number {
  const text = original.replace(/\s+/g, '');
  // Short wide boxes are almost always a single speech / title line.
  if (!text || height <= width * 0.55) return 1;
  // Prefer 1 line when the text is short enough to fit as a title.
  const charsPerLine = Math.max(1, Math.floor(width / Math.max(1, height * 0.9 * 0.55)));
  if (text.length <= charsPerLine * 1.15) return 1;
  return Math.max(1, Math.ceil(text.length / charsPerLine));
}

/** Largest font, up to `max`, at which the text should fit. An estimate: the browser has the final say. */
export function estimateFont(text: string, { width, height }: Rect, max: number): number {
  const wide = WIDE_SCRIPT.test(text);
  const words = wide ? [...text] : text.split(/\s+/);
  for (let font = max; font > MIN_FONT_PX; font--) {
    const perLine = Math.floor((width - 6) / (font * (wide ? WIDE_CHAR_WIDTH : CHAR_WIDTH)));
    let lines = 1;
    let used = 0;
    let fits = true;
    for (const word of words) {
      if (word.length > perLine) fits = false;
      const next = used === 0 ? word.length : used + (wide ? 0 : 1) + word.length;
      if (next > perLine) {
        lines += 1;
        used = word.length;
      } else {
        used = next;
      }
    }
    if (fits && lines * font * LINE_HEIGHT <= height) return font;
  }
  return MIN_FONT_PX;
}

/** Decide where each translation goes. */
export function placeTranslations(items: BubbleText[], bounds: Rect): Rect[] {
  const widened = widenNarrowRegions(items, bounds);
  return items.map((item, i) => {
    if (!item.spaces?.length) return widened[i];
    const max = preferredFontSize(item);
    const text = item.translated.trim();
    // Stay on the original lettering when that works as well as anywhere else.
    let best = item.rect;
    let bestFont = estimateFont(text, item.rect, max);
    for (const space of item.spaces) {
      const font = estimateFont(text, space, max);
      if (font > bestFont) {
        best = space;
        bestFont = font;
      }
    }
    return best;
  });
}

/**
 * Vertical lettering leaves a region far too narrow for the horizontal text
 * that replaces it. Widen such regions around their centre until lines have a
 * comfortable length, for lettering drawn straight onto
 * artwork, where there is no bubble to use. They never run into another region or past the picture's edge, and
 * always keep covering the original lettering.
 */
export function widenNarrowRegions(items: BubbleText[], bounds: Rect): Rect[] {
  return items.map((item) => {
    const { rect } = item;
    if (!needsRoom(item)) return rect;

    const text = item.translated.trim();
    const wide = WIDE_SCRIPT.test(text);
    const font = Math.max(MIN_READABLE_FONT, preferredFontSize(item));
    const charWidth = font * (wide ? WIDE_CHAR_WIDTH : CHAR_WIDTH);
    const longestWord = wide ? 1 : Math.max(...text.split(/\s+/).map((word) => word.length));
    const lineChars = Math.max(longestWord, Math.min(text.length, wide ? 6 : COMFORTABLE_LINE_CHARS));
    // Wide enough for that line length, and for all the text to fit the height with room for ragged ends.
    const byHeight = (text.length * charWidth * font * LINE_HEIGHT * 1.25) / rect.height;
    const wanted = Math.max(rect.width, lineChars * charWidth + 6, byHeight);

    let left = bounds.x;
    let right = bounds.x + bounds.width;
    for (const neighbour of items) {
      const other = neighbour.rect;
      if (other === rect || other.y >= rect.y + rect.height || other.y + other.height <= rect.y) continue;
      // Two widened neighbours share the space between them.
      const share = needsRoom(neighbour) ? 0.5 : 1;
      if (other.x >= rect.x + rect.width) {
        right = Math.min(right, rect.x + rect.width + (other.x - rect.x - rect.width) * share - GAP / 2);
      } else if (other.x + other.width <= rect.x) {
        left = Math.max(left, rect.x - (rect.x - other.x - other.width) * share + GAP / 2);
      }
    }
    left = Math.min(left, rect.x);
    right = Math.max(right, rect.x + rect.width);

    const width = Math.min(wanted, right - left);
    const centred = rect.x + rect.width / 2 - width / 2;
    return { ...rect, x: Math.min(Math.max(centred, left), right - width), width };
  });
}
