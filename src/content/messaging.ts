import { AppError } from '../shared/errors';
import type { Reply, Requests } from '../shared/messages';

/** The extension was updated or removed while this page was open; this copy must stand down. */
export class ExtensionGoneError extends Error {}

export async function request<K extends keyof Requests>(
  message: Requests[K]['message'] & { type: K },
): Promise<Requests[K]['reply']> {
  if (!chrome.runtime?.id) throw new ExtensionGoneError();
  let reply: Reply<K> | undefined;
  try {
    reply = await chrome.runtime.sendMessage(message);
  } catch (err) {
    if (!chrome.runtime?.id || /context invalidated/i.test(String(err))) throw new ExtensionGoneError();
    throw err;
  }
  if (!reply) throw new AppError('unknown', 'The extension did not answer');
  if ('error' in reply) throw new AppError(reply.error.code, reply.error.message);
  return reply;
}
