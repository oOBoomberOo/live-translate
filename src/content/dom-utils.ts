const SKIP_SELECTOR = [
  'script',
  'style',
  'noscript',
  'code',
  'pre',
  'textarea',
  'input',
  'select',
  'svg',
  'math',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[translate="no"]',
  '.notranslate',
  '[data-lt-skip]',
].join(',');

export type Root = Document | ShadowRoot;

/**
 * Visit every element under `node` whose content may be translated, including
 * open shadow trees, without descending into code, form fields or our own UI.
 */
export function walkElements(node: Node, visit: (el: Element) => void, onShadowRoot: (root: ShadowRoot) => void): void {
  const start = node instanceof Element ? node : null;
  if (start?.closest(SKIP_SELECTOR)) return;

  const handle = (el: Element) => {
    visit(el);
    if (el.shadowRoot) {
      onShadowRoot(el.shadowRoot);
      walkElements(el.shadowRoot, visit, onShadowRoot);
    }
  };
  if (start) handle(start);
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT, (el) =>
    (el as Element).matches(SKIP_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  );
  while (walker.nextNode()) handle(walker.currentNode as Element);
}

export function isSkipped(el: Element): boolean {
  return el.closest(SKIP_SELECTOR) !== null;
}

/** Text nodes directly inside `el` that hold something translatable. */
export function directTextNodes(el: Element): Text[] {
  const nodes: Text[] = [];
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE && isTranslatable((child as Text).data)) nodes.push(child as Text);
  }
  return nodes;
}

/** At least two characters, one of them a letter: skips prices, dates and bullets. */
export function isTranslatable(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length >= 2 && /\p{L}/u.test(trimmed);
}

/**
 * Resolves when it is safe to change the page. Frameworks compare the document
 * with what the server sent while starting up, so changes wait until about the
 * moment Chrome calls "document idle". Work that only reads can start earlier.
 */
export const pageReady: Promise<void> = new Promise((resolve) => {
  if (document.readyState === 'complete') return resolve();
  window.addEventListener('load', () => resolve(), { once: true });
  const soon = () => setTimeout(resolve, 200);
  if (document.readyState === 'interactive') soon();
  else document.addEventListener('DOMContentLoaded', soon, { once: true });
});

const TOAST_REPEAT_MS = 60_000;
const recentToasts = new Map<string, number>();

export function showToast(message: string): void {
  if (window !== window.top) return;
  const now = Date.now();
  if (now - (recentToasts.get(message) ?? -Infinity) < TOAST_REPEAT_MS) return;
  recentToasts.set(message, now);

  document.querySelector('.lt-toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'lt-toast';
  toast.setAttribute('data-lt-skip', '');
  toast.setAttribute('role', 'alert');
  toast.textContent = `Live Translate: ${message}`;
  document.documentElement.appendChild(toast);
  setTimeout(() => toast.remove(), 6000);
}
