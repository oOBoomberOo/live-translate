import type { TranslatedBox, TranslatedImage } from '../shared/types';
import type { Root } from './dom-utils';
import { clip, paintedRect, placeTranslations, preferredFontSize, type BubbleText, type Rect } from './overlay-geometry';
import { fitFonts, type FitTarget } from './overlay-text';
import { injectStyles } from './styles';

const EDGES = ['top', 'right', 'bottom', 'left'] as const;
type Edge = (typeof EDGES)[number];
const MIN_RESIZE_PX = 24;

let nextAnchor = 0;

/** Decoded by hand, because a page's security policy can forbid images from `data:` addresses. */
export function decodePatches({ boxes }: TranslatedImage): Promise<Array<ImageBitmap | null>> {
  return Promise.all(
    boxes.map(async ({ patch }) => {
      if (!patch) return null;
      const bytes = Uint8Array.from(atob(patch.data), (c) => c.charCodeAt(0));
      return createImageBitmap(new Blob([bytes])).catch(() => null);
    }),
  );
}

interface Bubble {
  source: TranslatedBox;
  el: HTMLElement;
  text: HTMLElement;
  /** Hides the original lettering: rebuilt artwork, or the bubble's own colour. */
  cover?: HTMLElement;
  /** Set once the reader drags an edge: fractions of the layer, kept across refits. */
  custom?: Rect;
}

/**
 * Translated text over one image.
 *
 * The layer is a sibling placed on top with CSS anchor positioning. The image
 * is never wrapped, moved or resized, so page layout and frameworks that own
 * the image element are left alone.
 */
export class OverlayLayer {
  private el = document.createElement('span');
  private bubbles: Bubble[];
  private anchor = `--lt-image-${++nextAnchor}`;
  private previousAnchor: string;
  private lastSize = '';
  private endDrag: (() => void) | null = null;

  constructor(
    private img: HTMLImageElement,
    private result: TranslatedImage,
    patches: Array<ImageBitmap | null>,
    targetLang: string,
  ) {
    injectStyles(img.getRootNode() as Root);
    const style = getComputedStyle(img);
    this.previousAnchor = img.style.getPropertyValue('anchor-name');
    const pageAnchor = style.getPropertyValue('anchor-name');
    img.style.setProperty(
      'anchor-name',
      pageAnchor && pageAnchor !== 'none' ? `${pageAnchor}, ${this.anchor}` : this.anchor,
    );

    this.el.className = 'lt-overlay-layer';
    this.el.setAttribute('data-lt-skip', '');
    this.el.style.position = style.position === 'fixed' ? 'fixed' : 'absolute';
    if (style.zIndex !== 'auto') this.el.style.zIndex = style.zIndex;
    this.el.lang = targetLang; // Lets the browser hyphenate.
    this.bubbles = result.boxes.map((source, i) => this.createBubble(source, patches[i]));
    // Covers go first so that no cover hides a neighbour's text.
    this.el.append(...this.bubbles.flatMap(({ cover }) => cover ?? []), ...this.bubbles.map(({ el }) => el));
    img.after(this.el);
    this.refit();
  }

  isDetached(): boolean {
    return this.el.previousElementSibling !== this.img;
  }

  /** Match the image's current size and position. Cheap when nothing changed. */
  refit(): void {
    this.align();
    const size = `${this.img.offsetWidth}x${this.img.offsetHeight}`;
    if (size === this.lastSize) return;
    this.lastSize = size;
    this.layOut();
  }

  remove(): void {
    this.endDrag?.();
    this.el.remove();
    if (this.previousAnchor) this.img.style.setProperty('anchor-name', this.previousAnchor);
    else this.img.style.removeProperty('anchor-name');
    if (this.img.getAttribute('style') === '') this.img.removeAttribute('style');
  }

  private align(): void {
    const { style } = this.el;
    style.setProperty('position-anchor', this.anchor);
    style.inset = 'auto';
    style.left = 'anchor(left)';
    style.top = 'anchor(top)';
    style.width = 'anchor-size(width)';
    style.height = 'anchor-size(height)';

    // Anchors cannot reach across some layouts, such as transformed images: place by measurement.
    const want = this.img.getBoundingClientRect();
    const got = this.el.getBoundingClientRect();
    if (Math.abs(want.left - got.left) < 2 && Math.abs(want.top - got.top) < 2 && Math.abs(want.width - got.width) < 2) {
      return;
    }
    style.left = '0';
    style.top = '0';
    style.width = `${this.img.offsetWidth}px`;
    style.height = `${this.img.offsetHeight}px`;
    const origin = this.el.getBoundingClientRect();
    const zoom = origin.width / (this.el.offsetWidth || 1) || 1;
    style.left = `${(want.left - origin.left) / zoom}px`;
    style.top = `${(want.top - origin.top) / zoom}px`;
  }

  private layOut(): void {
    const { img, result } = this;
    const width = img.offsetWidth;
    const height = img.offsetHeight;
    if (!width || !height || !result.imageWidth || !result.imageHeight) return;

    const style = getComputedStyle(img);
    const inset = (side: string) =>
      parseFloat(style.getPropertyValue(`border-${side}-width`)) + parseFloat(style.getPropertyValue(`padding-${side}`)) || 0;
    const content: Rect = {
      x: inset('left'),
      y: inset('top'),
      width: width - inset('left') - inset('right'),
      height: height - inset('top') - inset('bottom'),
    };
    const picture = paintedRect({
      box: content,
      naturalWidth: img.naturalWidth || result.imageWidth,
      naturalHeight: img.naturalHeight || result.imageHeight,
      objectFit: style.objectFit,
      objectPosition: style.objectPosition,
    });
    const scaleX = picture.width / result.imageWidth;
    const scaleY = picture.height / result.imageHeight;

    const place = (r: Rect): Rect => ({
      x: picture.x + r.x * scaleX,
      y: picture.y + r.y * scaleY,
      width: r.width * scaleX,
      height: r.height * scaleY,
    });
    const toLayer = (r: Rect) => clip(place(r), content);

    const visible: Array<BubbleText & { bubble: Bubble }> = [];
    for (const bubble of this.bubbles) {
      const { source, cover } = bubble;
      const rect = toLayer(source);
      for (const el of [bubble.el, cover]) if (el) el.style.display = rect ? '' : 'none';
      if (rect && cover) {
        const margin = { x: rect.x - 2, y: rect.y - 2, width: rect.width + 4, height: rect.height + 4 };
        setBox(cover, source.patch ? place(source.patch) : margin);
      }
      const spaces = source.space?.rects.flatMap((space) => toLayer(space) ?? []);
      if (rect) visible.push({ bubble, rect, spaces, original: source.text, translated: source.translated });
    }

    const rects = placeTranslations(visible, content);
    const targets = visible.map((item, i): FitTarget => {
      const { custom, el, text } = item.bubble;
      const rect = custom
        ? { x: custom.x * width, y: custom.y * height, width: custom.width * width, height: custom.height * height }
        : rects[i];
      setBox(el, rect);
      return { box: el, text, rect, maxFont: preferredFontSize(custom ? { ...item, rect } : item) };
    });
    for (const { target, height: needed } of fitFonts(targets)) {
      // Better to cover a little more of the picture than to cut a sentence off.
      const grown = Math.min(needed, content.height);
      const y = clamp(target.rect.y - (grown - target.rect.height) / 2, content.y, content.y + content.height - grown);
      setBox(target.box, { ...target.rect, y, height: grown });
    }
  }

  private createBubble(source: TranslatedBox, patch: ImageBitmap | null): Bubble {
    const el = document.createElement('span');
    el.className = 'lt-overlay';
    el.dataset.ltOriginalOcr = source.text;
    const text = document.createElement('span');
    text.className = 'lt-overlay-text';
    text.dir = 'auto';
    text.textContent = source.translated.replace(/\s+/g, ' ').trim();
    el.append(text);
    const bubble: Bubble = { source, el, text };
    if (patch) {
      const canvas = document.createElement('canvas');
      canvas.width = patch.width;
      canvas.height = patch.height;
      canvas.getContext('2d')?.drawImage(patch, 0, 0);
      patch.close();
      bubble.cover = canvas;
      el.classList.toggle('lt-overlay--light', source.patch?.dark);
    } else if (source.space) {
      const [r, g, b] = source.space.color;
      bubble.cover = document.createElement('span');
      bubble.cover.style.background = `rgb(${r}, ${g}, ${b})`;
      el.classList.toggle('lt-overlay--light', 0.299 * r + 0.587 * g + 0.114 * b < 128);
    }
    bubble.cover?.classList.add('lt-overlay-cover');
    if (!bubble.cover) el.classList.add('lt-overlay--boxed');
    // On a plain background an outline is invisible, unless its colour differs from the background.
    if (source.space) el.style.setProperty('--lt-outline', `rgb(${source.space.color.join(', ')})`);
    for (const edge of EDGES) {
      const handle = document.createElement('span');
      handle.className = `lt-overlay-resize-handle lt-overlay-resize-handle--${edge}`;
      handle.title = `Drag ${edge} edge to resize`;
      handle.addEventListener('pointerdown', (event) => this.startResize(event, bubble, edge, handle));
      // The image is often a link; dragging a handle must not open it.
      handle.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      el.append(handle);
    }
    return bubble;
  }

  /** Edge grips behave like editor splitters; clicks elsewhere still reach the image. */
  private startResize(event: PointerEvent, bubble: Bubble, edge: Edge, handle: HTMLElement): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.endDrag?.();

    const bounds = { width: this.el.offsetWidth, height: this.el.offsetHeight };
    const start: Rect = {
      x: bubble.el.offsetLeft,
      y: bubble.el.offsetTop,
      width: bubble.el.offsetWidth,
      height: bubble.el.offsetHeight,
    };
    let rect = start;
    const move = (e: PointerEvent) => {
      rect = resizeRect(start, edge, e.clientX - event.clientX, e.clientY - event.clientY, bounds);
      setBox(bubble.el, rect);
    };
    const end = () => {
      this.endDrag = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      bubble.el.classList.remove('is-resizing');
      bubble.custom = {
        x: rect.x / bounds.width,
        y: rect.y / bounds.height,
        width: rect.width / bounds.width,
        height: rect.height / bounds.height,
      };
      this.layOut();
    };
    this.endDrag = end;
    bubble.el.classList.add('is-resizing');
    handle.setPointerCapture(event.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
}

export function resizeRect(
  start: Rect,
  edge: Edge,
  dx: number,
  dy: number,
  bounds: { width: number; height: number },
): Rect {
  const rect = { ...start };
  switch (edge) {
    case 'right':
      rect.width = clamp(start.width + dx, MIN_RESIZE_PX, bounds.width - start.x);
      break;
    case 'bottom':
      rect.height = clamp(start.height + dy, MIN_RESIZE_PX, bounds.height - start.y);
      break;
    case 'left':
      rect.x = clamp(start.x + dx, 0, start.x + start.width - MIN_RESIZE_PX);
      rect.width = start.x + start.width - rect.x;
      break;
    case 'top':
      rect.y = clamp(start.y + dy, 0, start.y + start.height - MIN_RESIZE_PX);
      rect.height = start.y + start.height - rect.y;
      break;
  }
  return rect;
}

function setBox(el: HTMLElement, rect: Rect): void {
  el.style.left = `${rect.x}px`;
  el.style.top = `${rect.y}px`;
  el.style.width = `${rect.width}px`;
  el.style.height = `${rect.height}px`;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
