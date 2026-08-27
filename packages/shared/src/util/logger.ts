import type { LogEntry, LogLevel } from '../types/logging.js';
import { LOG_LEVEL_ORDER } from '../types/logging.js';
import { redactContext } from './redact.js';

export type LogSink = (entry: LogEntry) => void;

export interface LoggerOptions {
  minLevel?: LogLevel;
  sinks?: LogSink[];
}

/**
 * Structured local logger. Every entry is redacted before it reaches a sink, so
 * a sink cannot accidentally persist private data. Nothing here transmits
 * anywhere — sinks are the console and the local diagnostics table.
 */
export class Logger {
  private readonly scope: string;
  private minLevel: LogLevel;
  private readonly sinks: LogSink[];

  constructor(scope: string, options: LoggerOptions = {}) {
    this.scope = scope;
    this.minLevel = options.minLevel ?? 'info';
    this.sinks = options.sinks ?? [];
  }

  child(subScope: string): Logger {
    const logger = new Logger(`${this.scope}:${subScope}`, {
      minLevel: this.minLevel,
      sinks: this.sinks,
    });
    return logger;
  }

  addSink(sink: LogSink): void {
    this.sinks.push(sink);
  }

  setMinLevel(level: LogLevel): void {
    this.minLevel = level;
  }

  debug(message: string, context?: Record<string, unknown>): void {
    this.emit('debug', message, context);
  }
  info(message: string, context?: Record<string, unknown>): void {
    this.emit('info', message, context);
  }
  warn(message: string, context?: Record<string, unknown>): void {
    this.emit('warn', message, context);
  }
  error(message: string, context?: Record<string, unknown>): void {
    this.emit('error', message, context);
  }

  private emit(level: LogLevel, message: string, context?: Record<string, unknown>): void {
    if (LOG_LEVEL_ORDER[level] < LOG_LEVEL_ORDER[this.minLevel]) return;
    const entry: LogEntry = {
      level,
      scope: this.scope,
      message,
      context: context ? (redactContext(context) as Record<string, unknown>) : null,
      createdAt: new Date().toISOString(),
    };
    for (const sink of this.sinks) {
      try {
        sink(entry);
      } catch (err) {
        // A failing sink must never take down the caller, but it also must not
        // vanish — report it on the console and keep going with other sinks.
        console.error('[logger] sink failed', err);
      }
    }
  }
}

export function consoleSink(): LogSink {
  return (entry) => {
    const prefix = `[${entry.createdAt}] ${entry.level.toUpperCase().padEnd(5)} ${entry.scope}`;
    const line = `${prefix} — ${entry.message}`;
    const args = entry.context ? [line, entry.context] : [line];
    if (entry.level === 'error') console.error(...args);
    else console.warn(...args);
  };
}
