/** The newest published version, for copies that Chrome does not update by itself. */
const AVAILABLE = 'availableVersion';

export async function getAvailableVersion(): Promise<string | null> {
  const version = (await chrome.storage.local.get(AVAILABLE))[AVAILABLE] as string | undefined;
  return version && isNewer(version, chrome.runtime.getManifest().version) ? version : null;
}

export async function setAvailableVersion(version: string): Promise<void> {
  await chrome.storage.local.set({ [AVAILABLE]: version });
}

export function isNewer(version: string, than: string): boolean {
  const a = version.split('.').map(Number);
  const b = than.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference > 0; // False for anything that is not a number.
  }
  return false;
}
