import type { ErrorInfo } from '../shared/errors';
import type { Reply } from '../shared/messages';
import { getApiKey, getSettings, normalizeSite, setApiKey, updateSettings } from '../shared/settings';
import type { Settings } from '../shared/types';
import { getUsage } from '../shared/usage';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const keyEl = byId<HTMLInputElement>('googleKey');
const saveKeyEl = byId<HTMLButtonElement>('saveKey');
const limitEl = byId<HTMLInputElement>('monthlyImageLimit');
const blocklistEl = byId<HTMLTextAreaElement>('blocklist');
const switches = ['enabled', 'translateImages', 'readAhead'] as const;

function report(id: string, text: string, tone: 'good' | 'bad' | '' = ''): void {
  const el = byId(id);
  el.textContent = text;
  el.className = `hint ${tone}`;
}

async function save(changes: Partial<Settings>): Promise<void> {
  try {
    await updateSettings(changes);
    report('saveStatus', 'Saved.', 'good');
  } catch (err) {
    report('saveStatus', `Could not save: ${err instanceof Error ? err.message : err}`, 'bad');
  }
}

async function saveAndTestKey(): Promise<void> {
  saveKeyEl.disabled = true;
  try {
    const key = keyEl.value.trim();
    await setApiKey(key);
    if (!key) {
      report('keyStatus', 'Key removed.');
      return;
    }
    report('keyStatus', 'Testing with Google…');
    const reply = (await chrome.runtime.sendMessage({ type: 'TEST_KEY', key })) as Reply<'TEST_KEY'>;
    if ('error' in reply) throw new Error(reply.error.message);
    const problems = [describe('Text', reply.translation), describe('Images', reply.vision)].filter(Boolean);
    if (problems.length > 0) report('keyStatus', problems.join(' '), 'bad');
    else report('keyStatus', 'The key works for text and images.', 'good');
  } catch (err) {
    report('keyStatus', `The test failed: ${err instanceof Error ? err.message : err}`, 'bad');
  } finally {
    saveKeyEl.disabled = false;
    void showUsage();
  }
}

const describe = (part: string, error: ErrorInfo | null) => (error ? `${part}: ${error.message}` : '');

async function showUsage(): Promise<void> {
  const { images, characters } = await getUsage();
  byId('usage').textContent = `${images.toLocaleString()} images read, ${characters.toLocaleString()} characters translated`;
}

const [settings, key] = await Promise.all([getSettings(), getApiKey(), showUsage()]);
keyEl.value = key;
limitEl.value = String(settings.monthlyImageLimit);
blocklistEl.value = settings.siteBlocklist.join('\n');
for (const id of switches) {
  const el = byId<HTMLInputElement>(id);
  el.checked = settings[id];
  el.addEventListener('change', () => void save({ [id]: el.checked }));
}
limitEl.addEventListener('change', () => void save({ monthlyImageLimit: Number(limitEl.value) }));
blocklistEl.addEventListener('change', () => {
  const sites = [...new Set(blocklistEl.value.split('\n').map(normalizeSite).filter(Boolean))];
  blocklistEl.value = sites.join('\n');
  void save({ siteBlocklist: sites });
});
saveKeyEl.addEventListener('click', () => void saveAndTestKey());
byId('clearCache').addEventListener('click', async () => {
  const reply = (await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' })) as Reply<'CLEAR_CACHE'>;
  report('cacheStatus', 'error' in reply ? reply.error.message : 'Cleared.', 'error' in reply ? 'bad' : 'good');
});
