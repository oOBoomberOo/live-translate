import { needsUser, toErrorInfo, type ErrorInfo } from '../shared/errors';
import { encodeForOcr } from '../shared/image-prep';
import type { PageMessage, RequestMessage, Requests } from '../shared/messages';
import { getApiKey, getSettings, isSettingsChange } from '../shared/settings';
import { getTabEnabled, setLastError, setTabEnabled } from '../shared/tab-state';
import { warmUpConnections } from './google-api';
import { recognizeText } from './ocr/google-vision';
import { ocrCache, translateImage } from './ocr/manager';
import { requestTranslation, translateTexts, translationCache } from './translation/manager';
import { watchForUpdates } from './updates';

// The API key is in storage.local: keep it out of reach of content scripts.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

watchForUpdates();

let configPromise: Promise<{ settings: Awaited<ReturnType<typeof getSettings>>; key: string }> | null = null;

/** Settings and key, read once and kept until they change. */
function getConfig() {
  configPromise ??= Promise.all([getApiKey(), getSettings()]).then(
    ([key, settings]) => ({ key, settings }),
    (err) => {
      configPromise = null;
      throw err;
    },
  );
  return configPromise;
}

type Handlers = {
  [K in keyof Requests]: (
    message: Requests[K]['message'],
    sender: chrome.runtime.MessageSender,
  ) => Promise<Requests[K]['reply']>;
};

const handlers: Handlers = {
  async GET_CONTEXT(_message, sender) {
    const { settings, key } = await getConfig();
    const tabId = sender.tab?.id;
    const enabled = tabId === undefined ? false : await getTabEnabled(tabId, settings.enabled);
    if (tabId !== undefined && sender.frameId === 0) void updateBadge(tabId, enabled);
    if (enabled && key) warmUpConnections();
    return { enabled, settings };
  },

  async TRANSLATE_TEXT({ texts, from, to }, sender) {
    const { key } = await getConfig();
    return {
      translations: await translateTexts(texts, { from, to, key, urgent: true, persist: !sender.tab?.incognito }),
    };
  },

  async TRANSLATE_IMAGE(message, sender) {
    const { key, settings } = await getConfig();
    const result = await translateImage(message, {
      key,
      monthlyImageLimit: settings.monthlyImageLimit,
      persist: !sender.tab?.incognito,
    });
    return result ? { result } : { needImage: true };
  },

  async SET_TAB_ENABLED({ tabId, enabled }) {
    await setTabEnabled(tabId, enabled);
    await updateBadge(tabId, enabled);
    await sendToTab(tabId, { type: 'ENABLED_CHANGED', enabled });
    return {};
  },

  async TEST_KEY({ key }) {
    const check = (work: Promise<unknown>): Promise<ErrorInfo | null> => work.then(() => null, toErrorInfo);
    const [translation, vision] = await Promise.all([
      check(requestTranslation(['bonjour'], { from: 'fr', to: 'en', key })),
      check(checkVision(key)),
    ]);
    if (!translation && !vision) await setLastError(null);
    return { translation, vision };
  },

  async CLEAR_CACHE() {
    await Promise.all([ocrCache.clear(), translationCache.clear()]);
    return {};
  },
};

async function checkVision(key: string): Promise<void> {
  const canvas = new OffscreenCanvas(64, 64);
  canvas.getContext('2d');
  await recognizeText(await encodeForOcr(canvas, 64, 64), 'auto', key);
}

/** Requests that only the extension's own pages may make. */
const PRIVILEGED = new Set<RequestMessage['type']>(['SET_TAB_ENABLED', 'TEST_KEY', 'CLEAR_CACHE']);

chrome.runtime.onMessage.addListener((message: RequestMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !Object.hasOwn(handlers, message?.type)) return;
  const fromExtensionPage = sender.url?.startsWith(chrome.runtime.getURL('')) ?? false;
  if (PRIVILEGED.has(message.type) && !fromExtensionPage) return;

  const handler = handlers[message.type] as (m: RequestMessage, s: typeof sender) => Promise<unknown>;
  handler(message, sender).then(sendResponse, (err: unknown) => {
    const error = toErrorInfo(err);
    if (needsUser(error.code)) void setLastError(error);
    sendResponse({ error });
  });
  return true;
});

async function updateBadge(tabId: number, enabled: boolean): Promise<void> {
  try {
    await chrome.action.setBadgeText({ tabId, text: enabled ? 'ON' : '' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#1a73e8' });
  } catch {
    // The tab closed in the meantime.
  }
}

async function sendToTab(tabId: number, message: PageMessage): Promise<void> {
  // Tabs without a content script (chrome:// pages, the Web Store) reject.
  await chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (!isSettingsChange(changes, area)) return;
  configPromise = null;
  void (async () => {
    await setLastError(null);
    for (const tab of await chrome.tabs.query({})) {
      if (tab.id !== undefined) void sendToTab(tab.id, { type: 'SETTINGS_CHANGED' });
    }
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => void setTabEnabled(tabId, null));

chrome.runtime.onInstalled.addListener(({ reason }) => {
  void (async () => {
    const key = await getApiKey(); // Also moves a version 1 key out of synced storage.
    if (reason === 'install' && !key) await chrome.runtime.openOptionsPage();
    if (reason === 'update') await removeVersion1Cache();
  })();
});

/** Version 1 cached in storage.local without ever evicting, until the quota made OCR fail. */
async function removeVersion1Cache(): Promise<void> {
  const keys = Object.keys(await chrome.storage.local.get(null));
  const old = keys.filter((key) => /^(ocr|translation):/.test(key));
  if (old.length > 0) await chrome.storage.local.remove(old);
}
