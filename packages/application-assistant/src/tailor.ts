import type {
  CandidateDossier,
  CandidateExperience,
  CandidateSkill,
  JobAnalysis,
  ResumeBullet,
  ResumeVariant,
  ScoredBullet,
  TailoredExperience,
  TailoredResume,
} from '@jobos/shared';

export type { ResumeBullet, ScoredBullet, TailoredExperience, TailoredResume };
import { extractSkills, findSkill } from '@jobos/matching';

/**
 * Job-specific resume tailoring.
 *
 * The single rule this module exists to enforce: **nothing is ever invented.**
 * Every line of a tailored resume is a verbatim sentence the candidate already
 * wrote, every skill is one already recorded in the dossier at the confidence
 * the resume supports, and every date is the one on file.
 *
 * What tailoring means here is therefore selection, ordering, and emphasis —
 * exactly what a careful human editor does. It decides which of the
 * candidate's real bullets lead, which projects are worth the space, and which
 * of their real skills to list first. It does not rewrite prose, because
 * rewriting is where a claim quietly grows: "worked with Postgres" becoming
 * "expert in Postgres" is a fabrication even though every word came from
 * somewhere real.
 *
 * Gaps are surfaced rather than papered over. If a posting asks for Go and the
 * candidate has never shipped Go, the tailored resume says so in the report and
 * the resume itself simply stays silent — it never implies otherwise.
 */

export interface TailorOptions {
  /** Maximum bullets to keep per role. Beyond this, the weakest are dropped. */
  maxBulletsPerRole?: number;
  /** Maximum projects to include. */
  maxProjects?: number;
  /** Maximum skills to list. */
  maxSkills?: number;
}

const DEFAULTS = { maxBulletsPerRole: 5, maxProjects: 3, maxSkills: 24 };

/** A figure in a bullet — "40%", "2M", "10+" — signals measurable impact. */
const METRIC_RE = /\d+\s*(?:%|x\b|k\b|m\b|\+|,\d{3})|\b\d{2,}\b/i;

/**
 * Build the bullet library from a dossier.
 *
 * Every highlight the candidate wrote becomes one entry, tagged with the skills
 * its own text demonstrates. Tagging reads the bullet itself rather than the
 * role's overall skill list, because that is what makes the evidence honest: a
 * bullet earns credit for Postgres only if it actually mentions Postgres.
 */
export function buildBulletLibrary(dossier: CandidateDossier): ResumeBullet[] {
  const bullets: ResumeBullet[] = [];

  dossier.experiences.forEach((experience, index) => {
    experience.highlights.forEach((text, position) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      bullets.push({
        id: `experience:${index}:${position}`,
        kind: 'experience',
        parentIndex: index,
        text: trimmed,
        context: experience.employer,
        skills: skillsIn(trimmed),
        hasMetric: METRIC_RE.test(trimmed),
      });
    });
  });

  dossier.projects.forEach((project, index) => {
    project.highlights.forEach((text, position) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      bullets.push({
        id: `project:${index}:${position}`,
        kind: 'project',
        parentIndex: index,
        text: trimmed,
        // A project's declared stack counts as evidence for its own bullets.
        skills: unique([...skillsIn(trimmed), ...project.technologies.map(canonical)]),
        context: project.name,
        hasMetric: METRIC_RE.test(trimmed),
      });
    });
  });

  return bullets;
}

/**
 * Score one bullet against a posting.
 *
 * Weighted so that evidence for something the posting called *required* counts
 * far more than a passing mention of a nice-to-have, and a bullet with a figure
 * in it edges out an equivalent one without.
 */
export function scoreBullet(bullet: ResumeBullet, analysis: JobAnalysis): ScoredBullet {
  const required = new Set(analysis.requiredSkills.map(canonical));
  const preferred = new Set(analysis.preferredSkills.map(canonical));

  const matched: string[] = [];
  let score = 0;

  for (const skill of bullet.skills) {
    if (required.has(skill)) {
      score += 25;
      matched.push(skill);
    } else if (preferred.has(skill)) {
      score += 12;
      matched.push(skill);
    } else {
      // Still relevant engineering evidence, just not something they asked for.
      score += 2;
    }
  }

  if (bullet.hasMetric) score += 6;
  // A bullet nobody asked about is not worthless — it still shows scope.
  if (matched.length === 0) score += 1;

  return { ...bullet, relevance: Math.min(100, score), matched: unique(matched) };
}

/**
 * Produce a tailored resume for one posting.
 *
 * Roles keep their real order (most recent first) because a resume that
 * reshuffles employment history to flatter a posting misrepresents the career.
 * Only the bullets *within* each role are reordered, and only whole bullets are
 * dropped — never edited down.
 */
export function tailorResume(input: {
  jobId: number;
  jobTitle: string;
  employerName: string;
  analysis: JobAnalysis;
  dossier: CandidateDossier;
  variant: ResumeVariant;
  options?: TailorOptions;
}): TailoredResume {
  const { maxBulletsPerRole, maxProjects, maxSkills } = { ...DEFAULTS, ...input.options };
  const { analysis, dossier } = input;

  const library = buildBulletLibrary(dossier).map((b) => scoreBullet(b, analysis));
  const rationale: string[] = [];

  // --- Experience: real order, relevant bullets first.
  const experiences: TailoredExperience[] = dossier.experiences.map((experience, index) => {
    const own = library
      .filter((b) => b.kind === 'experience' && b.parentIndex === index)
      // Ties keep the resume's own order, so an arbitrary reshuffle never happens.
      .sort((a, b) => b.relevance - a.relevance || a.id.localeCompare(b.id));

    const bullets = own.slice(0, maxBulletsPerRole);
    const omitted = own.slice(maxBulletsPerRole);

    if (omitted.length > 0) {
      rationale.push(
        `${experience.employer}: kept ${bullets.length} of ${own.length} bullets, dropping the ${omitted.length} least relevant to this posting.`,
      );
    }
    return {
      employer: experience.employer,
      title: experience.title,
      startDate: experience.startDate,
      endDate: experience.endDate,
      isCurrent: experience.isCurrent,
      bullets,
      omitted,
    };
  });

  // --- Projects: ranked by how much of the posting they evidence.
  const projectScores = dossier.projects.map((project, index) => {
    const own = library.filter((b) => b.kind === 'project' && b.parentIndex === index);
    return {
      project,
      index,
      score: own.reduce((sum, b) => sum + b.relevance, 0),
      matches: own.some((b) => b.matched.length > 0),
    };
  });

  // A project earns its space by evidencing something the posting asked for.
  // Space on a resume is finite, and an unrelated side project displaces a
  // relevant one. When nothing matches — a vague posting naming no skills —
  // the best-scoring projects are kept rather than leaving the section empty.
  const relevant = projectScores.filter((p) => p.matches);
  const pool = relevant.length > 0 ? relevant : projectScores;
  const projects = pool
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, maxProjects)
    .map((p) => p.project);

  if (dossier.projects.length > projects.length) {
    rationale.push(
      `Included ${projects.length} of ${dossier.projects.length} projects, chosen by overlap with what this posting asks for.`,
    );
  }

  // --- Skills: the candidate's own, ordered by what the posting wants.
  const wanted = new Map<string, number>();
  analysis.requiredSkills.forEach((s) => wanted.set(canonical(s), 2));
  analysis.preferredSkills.forEach((s) => {
    const key = canonical(s);
    if (!wanted.has(key)) wanted.set(key, 1);
  });

  const skills = [...dossier.skills]
    .sort((a, b) => {
      const rank = (wanted.get(canonical(b.name)) ?? 0) - (wanted.get(canonical(a.name)) ?? 0);
      if (rank !== 0) return rank;
      return confidenceRank(b) - confidenceRank(a);
    })
    .slice(0, maxSkills);

  // --- Summary: the candidate's own sentences, never new prose.
  const summary = selectSummarySentences(dossier.profile.summary ?? '', analysis);
  if (summary.length > 0) {
    rationale.push(
      `Summary uses ${summary.length} sentence(s) from your own resume, unedited and in their original order.`,
    );
  }

  // --- Evidence and gaps.
  const evidence: TailoredResume['evidence'] = [];
  const covered = new Set<string>();
  const kept = [
    ...experiences.flatMap((e) => e.bullets),
    ...library.filter((b) => b.kind === 'project'),
  ];

  for (const requirement of [...analysis.requiredSkills, ...analysis.preferredSkills]) {
    const key = canonical(requirement);
    if (covered.has(key)) continue;
    const proof = kept.find((b) => b.skills.includes(key));
    if (proof) {
      evidence.push({ requirement, bulletId: proof.id, bulletText: proof.text });
      covered.add(key);
    }
  }

  const owned = new Set(dossier.skills.map((s) => canonical(s.name)));
  const gaps = unique(
    [...analysis.requiredSkills, ...analysis.preferredSkills]
      .filter((s) => !owned.has(canonical(s)))
      .map((s) => s),
  );

  if (gaps.length > 0) {
    rationale.push(
      `${gaps.length} requirement(s) are not evidenced anywhere in your resume and were left out rather than implied: ${gaps.join(', ')}.`,
    );
  }

  return {
    jobId: input.jobId,
    jobTitle: input.jobTitle,
    employerName: input.employerName,
    variant: input.variant,
    headline: dossier.profile.headline ?? null,
    summary,
    experiences,
    projects,
    skills,
    evidence,
    gaps,
    rationale,
  };
}

/**
 * Pick sentences from the candidate's existing summary.
 *
 * Selection only — the sentences are kept verbatim and in their original order.
 * Rewriting a summary to match a posting is exactly the step where an honest
 * document turns into a fabricated one, so it is not offered at all.
 */
export function selectSummarySentences(summary: string, analysis: JobAnalysis): string[] {
  const sentences = summary
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (sentences.length <= 2) return sentences;

  const wanted = new Set([...analysis.requiredSkills, ...analysis.preferredSkills].map(canonical));

  const ranked = sentences.map((text, index) => {
    const hits = skillsIn(text).filter((s) => wanted.has(s)).length;
    return { text, index, hits };
  });

  const chosen = ranked
    .slice()
    .sort((a, b) => b.hits - a.hits || a.index - b.index)
    .slice(0, 3)
    .sort((a, b) => a.index - b.index);

  return chosen.map((c) => c.text);
}

function skillsIn(text: string): string[] {
  return unique(extractSkills(text).map((s) => s.canonical));
}

function canonical(name: string): string {
  return findSkill(name)?.canonical ?? name.trim();
}

function confidenceRank(skill: CandidateSkill): number {
  if (skill.confidence === 'demonstrated') return 3;
  if (skill.confidence === 'familiar') return 2;
  return 1;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/** Convenience for callers that only need the ordered roles. */
export function tailoredRoleCount(resume: TailoredResume): number {
  return resume.experiences.filter((e) => e.bullets.length > 0).length;
}

export type { CandidateExperience };
