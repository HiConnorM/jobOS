import type { JobMatch, MissingSkillStat } from '@jobos/shared';
import { eq, sql } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import { jobMatches } from '../schema.js';
import { nowIso, stringifyJson } from '../json.js';

export class MatchRepository {
  constructor(private readonly db: JobOsDatabase) {}

  /**
   * Store a score. One match row per job, replaced on rescore — history is not
   * kept because a stale score against an old profile has no interpretation.
   */
  upsert(match: JobMatch): void {
    const values = {
      jobId: match.jobId,
      score: match.score,
      baseScore: match.baseScore,
      tier: match.tier,
      dimensions: stringifyJson(match.dimensions),
      penalties: stringifyJson(match.penalties),
      explanation: stringifyJson(match.explanation),
      matchedSkills: stringifyJson(match.matchedSkills),
      missingSkills: stringifyJson(match.missingSkills),
      recommendedResumeVariant: match.recommendedResumeVariant,
      analysis: stringifyJson(match.analysis),
      primaryRoleFamily: match.analysis.primaryRoleFamily,
      seniority: match.analysis.seniority,
      degreeRequirement: match.analysis.degreeRequirement,
      clearance: match.analysis.clearance,
      riskCount: match.explanation.risks.length,
      scoredAt: match.scoredAt || nowIso(),
    };

    this.db
      .insert(jobMatches)
      .values(values)
      .onConflictDoUpdate({ target: jobMatches.jobId, set: values })
      .run();
  }

  upsertMany(matches: JobMatch[]): number {
    this.db.transaction(() => {
      for (const match of matches) this.upsert(match);
    });
    return matches.length;
  }

  deleteForJob(jobId: number): void {
    this.db.delete(jobMatches).where(eq(jobMatches.jobId, jobId)).run();
  }

  /**
   * Aggregate missing skills across well-matched jobs — the evidence-based
   * learning roadmap.
   *
   * Restricted to jobs above a score threshold on purpose: counting gaps from
   * postings that were never a fit would recommend learning the wrong things.
   */
  missingSkillStats(minScore = 80, limit = 25): MissingSkillStat[] {
    return this.db
      .all<MissingSkillStat & { exampleTitlesRaw: string }>(
        sql`
      SELECT
        skill.value AS skill,
        COUNT(DISTINCT m.job_id) AS jobCount,
        ROUND(AVG(m.score), 1) AS averageScore,
        json_group_array(DISTINCT j.title) AS exampleTitlesRaw
      FROM job_matches m
      JOIN jobs j ON j.id = m.job_id
      JOIN json_each(m.missing_skills) AS skill
      WHERE m.score >= ${minScore} AND j.is_active = 1
      GROUP BY skill.value
      ORDER BY jobCount DESC, averageScore DESC
      LIMIT ${limit}
    `,
      )
      .map((row) => ({
        skill: row.skill,
        jobCount: row.jobCount,
        averageScore: row.averageScore,
        exampleTitles: safeTitles(row.exampleTitlesRaw),
      }));
  }

  /** Technologies most common among good-fit jobs. */
  topTechnologies(minScore = 70, limit = 20): { skill: string; jobCount: number }[] {
    return this.db.all<{ skill: string; jobCount: number }>(sql`
      SELECT skill.value AS skill, COUNT(DISTINCT m.job_id) AS jobCount
      FROM job_matches m
      JOIN jobs j ON j.id = m.job_id
      JOIN json_each(m.matched_skills) AS skill
      WHERE m.score >= ${minScore} AND j.is_active = 1
      GROUP BY skill.value
      ORDER BY jobCount DESC
      LIMIT ${limit}
    `);
  }

  count(): number {
    const row = this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM job_matches`);
    return row?.n ?? 0;
  }
}

function safeTitles(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t): t is string => typeof t === 'string').slice(0, 3);
  } catch {
    return [];
  }
}
