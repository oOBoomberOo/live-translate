export interface OcrBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  space?: FreeSpace;
  patch?: Patch;
}

/** Artwork rebuilt where the lettering was, in image pixels. Transparent everywhere else. */
export interface Patch {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Base64 image file. */
  data: string;
  /** Whether white text reads better on it than black. */
  dark: boolean;
}

/** Plain background around a region, in image pixels. Absent when the text sits on artwork. */
export interface FreeSpace {
  color: [number, number, number];
  /** Nothing but that colour surrounds the lettering, so painting over all of it goes unnoticed. */
  plain: boolean;
  /** Alternatives of different proportions, each centred on the region. */
  rects: Array<{ x: number; y: number; width: number; height: number }>;
}

/** Text regions in the pixel space of an `imageWidth` x `imageHeight` image. */
export interface OcrResult {
  boxes: OcrBox[];
  imageWidth: number;
  imageHeight: number;
}

export interface TranslatedBox extends OcrBox {
  translated: string;
}

/** Only regions that need an overlay; text already in the target language is left out. */
export interface TranslatedImage {
  boxes: TranslatedBox[];
  imageWidth: number;
  imageHeight: number;
}

/** User preferences. Safe to hand to content scripts: never contains the API key. */
export interface Settings {
  /** Whether tabs start translated, before any per-tab choice. */
  enabled: boolean;
  sourceLang: string;
  targetLang: string;
  translateImages: boolean;
  /** Translate images a few screens before they are scrolled into view. */
  readAhead: boolean;
  /** Stop reading images after this many in a calendar month. 0 means no limit. */
  monthlyImageLimit: number;
  siteBlocklist: string[];
}

export interface Usage {
  /** Calendar month the counters belong to, as YYYY-MM. */
  month: string;
  images: number;
  characters: number;
}
