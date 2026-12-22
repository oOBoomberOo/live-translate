/** Short-lived state shared by the popup and the service worker; gone when the browser closes. */
import type { ErrorInfo } from './errors';

const tabKey = (tabId: number) => `tab_${tabId}`;
const LAST_ERROR = 'lastError';

export async function getTabEnabled(tabId: number, fallback: boolean): Promise<boolean> {
  const stored = await chrome.storage.session.get(tabKey(tabId));
  const enabled = stored[tabKey(tabId)];
  return typeof enabled === 'boolean' ? enabled : fallback;
}

export async function setTabEnabled(tabId: number, enabled: boolean | null): Promise<void> {
  if (enabled === null) await chrome.storage.session.remove(tabKey(tabId));
  else await chrome.storage.session.set({ [tabKey(tabId)]: enabled });
}

/** The latest problem that needs the user, shown in the popup until it is fixed. */
export async function getLastError(): Promise<ErrorInfo | null> {
  return ((await chrome.storage.session.get(LAST_ERROR))[LAST_ERROR] as ErrorInfo | undefined) ?? null;
}

export async function setLastError(error: ErrorInfo | null): Promise<void> {
  if (error) await chrome.storage.session.set({ [LAST_ERROR]: error });
  else await chrome.storage.session.remove(LAST_ERROR);
}
