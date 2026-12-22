import type { Usage } from './types';

const USAGE_KEY = 'usage';

export function currentMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export async function getUsage(): Promise<Usage> {
  const stored = (await chrome.storage.local.get(USAGE_KEY))[USAGE_KEY] as Usage | undefined;
  const month = currentMonth();
  return stored?.month === month ? stored : { month, images: 0, characters: 0 };
}

let pending: Promise<unknown> = Promise.resolve();

/** Count billable work. Updates run one after another so none is lost. */
export function addUsage(delta: { images?: number; characters?: number }): Promise<void> {
  const update = pending.then(async () => {
    const usage = await getUsage();
    usage.images += delta.images ?? 0;
    usage.characters += delta.characters ?? 0;
    await chrome.storage.local.set({ [USAGE_KEY]: usage });
  });
  pending = update.catch(() => {});
  return update;
}
