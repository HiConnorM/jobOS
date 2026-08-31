import type { CandidateProject, CandidateSkill, ResumeVariant } from './candidate.js';

/**
 * Job-specific resume tailoring.
 *
 * These types cross the IPC boundary, so they live here rather than beside the
 * engine that produces them. The engine is in `@jobos/application-assistant`.
 *
 * The invariant they exist to express: a tailored resume is a *selection* from
 * the candidate's own resume, never a rewrite of it. Every `text` field below
 * holds a sentence the candidate wrote, unedited.
 */

/** One verbatim bullet from the candidate's own resume, with its provenance. */
export interface ResumeBullet {
  /** Stable within a dossier: "experience:0:2" or "project:1:0". */
  id: string;
  kind: 'experience' | 'project';
  /** Index of the parent role or project in the dossier. */
  parentIndex: number;
  /** The bullet exactly as the candidate wrote it. Never edited. */
  text: string;
  /** Employer or project this came from, for display. */
  context: string;
  /** Canonical skills this sentence actually evidences. */
  skills: string[];
  /** True when the bullet contains a figure — usually stronger evidence. */
  hasMetric: boolean;
}

export interface ScoredBullet extends ResumeBullet {
  /** 0–100. How well this bullet answers what the posting asked for. */
  relevance: number;
  /** Which of the posting's skills this bullet demonstrates. */
  matched: string[];
}

export interface TailoredExperience {
  employer: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  isCurrent: boolean;
  /** The role's own bullets, reordered so the relevant ones lead. */
  bullets: ScoredBullet[];
  /** Bullets dropped for length, kept here so the choice stays inspectable. */
  omitted: ScoredBullet[];
}

export interface TailoredResume {
  jobId: number;
  jobTitle: string;
  employerName: string;
  variant: ResumeVariant;
  /** The candidate's real headline. Never rewritten for the posting. */
  headline: string | null;
  /** Sentences selected from the candidate's own summary, in original order. */
  summary: string[];
  experiences: TailoredExperience[];
  projects: CandidateProject[];
  /** The candidate's real skills, ordered by relevance to this posting. */
  skills: CandidateSkill[];
  /** Posting requirements this resume can evidence, and what evidences them. */
  evidence: { requirement: string; bulletId: string; bulletText: string }[];
  /** Posting requirements the candidate cannot evidence. Never hidden. */
  gaps: string[];
  /** Plain-language account of every choice made, for review before sending. */
  rationale: string[];
}
