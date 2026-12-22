import { getUsage } from '../shared/usage';
import { LANGUAGES, getApiKey, getSettings, isSiteBlocked, updateSettings } from '../shared/settings';
import { getAvailableVersion } from '../shared/update';
import { getLastError, getTabEnabled } from '../shared/tab-state';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const enabledEl = byId<HTMLInputElement>('enabled');
const sourceEl = byId<HTMLSelectElement>('sourceLang');
const targetEl = byId<HTMLSelectElement>('targetLang');

let tab: chrome.tabs.Tab | undefined;

async function render(): Promise<void> {
  const [settings, key, error, usage, update] = await Promise.all([
    getSettings(),
    getApiKey(),
    getLastError(),
    getUsage(),
    getAvailableVersion(),
  ]);
  const url = tab?.url ?? '';
  // Chrome only reveals the address of pages the extension may touch.
  const restricted = tab?.id === undefined || !/^(https?|file):/.test(url);
  const blocked = /^https?:/.test(url) && isSiteBlocked(new URL(url).hostname, settings.siteBlocklist);
  const enabled = !restricted && !blocked && (await getTabEnabled(tab!.id!, settings.enabled));

  enabledEl.checked = enabled;
  enabledEl.disabled = restricted || blocked;
  sourceEl.value = settings.sourceLang;
  targetEl.value = settings.targetLang;
  byId('status').textContent = restricted
    ? 'Chrome does not allow extensions on this page.'
    : blocked
      ? 'This site is on your blocklist.'
      : enabled
        ? 'Translating this tab as you scroll.'
        : 'Off for this tab.';

  const problem = key ? error?.message : 'Add your Google API key to start translating.';
  byId('problem').hidden = !problem;
  byId('problemText').textContent = problem ?? '';
  byId('update').hidden = !update;
  byId('update').querySelector('a')!.textContent = `Version ${update} is available`;
  byId('usage').textContent = `${usage.images.toLocaleString()} images read this month`;
}

for (const { code, name } of LANGUAGES) {
  sourceEl.add(new Option(name, code));
  if (code !== 'auto') targetEl.add(new Option(name, code));
}

enabledEl.addEventListener('change', async () => {
  if (tab?.id === undefined) return;
  await chrome.runtime.sendMessage({ type: 'SET_TAB_ENABLED', tabId: tab.id, enabled: enabledEl.checked });
  await render();
});
sourceEl.addEventListener('change', () => void updateSettings({ sourceLang: sourceEl.value }));
targetEl.addEventListener('change', () => void updateSettings({ targetLang: targetEl.value }));
for (const id of ['settings', 'fix']) byId(id).addEventListener('click', () => void chrome.runtime.openOptionsPage());
chrome.storage.onChanged.addListener(() => void render());

[tab] = await chrome.tabs.query({ active: true, currentWindow: true });
await render();
