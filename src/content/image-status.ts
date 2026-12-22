import type { Root } from './dom-utils';
import { injectStyles } from './styles';

/** Show a "Translating image…" badge over an image's corner. Returns a function that removes it. */
export function showImageStatus(img: HTMLImageElement): () => void {
  injectStyles(document as Root);
  const badge = document.createElement('div');
  badge.className = 'lt-image-status';
  badge.setAttribute('data-lt-skip', '');
  badge.setAttribute('role', 'status');

  const spinner = document.createElement('span');
  spinner.className = 'lt-image-status-spinner';
  spinner.setAttribute('aria-hidden', 'true');
  badge.append(spinner, 'Translating image…');

  // Fixed to the window rather than placed next to the image, so layout is untouched.
  const place = () => {
    const rect = img.getBoundingClientRect();
    const visible =
      rect.width >= 48 && rect.height >= 48 && rect.bottom > 40 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
    badge.style.visibility = visible ? 'visible' : 'hidden';
    badge.style.top = `${Math.max(4, rect.top + 8)}px`;
    badge.style.left = `${Math.max(4, rect.left + 8)}px`;
  };
  place();
  document.documentElement.appendChild(badge);

  const observer = new ResizeObserver(place);
  observer.observe(img);
  window.addEventListener('scroll', place, { capture: true, passive: true });
  window.addEventListener('resize', place);
  return () => {
    observer.disconnect();
    window.removeEventListener('scroll', place, { capture: true });
    window.removeEventListener('resize', place);
    badge.remove();
  };
}
