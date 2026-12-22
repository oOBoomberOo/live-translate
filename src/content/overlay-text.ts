/** Fitting translated text into its box. */
import { MIN_FONT_PX, type Rect } from './overlay-geometry';

export interface FitTarget {
  box: HTMLElement;
  text: HTMLElement;
  rect: Rect;
  maxFont: number;
}

/**
 * Give every box the largest font, up to the original's size, whose text still
 * fits without splitting a word. All boxes are searched in step so a page full
 * of bubbles costs a handful of layouts instead of a handful per bubble.
 *
 * Boxes whose text is too long even at the smallest font are returned with the
 * height they need.
 */
export function fitFonts(targets: FitTarget[]): Array<{ target: FitTarget; height: number }> {
  for (const { text } of targets) text.classList.remove('lt-overlay-text--break');
  const searches = targets.map((target) => ({
    target,
    low: MIN_FONT_PX,
    high: target.maxFont,
    size: target.maxFont,
    best: 0,
  }));
  let open = searches;
  while (open.length > 0) {
    for (const { target, size } of open) target.box.style.fontSize = `${size}px`;
    // The first read lays out the page; the rest reuse it.
    const fits = open.map(
      ({ target: { text, rect } }) => text.scrollHeight <= rect.height + 2 && text.scrollWidth <= text.clientWidth + 1,
    );
    open.forEach((search, i) => {
      if (fits[i]) {
        search.best = search.size;
        search.low = search.size + 1;
      } else {
        search.high = search.size - 1;
      }
      search.size = Math.floor((search.low + search.high) / 2);
    });
    open = open.filter((search) => search.low <= search.high);
  }

  for (const { target, best } of searches) {
    target.box.style.fontSize = `${best || MIN_FONT_PX}px`;
    if (!best) target.text.classList.add('lt-overlay-text--break');
  }
  return searches
    .filter(({ best }) => !best)
    .map(({ target }) => ({ target, height: target.text.scrollHeight + 2 }))
    .filter(({ target, height }) => height > target.rect.height);
}
