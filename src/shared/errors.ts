export type ErrorCode =
  | 'no-key'
  | 'bad-key'
  | 'api-disabled'
  | 'billing'
  | 'image-limit'
  | 'quota'
  | 'network'
  | 'image'
  | 'unknown';

export interface ErrorInfo {
  code: ErrorCode;
  message: string;
}

/** Errors that will keep happening until the user changes something. */
const NEEDS_USER = new Set<ErrorCode>(['no-key', 'bad-key', 'api-disabled', 'billing', 'image-limit']);

export function needsUser(code: ErrorCode): boolean {
  return NEEDS_USER.has(code);
}

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    /** HTTP status, when Google sent one that has no more specific code. */
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function toErrorInfo(err: unknown): ErrorInfo {
  if (err instanceof AppError) return { code: err.code, message: err.message };
  return { code: 'unknown', message: err instanceof Error ? err.message : String(err) };
}
