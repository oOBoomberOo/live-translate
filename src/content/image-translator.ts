import { encodeForOcr, prepareImage, readImageHeader, toBase64, type PreparedImage } from '../shared/image-prep';
import { MIN_SOURCE_EDGE_PX } from '../shared/settings';
import type { Settings, TranslatedImage } from '../shared/types';
import { pageReady } from './dom-utils';
import { preferOcrSourceUrl, shouldDeferImageOcr } from './image-display';
import { showImageStatus } from './image-status';
import { ExtensionGoneError, request } from './messaging';
import { decodePatches, OverlayLayer } from './overlay-layer';

/** Fast results never flash a spinner. */
const STATUS_DELAY_MS = 250;
const READ_AHEAD_MARGIN = '100% 0px 250% 0px';
const DEFAULT_MARGIN = '200px 0px 200px 0px';

/** Images translated at once before they are on screen. More would slow down the ones being read. */
const MAX_AHEAD = 2;

interface Job {
  state: 'working' | 'done' | 'failed';
  urgent: boolean;
  hideStatus?: () => void;
}

/**
 * Finds readable images and puts translated text over them.
 *
 * Work starts as soon as an image's on-screen size is known, which is usually
 * well before the browser has finished downloading it. Images on screen go
 * first; once those are done, work continues a few screens ahead of the reader.
 */
export class ImageTranslator {
  private near = new Set<HTMLImageElement>();
  private jobs = new Map<HTMLImageElement, Job>();
  private layers = new Map<HTMLImageElement, OverlayLayer>();
  private proximity: IntersectionObserver;
  private visibility: IntersectionObserver;
  private sizes: ResizeObserver;
  private stopped = false;

  constructor(
    private settings: Settings,
    private onError: (err: unknown) => void,
  ) {
    const margin = settings.readAhead ? READ_AHEAD_MARGIN : DEFAULT_MARGIN;
    this.proximity = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const img = entry.target as HTMLImageElement;
          if (entry.isIntersecting) {
            this.near.add(img);
            this.sizes.observe(img);
            this.visibility.observe(img);
            if (this.jobs.get(img)?.state === 'failed') this.jobs.delete(img);
            this.consider(img);
          } else {
            this.near.delete(img);
          }
        }
      },
      // Unlike rootMargin, this also reaches into scrolling panels. Setting both would multiply them.
      { scrollMargin: margin } as IntersectionObserverInit,
    );
    this.visibility = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) this.consider(entry.target as HTMLImageElement);
    });
    // Also fires when an image's header arrives and it takes up its real size.
    this.sizes = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const img = target as HTMLImageElement;
        this.layers.get(img)?.refit();
        this.consider(img);
      }
    });
    window.addEventListener('resize', this.refitAll);
  }

  watch(img: HTMLImageElement): void {
    if (this.settings.translateImages) this.proximity.observe(img);
  }

  /** The page pointed this element at another picture, as comic readers do for each page. */
  sourceChanged(img: HTMLImageElement): void {
    this.clear(img);
    this.watch(img);
    // The browser picks the new source in a microtask; look once it has.
    setTimeout(() => this.consider(img));
  }

  imageLoaded(img: HTMLImageElement): void {
    this.consider(img);
  }

  prune(): void {
    for (const img of new Set([...this.near, ...this.jobs.keys(), ...this.layers.keys()])) {
      if (!img.isConnected) {
        this.near.delete(img);
        this.clear(img);
      } else if (this.layers.get(img)?.isDetached()) {
        // The page rebuilt this area and dropped our layer but kept the image.
        this.clear(img);
        this.consider(img);
      }
    }
  }

  stop(): void {
    this.stopped = true;
    this.proximity.disconnect();
    this.visibility.disconnect();
    this.sizes.disconnect();
    window.removeEventListener('resize', this.refitAll);
    for (const img of new Set([...this.jobs.keys(), ...this.layers.keys()])) this.clear(img);
  }

  private refitAll = (): void => {
    for (const layer of this.layers.values()) layer.refit();
  };

  private clear(img: HTMLImageElement): void {
    this.jobs.get(img)?.hideStatus?.();
    this.jobs.delete(img);
    this.layers.get(img)?.remove();
    this.layers.delete(img);
    img.removeAttribute('data-lt-done');
  }

  private consider(img: HTMLImageElement): void {
    if (!this.isCandidate(img)) return;
    const urgent = isOnScreen(img);
    if (!urgent && !this.hasRoomAhead()) return; // startNext() comes back for it.

    const job: Job = { state: 'working', urgent };
    this.jobs.set(img, job);
    void this.process(img, img.currentSrc || img.src, job).finally(() => this.startNext());
  }

  private isCandidate(img: HTMLImageElement): boolean {
    if (this.stopped || !this.near.has(img) || this.jobs.has(img) || !img.isConnected) return false;
    const src = img.currentSrc || img.src;
    if (!src || /^data:image\/svg|\.svg(?:[?#]|$)/i.test(src)) return false;
    if (img.naturalWidth > 0 && Math.min(img.naturalWidth, img.naturalHeight) < MIN_SOURCE_EDGE_PX) return false;
    return !shouldDeferImageOcr(img);
  }

  /** Work ahead only while nothing on screen is waiting, so it never competes for bandwidth. */
  private hasRoomAhead(): boolean {
    let ahead = 0;
    for (const job of this.jobs.values()) {
      if (job.state !== 'working') continue;
      if (job.urgent) return false;
      ahead += 1;
    }
    return ahead < MAX_AHEAD;
  }

  private startNext(): void {
    if (this.stopped || !this.hasRoomAhead()) return;
    const distance = (img: HTMLImageElement) => {
      const { top, bottom } = img.getBoundingClientRect();
      // Readers move down far more often than up.
      return bottom < 0 ? -bottom * 3 : Math.max(0, top - innerHeight);
    };
    const waiting = [...this.near].filter((img) => this.isCandidate(img)).sort((a, b) => distance(a) - distance(b));
    for (const img of waiting.slice(0, MAX_AHEAD)) this.consider(img);
  }

  private async process(img: HTMLImageElement, src: string, job: Job): Promise<void> {
    const isCurrent = () => !this.stopped && this.jobs.get(img) === job;
    const statusTimer = setTimeout(() => {
      void pageReady.then(() => {
        if (isCurrent() && job.state === 'working') job.hideStatus = showImageStatus(img);
      });
    }, STATUS_DELAY_MS);

    try {
      const result = await this.requestTranslation(img, src, job.urgent);
      const [patches] = await Promise.all([decodePatches(result), pageReady, untilPainting(img, isCurrent)]);
      if (!isCurrent()) return;
      if (result.boxes.length > 0) this.layers.set(img, new OverlayLayer(img, result, patches, this.settings.targetLang));
      img.setAttribute('data-lt-done', 'true');
      job.state = 'done';
    } catch (err) {
      if (!isCurrent()) return;
      job.state = 'failed';
      if (!(err instanceof ExtensionGoneError)) console.debug('[Live Translate] Image skipped:', err);
      this.onError(err);
    } finally {
      clearTimeout(statusTimer);
      job.hideStatus?.();
      job.hideStatus = undefined;
    }
  }

  private async requestTranslation(img: HTMLImageElement, src: string, urgent: boolean): Promise<TranslatedImage> {
    const url = new URL(preferOcrSourceUrl(src), location.href).href;
    const hasPageUrl = /^https?:/i.test(url);
    const canSendImage = !hasPageUrl || new URL(url).origin === location.origin;
    const message = {
      type: 'TRANSLATE_IMAGE' as const,
      url: hasPageUrl ? url : '',
      referer: `${location.origin}/`,
      canSendImage,
      from: this.settings.sourceLang,
      to: this.settings.targetLang,
      urgent,
    };

    if (hasPageUrl) {
      const reply = await request(message);
      if (!reply.needImage) return reply.result;
    }
    // Same-site images may need the page's cookies, and blob: images exist only here.
    const image = await readFromPage(img, url);
    if (Math.min(image.width, image.height) < MIN_SOURCE_EDGE_PX) {
      return { boxes: [], imageWidth: image.width, imageHeight: image.height };
    }
    const { bytes, width, height } = image;
    const reply = await request({ ...message, image: { data: toBase64(bytes), width, height } });
    if (reply.needImage) throw new Error('Image was not accepted');
    return reply.result;
  }
}

/** Read an image through the page: the original file if possible, else the painted pixels. */
async function readFromPage(img: HTMLImageElement, url: string): Promise<PreparedImage> {
  try {
    const response = await fetch(url, { cache: 'force-cache' });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (response.ok && readImageHeader(bytes)) return await prepareImage(bytes);
  } catch {
    // Revoked blob: URLs and strict sites land here; the pixels are still on screen.
  }
  await img.decode();
  return encodeForOcr(img, img.naturalWidth, img.naturalHeight);
}

function isOnScreen(img: HTMLImageElement): boolean {
  const rect = img.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
}

/** Wait until the browser has the image's size and starts showing it. */
async function untilPainting(img: HTMLImageElement, isCurrent: () => boolean): Promise<void> {
  while (img.naturalWidth === 0 && isCurrent()) {
    await new Promise((resolve) => setTimeout(resolve, img.complete ? 500 : 50));
  }
}
