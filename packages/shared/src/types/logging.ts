export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface LogEntry {
  id?: number;
  level: LogLevel;
  scope: string;
  message: string;
  /** Structured context. Redacted before it is ever persisted. */
  context: Record<string, unknown> | null;
  createdAt: string;
}
