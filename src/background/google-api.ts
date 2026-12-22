import { AppError } from '../shared/errors';

const TIMEOUT_MS = 20_000;
const RETRY_DELAYS_MS = [300, 1000];
const MAX_RETRY_AFTER_MS = 5_000;

interface GoogleErrorBody {
  error?: { message?: string; status?: string; details?: Array<{ reason?: string }> };
}

export async function callGoogle<T>(url: string, body: unknown, key: string): Promise<T> {
  if (!key) throw new AppError('no-key', 'Add your Google API key in Settings to start translating.');

  for (let attempt = 0; ; attempt++) {
    const delay = RETRY_DELAYS_MS[attempt];
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        // A header, unlike a query parameter, stays out of logs and error messages.
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
        body: JSON.stringify(body),
        credentials: 'omit',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      if (delay === undefined) throw new AppError('network', 'Could not reach Google. Check your connection.');
      await wait(delay);
      continue;
    }

    if (response.ok) return (await response.json()) as T;

    const retryable = response.status === 429 || response.status >= 500;
    if (retryable && delay !== undefined) {
      const retryAfter = Number(response.headers.get('Retry-After')) * 1000;
      await wait(retryAfter > 0 ? Math.min(retryAfter, MAX_RETRY_AFTER_MS) : delay);
      continue;
    }
    const errorBody = (await response.json().catch(() => ({}))) as GoogleErrorBody;
    throw describeGoogleError(response.status, errorBody);
  }
}

export function describeGoogleError(status: number, body: GoogleErrorBody): AppError {
  const message = body.error?.message ?? '';
  const reasons = (body.error?.details ?? []).map((detail) => detail.reason);

  if (reasons.includes('API_KEY_INVALID') || /api key (not valid|expired|not found)/i.test(message)) {
    return new AppError('bad-key', 'Google rejected the API key. Check it in Settings.');
  }
  if (reasons.includes('BILLING_DISABLED') || /billing/i.test(message)) {
    return new AppError('billing', 'Billing is not enabled for your Google Cloud project.');
  }
  if (
    reasons.includes('SERVICE_DISABLED') ||
    reasons.includes('API_KEY_SERVICE_BLOCKED') ||
    /has not been used in project|it is disabled|are blocked/i.test(message)
  ) {
    return new AppError(
      'api-disabled',
      'Turn on Cloud Translation API and Cloud Vision API for your Google key, and allow the key to use both.',
    );
  }
  if (status === 401 || status === 403) {
    return new AppError('bad-key', `Google refused the API key: ${message || status}`);
  }
  if (status === 429) return new AppError('quota', 'Google’s request limit was reached. Try again in a minute.');
  return new AppError('unknown', `Google returned an error (${status})${message ? `: ${message}` : ''}`, status);
}

let warmedAt = 0;

/** Open connections early so the first image does not also pay for DNS and TLS. */
export function warmUpConnections(): void {
  if (Date.now() - warmedAt < 60_000) return;
  warmedAt = Date.now();
  for (const host of ['vision.googleapis.com', 'translation.googleapis.com']) {
    fetch(`https://${host}/`, { method: 'HEAD', mode: 'no-cors', credentials: 'omit', cache: 'no-store' }).catch(
      () => {},
    );
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
