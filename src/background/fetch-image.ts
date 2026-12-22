import { AppError } from '../shared/errors';

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 30_000_000;

/** Download an image from the service worker, where host permissions lift page CORS limits. */
export async function downloadImage(url: string, referer: string, urgent: boolean): Promise<Uint8Array<ArrayBuffer>> {
  if (!/^https?:\/\//i.test(url)) throw new AppError('image', 'Unsupported image address');
  await allowReferer(url, referer);

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'image/webp,image/jpeg,image/png,image/gif,*/*;q=0.5' },
      credentials: 'omit',
      cache: 'force-cache',
      priority: urgent ? 'high' : 'low',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new AppError('image', 'The image could not be downloaded');
  }
  if (!response.ok) throw new AppError('image', `The image host answered ${response.status}`);
  if (Number(response.headers.get('Content-Length')) > MAX_BYTES) throw new AppError('image', 'The image is too large');
  const type = response.headers.get('Content-Type') ?? '';
  if (/text\/html|application\/json/i.test(type)) throw new AppError('image', `Expected an image, got ${type}`);

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new AppError('image', 'The image is too large');
  return bytes;
}

const FIRST_RULE_ID = 1000;
const MAX_RULES = 200;
const rules = new Map<string, { id: number; referer: string; applied: Promise<void> }>();
let nextRule = 0;

// Rules outlive the service worker but this map does not: start clean.
const cleanStart = chrome.declarativeNetRequest
  .getSessionRules()
  .then((existing) => chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: existing.map((r) => r.id) }))
  .catch(() => {});

/**
 * Hosts such as Pixiv only serve images with the site's own Referer, which
 * fetch() cannot set. One rule per image host, limited to this extension's own
 * requests so normal browsing is never altered.
 */
function allowReferer(url: string, referer: string): Promise<void> {
  const host = new URL(url).origin;
  const current = rules.get(host);
  if (current?.referer === referer) return current.applied;

  const id = current?.id ?? FIRST_RULE_ID + (nextRule++ % MAX_RULES);
  for (const [otherHost, rule] of rules) if (rule.id === id) rules.delete(otherHost);

  const applied = cleanStart
    .then(() =>
      chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [id],
        addRules: [
          {
            id,
            action: {
              type: 'modifyHeaders',
              requestHeaders: [{ header: 'Referer', operation: 'set', value: referer }],
            },
            condition: {
              urlFilter: `|${host}/`,
              initiatorDomains: [chrome.runtime.id],
              resourceTypes: ['xmlhttprequest', 'other'],
            },
          },
        ],
      }),
    )
    .catch(() => {}); // Best effort: most hosts do not check.
  rules.set(host, { id, referer, applied });
  return applied;
}
