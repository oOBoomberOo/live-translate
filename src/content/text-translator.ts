import { ExtensionGoneError, request } from './messaging';
import { directTextNodes, isSkipped, pageReady, type Root } from './dom-utils';
import { injectStyles } from './styles';
import { AppError, needsUser } from '../shared/errors';
import { RTL_LANGUAGES } from '../shared/settings';
import type { Settings } from '../shared/types';

/** Long enough to gather a scroll's worth of elements, too short to notice. */
const BATCH_WINDOW_MS = 25;
/** The service worker already retried quickly; after that, give an outage time to pass. */
const RETRY_MS = 15_000;

interface Original {
  text: string;
  /** What we wrote, or the original itself when no change was needed. */
  shown: string;
}

interface ElementState {
  dir: string | null;
  fontSize: string;
}

/** Translates page text in place as it comes near the screen, and can undo it. */
export class TextTranslator {
  private observer: IntersectionObserver;
  private pending = new Set<Element>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private originals = new WeakMap<Text, Original>();
  private changed = new Map<Element, ElementState>();
  private stopped = false;

  constructor(
    private settings: Settings,
    private onError: (err: unknown) => void,
  ) {
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          this.observer.unobserve(entry.target);
          this.enqueue(entry.target);
        }
      },
      { scrollMargin: '50% 0px 100% 0px' } as IntersectionObserverInit,
    );
  }

  watch(el: Element): void {
    if (directTextNodes(el).some((node) => this.needsWork(node))) this.observer.observe(el);
  }

  /** The page changed text; translate it again unless the change was our own. */
  textChanged(node: Text): void {
    const parent = node.parentElement;
    if (parent && this.needsWork(node) && !isSkipped(parent)) this.watch(parent);
  }

  stop(): void {
    this.stopped = true;
    this.observer.disconnect();
    if (this.timer) clearTimeout(this.timer);
    this.pending.clear();
    for (const [el, state] of this.changed) this.restore(el, state);
    this.changed.clear();
  }

  /** Forget elements the page has thrown away. */
  prune(): void {
    for (const el of this.changed.keys()) if (!el.isConnected) this.changed.delete(el);
  }

  private needsWork(node: Text): boolean {
    return this.originals.get(node)?.shown !== node.data;
  }

  private enqueue(el: Element): void {
    this.pending.add(el);
    this.timer ??= setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, BATCH_WINDOW_MS);
  }

  private async flush(): Promise<void> {
    const jobs: Array<{ el: Element; node: Text; text: string }> = [];
    for (const el of this.pending) {
      for (const node of directTextNodes(el)) {
        if (this.needsWork(node)) jobs.push({ el, node, text: node.data });
      }
    }
    this.pending.clear();
    if (jobs.length === 0) return;

    const texts = [...new Set(jobs.map((job) => job.text.trim()))];
    try {
      const { translations } = await request({
        type: 'TRANSLATE_TEXT',
        texts,
        from: this.settings.sourceLang,
        to: this.settings.targetLang,
      });
      await pageReady;
      if (this.stopped) return;
      const byText = new Map(texts.map((text, i) => [text, translations[i]]));
      this.apply(jobs, byText);
    } catch (err) {
      if (this.stopped) return;
      this.onError(err);
      if (err instanceof ExtensionGoneError) return;
      if (err instanceof AppError && needsUser(err.code)) {
        this.observer.disconnect();
        return;
      }
      setTimeout(() => {
        if (this.stopped) return;
        for (const { el } of jobs) if (el.isConnected) this.observer.observe(el);
      }, RETRY_MS);
    }
  }

  private apply(jobs: Array<{ el: Element; node: Text; text: string }>, byText: Map<string, string | null>): void {
    const touched = new Set<HTMLElement>();
    for (const { el, node, text } of jobs) {
      if (node.data !== text) {
        this.textChanged(node);
        continue;
      }
      const translated = byText.get(text.trim());
      if (translated == null) {
        this.originals.set(node, { text, shown: text });
        continue;
      }
      // Keep surrounding whitespace: it separates this text from inline neighbours.
      const shown = text.replace(text.trim(), () => translated);
      this.originals.set(node, { text, shown });
      if (!this.changed.has(el)) {
        this.changed.set(el, {
          dir: el.getAttribute('dir'),
          fontSize: el instanceof HTMLElement ? el.style.fontSize : '',
        });
        el.setAttribute('data-lt-original', text.trim());
      }
      el.setAttribute('data-lt-done', 'true');
      if (RTL_LANGUAGES.has(this.settings.targetLang)) el.setAttribute('dir', 'rtl');
      node.data = shown;
      if (el instanceof HTMLElement) touched.add(el);
      injectStyles(el.getRootNode() as Root);
    }
    shrinkOverflowing(touched);
  }

  private restore(el: Element, state: ElementState): void {
    for (const child of el.childNodes) {
      const original = child.nodeType === Node.TEXT_NODE ? this.originals.get(child as Text) : undefined;
      if (original && (child as Text).data === original.shown) (child as Text).data = original.text;
    }
    el.removeAttribute('data-lt-done');
    el.removeAttribute('data-lt-original');
    if (state.dir === null) el.removeAttribute('dir');
    else el.setAttribute('dir', state.dir);
    if (el instanceof HTMLElement) el.style.fontSize = state.fontSize;
  }
}

/** Nudge the font down where a longer translation spills out. Reads first, then writes. */
function shrinkOverflowing(elements: Set<HTMLElement>): void {
  const updates: Array<[HTMLElement, string]> = [];
  for (const el of elements) {
    const width = el.getBoundingClientRect().width;
    if (width === 0 || el.scrollWidth <= width * 1.1) continue;
    const style = getComputedStyle(el);
    if (style.overflow !== 'visible') continue;
    const ratio = Math.max(0.85, width / el.scrollWidth);
    updates.push([el, `${Math.floor((parseFloat(style.fontSize) || 16) * ratio)}px`]);
  }
  for (const [el, size] of updates) el.style.fontSize = size;
}
