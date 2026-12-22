/**
 * Updates for copies loaded from a folder, which Chrome never updates itself.
 *
 * A separate updater (see windows/) may replace the files in that folder. This
 * notices the new files and switches to them, and otherwise tells the popup
 * that a newer version has been published.
 */
import { getSettings } from '../shared/settings';
import { getTabEnabled } from '../shared/tab-state';
import { isNewer, setAvailableVersion } from '../shared/update';

const LATEST_RELEASE = 'https://api.github.com/repos/oOBoomberOo/live-translate/releases/latest';
const APPLY = 'apply-update';
const CHECK = 'check-for-update';

export function watchForUpdates(): void {
  const manifest = chrome.runtime.getManifest();
  if (manifest.update_url) return; // Installed from a store, which takes care of updates.

  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === APPLY) void applyDownloadedUpdate();
    if (name === CHECK) void checkForRelease();
  });
  void (async () => {
    // Creating an alarm again would restart its wait.
    if (!(await chrome.alarms.get(APPLY))) await chrome.alarms.create(APPLY, { delayInMinutes: 1, periodInMinutes: 10 });
    if (!(await chrome.alarms.get(CHECK))) await chrome.alarms.create(CHECK, { delayInMinutes: 1, periodInMinutes: 12 * 60 });
  })();
}

/** Restart into the files on disk if they are newer than what is running. */
async function applyDownloadedUpdate(): Promise<void> {
  try {
    const response = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const { version } = (await response.json()) as { version: string };
    if (!isNewer(version, chrome.runtime.getManifest().version)) return;
  } catch {
    return; // The files are being replaced right now.
  }
  // Restarting stops translation in open tabs, so wait until nobody is reading.
  if (!(await isTranslating())) chrome.runtime.reload();
}

async function isTranslating(): Promise<boolean> {
  const { enabled } = await getSettings();
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] });
  const states = await Promise.all(tabs.map(({ id }) => (id === undefined ? false : getTabEnabled(id, enabled))));
  return states.includes(true);
}

async function checkForRelease(): Promise<void> {
  try {
    const response = await fetch(LATEST_RELEASE, { credentials: 'omit' });
    if (!response.ok) return;
    const { tag_name: tag } = (await response.json()) as { tag_name: string };
    await setAvailableVersion(tag.replace(/^v/, ''));
  } catch {
    // Offline. The next check will do.
  }
}
