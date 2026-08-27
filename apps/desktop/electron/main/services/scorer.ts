import type { JobMatch, Logger, SalaryInfo } from '@jobos/shared';
import { errorMessage } from '@jobos/shared';
import type { JobOsStore } from '@jobos/database';
import { analyzeJob, scoreJob } from '@jobos/matching';

export interface ScorerOptions {
  store: JobOsStore;
  logger: Logger;
}

/**
 * Scores stored jobs against the candidate profile.
 *
 * Scoring is a separate pass from fetching so it can be re-run cheaply whenever
 * the profile, weights, or search profile change — the whole point of a
 * deterministic engine is that re-scoring is free and reproducible.
 */
export class JobScorer {
  private readonly store: JobOsStore;
  private readonly logger: Logger;

  constructor(options: ScorerOptions) {
    this.store = options.store;
    this.logger = options.logger.child('scorer');
  }

  /**
   * Score every stored job. Returns the number scored, or 0 when there is no
   * candidate profile yet — jobs are still discoverable, just unranked.
   */
  scoreAll(): number {
    const candidate = this.store.candidate.getDossier();
    if (!candidate) {
      this.logger.info('Skipping scoring — no candidate profile has been imported yet');
      return 0;
    }

    const settings = this.store.settings.getAll();
    const profile = this.store.searchProfiles.getActive();
    const jobs = this.store.jobs.listForScoring();

    const matches: JobMatch[] = [];
    let failures = 0;

    for (const job of jobs) {
      try {
        const analysis = analyzeJob({
          title: job.title,
          descriptionText: job.descriptionText,
          remoteType: job.remoteType,
          locations: job.locations,
        });

        const result = scoreJob(
          {
            title: job.title,
            descriptionText: job.descriptionText,
            remoteType: job.remoteType,
            locations: job.locations,
            salary: toSalaryInfo(job),
            postedAt: job.postedAt,
            companyName: job.companyName,
          },
          analysis,
          {
            candidate,
            profile,
            metros: settings.metroAreas,
            weights: settings.scoreWeights,
            scoreAdjustment: job.scoreAdjustment,
          },
        );

        matches.push({ ...result, jobId: job.id });
      } catch (err) {
        // A single unscoreable posting must not abandon the rest of the queue.
        failures++;
        this.logger.warn('Could not score a job', { jobId: job.id, error: errorMessage(err) });
      }
    }

    this.store.matches.upsertMany(matches);
    this.logger.info('Scoring pass complete', { scored: matches.length, failures });
    return matches.length;
  }
}

function toSalaryInfo(job: {
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: string | null;
  salaryAnnualMin: number | null;
  salaryAnnualMax: number | null;
  salaryRaw: string | null;
}): SalaryInfo | null {
  if (job.salaryMin === null && job.salaryMax === null) return null;
  return {
    min: job.salaryMin,
    max: job.salaryMax,
    currency: 'USD',
    period: (job.salaryPeriod as SalaryInfo['period']) ?? 'unknown',
    annualMin: job.salaryAnnualMin,
    annualMax: job.salaryAnnualMax,
    raw: job.salaryRaw,
    source: 'structured',
  };
}
