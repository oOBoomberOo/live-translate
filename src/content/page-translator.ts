import { AppError, needsUser } from '../shared/errors';
import type { Settings } from '../shared/types';
import { showToast, walkElements, type Root } from './dom-utils';
import { ImageTranslator } from './image-translator';
import { ExtensionGoneError } from './messaging';
import { injectStyles, removeStyles } from './styles';
import { TextTranslator } from './text-translator';

/** Keeps one page translated: finds content now and as the page changes, and undoes it all on stop. */
export class PageTranslator {
  private text: TextTranslator;
  private images: ImageTranslator;
  private mutations: MutationObserver;
  private observed = new WeakSet<Root>();
  private roots: Root[] = [];
  private pruneTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(settings: Settings) {
    this.text = new TextTranslator(settings, (err) => this.handleError(err));
    this.images = new ImageTranslator(settings, (err) => this.handleError(err, true));
    this.mutations = new MutationObserver((records) => this.onMutations(records));
    this.observeRoot(document);
    this.scan(document);
  }

  stop(): void {
    this.stopped = true;
    this.mutations.disconnect();
    if (this.pruneTimer) clearTimeout(this.pruneTimer);
    for (const root of this.roots) root.removeEventListener('load', this.onLoad, true);
    this.text.stop();
    this.images.stop();
    removeStyles();
  }

  private observeRoot(root: Root): void {
    if (this.observed.has(root)) return;
    this.observed.add(root);
    this.roots.push(root);
    this.mutations.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['src', 'srcset'],
    });
    // Load events do not bubble, but they can be captured.
    root.addEventListener('load', this.onLoad, true);
  }

  private onLoad = (event: Event): void => {
    if (event.target instanceof HTMLImageElement) this.images.imageLoaded(event.target);
  };

  private scan(node: Node): void {
    walkElements(
      node,
      (el) => {
        if (el instanceof HTMLImageElement) this.images.watch(el);
        else this.text.watch(el);
      },
      (root) => this.observeRoot(root),
    );
  }

  private onMutations(records: MutationRecord[]): void {
    let removed = false;
    for (const { type, target, addedNodes, removedNodes } of records) {
      if (type === 'characterData') {
        this.text.textChanged(target as Text);
      } else if (type === 'attributes') {
        if (target instanceof HTMLImageElement) this.images.sourceChanged(target);
      } else {
        for (const node of addedNodes) {
          if (node.nodeType === Node.TEXT_NODE) this.text.textChanged(node as Text);
          else if (node.isConnected) this.scan(node);
        }
        removed ||= removedNodes.length > 0;
      }
    }
    if (removed) {
      this.pruneTimer ??= setTimeout(() => {
        this.pruneTimer = null;
        this.images.prune();
        this.text.prune();
      }, 100);
    }
  }

  private handleError(err: unknown, fromImage = false): void {
    if (this.stopped) return;
    if (err instanceof ExtensionGoneError) {
      this.stop();
      return;
    }
    const code = err instanceof AppError ? err.code : 'unknown';
    // One unreadable picture is not worth interrupting the reader.
    if (code === 'image' || (fromImage && code === 'unknown')) return;
    injectStyles();
    showToast((err as Error).message);
    if (!needsUser(code)) return;
    // Nothing will work until the user acts; fixing it in Settings restarts this page.
    if (fromImage) this.images.stop();
    if (code !== 'image-limit') this.mutations.disconnect();
  }
}
