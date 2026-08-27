export type AppErrorCode =
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'SOURCE_FETCH'
  | 'SOURCE_PARSE'
  | 'RATE_LIMITED'
  | 'DATABASE'
  | 'RESUME_PARSE'
  | 'CONFLICT'
  | 'CANCELLED'
  | 'INTERNAL';

/** Carries a stable code across the IPC boundary so the UI can react sensibly. */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: AppErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }

  static from(err: unknown, fallbackCode: AppErrorCode = 'INTERNAL'): AppError {
    if (err instanceof AppError) return err;
    if (err instanceof Error) return new AppError(fallbackCode, err.message);
    return new AppError(fallbackCode, String(err));
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return String(err);
}
