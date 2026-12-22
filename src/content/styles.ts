import type { Root } from './dom-utils';

const CSS = `
  [data-lt-done] { word-break: break-word; }
  .lt-overlay-layer {
    all: initial;
    display: block;
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .lt-overlay {
    all: initial;
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    overflow: hidden;
    contain: layout paint style;
    line-height: 1.1;
    color: #111;
    background: rgba(255, 255, 255, 0.28);
    -webkit-backdrop-filter: blur(10px) saturate(1.05);
    backdrop-filter: blur(10px) saturate(1.05);
    box-sizing: border-box;
    padding: 1px 2px;
    pointer-events: none;
    font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
    font-weight: 600;
    letter-spacing: 0.01em;
    text-shadow:
      0 0 3px rgba(255, 255, 255, 0.95),
      0 1px 2px rgba(255, 255, 255, 0.8);
  }
  .lt-overlay-cover { all: initial; position: absolute; border-radius: 3px; }
  .lt-overlay--covered { background: none; -webkit-backdrop-filter: none; backdrop-filter: none; text-shadow: none; }
  .lt-overlay--light { color: #fff; }
  .lt-overlay-text {
    display: block;
    box-sizing: border-box;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    overflow-wrap: normal;
    text-wrap: balance;
  }
  .lt-overlay-text--break { overflow-wrap: anywhere; hyphens: auto; }
  .lt-overlay-resize-handle {
    position: absolute;
    pointer-events: auto;
    z-index: 3;
    touch-action: none;
    opacity: 0;
    transition: opacity 120ms ease;
  }
  .lt-overlay-resize-handle--top,
  .lt-overlay-resize-handle--bottom { left: 6px; right: 6px; height: 8px; cursor: ns-resize; }
  .lt-overlay-resize-handle--top { top: -4px; }
  .lt-overlay-resize-handle--bottom { bottom: -4px; }
  .lt-overlay-resize-handle--left,
  .lt-overlay-resize-handle--right { top: 6px; bottom: 6px; width: 8px; cursor: ew-resize; }
  .lt-overlay-resize-handle--left { left: -4px; }
  .lt-overlay-resize-handle--right { right: -4px; }
  .lt-overlay-resize-handle::after {
    content: "";
    position: absolute;
    background: rgba(26, 115, 232, 0.75);
    border-radius: 2px;
  }
  .lt-overlay-resize-handle--top::after,
  .lt-overlay-resize-handle--bottom::after { left: 35%; right: 35%; height: 2px; top: 3px; }
  .lt-overlay-resize-handle--left::after,
  .lt-overlay-resize-handle--right::after { top: 35%; bottom: 35%; width: 2px; left: 3px; }
  .lt-overlay-resize-handle:hover,
  .lt-overlay-resize-handle:active { opacity: 1; }
  .lt-overlay.is-resizing { user-select: none; }
  .lt-image-status {
    all: initial;
    position: fixed;
    z-index: 2147483646;
    pointer-events: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 9px;
    border-radius: 4px;
    font: 600 11px/1.2 "Segoe UI", "Helvetica Neue", Arial, sans-serif;
    color: #fff;
    background: rgba(22, 24, 28, 0.78);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
    white-space: nowrap;
  }
  .lt-image-status-spinner {
    width: 10px;
    height: 10px;
    border: 2px solid rgba(255, 255, 255, 0.35);
    border-top-color: #fff;
    border-radius: 50%;
    animation: lt-spin 0.7s linear infinite;
  }
  @keyframes lt-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .lt-image-status-spinner { animation-duration: 3s; } }
  .lt-toast {
    all: initial;
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: 2147483647;
    max-width: 320px;
    padding: 12px 16px;
    border-radius: 8px;
    font: 13px/1.4 "Segoe UI", "Helvetica Neue", Arial, sans-serif;
    color: #fff;
    background: #b3261e;
  }
`;

const STYLE_ID = 'lt-styles';
const styledRoots = new Set<Root>();

/** Add our styles to the document or shadow tree that will hold translated content. */
export function injectStyles(root: Root = document): void {
  if (root.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (root instanceof Document ? root.documentElement : root).appendChild(style);
  styledRoots.add(root);
}

export function removeStyles(): void {
  for (const root of styledRoots) root.getElementById(STYLE_ID)?.remove();
  styledRoots.clear();
}
