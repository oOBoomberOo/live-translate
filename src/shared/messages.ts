import type { ErrorInfo } from './errors';
import type { Settings, TranslatedImage } from './types';

export interface GetContextMessage {
  type: 'GET_CONTEXT';
}

export interface TranslateTextMessage {
  type: 'TRANSLATE_TEXT';
  texts: string[];
  from: string;
  to: string;
}

export interface TranslateImageMessage {
  type: 'TRANSLATE_IMAGE';
  /** Absolute http(s) URL, or '' for blob: and data: images. */
  url: string;
  /** Page origin, sent as Referer because many image hosts require it. */
  referer: string;
  /** Base64 of an already prepared image, when the page can read the pixels itself. */
  image?: { data: string; width: number; height: number };
  /** The page can supply the bytes, so on a cache miss ask for them instead of downloading. */
  canSendImage: boolean;
  from: string;
  to: string;
  /** On screen now, as opposed to being translated ahead of time. */
  urgent: boolean;
}

export interface SetTabEnabledMessage {
  type: 'SET_TAB_ENABLED';
  tabId: number;
  enabled: boolean;
}

export interface TestKeyMessage {
  type: 'TEST_KEY';
  key: string;
}

export interface ClearCacheMessage {
  type: 'CLEAR_CACHE';
}

/** Messages handled by the service worker, with their replies. */
export interface Requests {
  GET_CONTEXT: { message: GetContextMessage; reply: { enabled: boolean; settings: Settings } };
  /** `null` marks text that needs no change. */
  TRANSLATE_TEXT: { message: TranslateTextMessage; reply: { translations: Array<string | null> } };
  TRANSLATE_IMAGE: {
    message: TranslateImageMessage;
    reply: { needImage: true } | { needImage?: false; result: TranslatedImage };
  };
  SET_TAB_ENABLED: { message: SetTabEnabledMessage; reply: Record<string, never> };
  TEST_KEY: { message: TestKeyMessage; reply: { translation: ErrorInfo | null; vision: ErrorInfo | null } };
  CLEAR_CACHE: { message: ClearCacheMessage; reply: Record<string, never> };
}

export type RequestMessage = Requests[keyof Requests]['message'];
export type Reply<K extends keyof Requests> = Requests[K]['reply'] | { error: ErrorInfo };

/** Messages the service worker pushes to pages. */
export type PageMessage = { type: 'ENABLED_CHANGED'; enabled: boolean } | { type: 'SETTINGS_CHANGED' };
