import type { Logger, ScanInterval } from '@jobos/shared';
import { SCAN_INTERVAL_MS, errorMessage } from '@jobos/shared';
import type { Scanner } from './scanner.js';

export interface SchedulerOptions {
  scanner: Scanner;
  logger: Logger;
  getInterval: () => ScanInterval;
  onFinished?: (summary: Awaited<ReturnType<Scanner['run']>>) => void;
}

/**
 * Runs scans on a timer while the app is open.
 *
 * Local-only means there is no server to scan overnight, so the schedule is
 * simply a timer in the main process. The next-run time is exposed so the UI
 * can be honest about when data will refresh rather than implying it happens
 * while the app is closed.
 */
export class ScanScheduler {
  private readonly scanner: Scanner;
  private readonly logger: Logger;
  private readonly getInterval: () => ScanInterval;
  private readonly onFinished: SchedulerOptions['onFinished'];

  private timer: NodeJS.Timeout | null = null;
  private nextRunAt: Date | null = null;

  constructor(options: SchedulerOptions) {
    this.scanner = options.scanner;
    this.logger = options.logger.child('scheduler');
    this.getInterval = options.getInterval;
    this.onFinished = options.onFinished;
  }

  get nextScanAt(): string | null {
    return this.nextRunAt?.toISOString() ?? null;
  }

  /** Apply the configured interval. Safe to call whenever settings change. */
  reschedule(): void {
    this.stop();

    const interval = this.getInterval();
    const ms = SCAN_INTERVAL_MS[interval];
    if (ms === null || ms === undefined) {
      this.logger.info('Automatic scanning is off');
      return;
    }

    this.nextRunAt = new Date(Date.now() + ms);
    this.timer = setTimeout(() => {
      void this.fire();
    }, ms);
    this.logger.info('Next scan scheduled', { interval, nextRunAt: this.nextScanAt });
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextRunAt = null;
  }

  private async fire(): Promise<void> {
    if (this.scanner.isRunning) {
      // A manual scan is already in progress; just line up the next slot.
      this.logger.info('Skipping scheduled scan — one is already running');
      this.reschedule();
      return;
    }

    try {
      const summary = await this.scanner.run();
      this.onFinished?.(summary);
    } catch (err) {
      this.logger.error('Scheduled scan failed', { error: errorMessage(err) });
    } finally {
      // Always re-arm, so one failure does not silently stop all future scans.
      this.reschedule();
    }
  }
}
