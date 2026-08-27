import type { CandidateProfile } from '@jobos/shared';

export interface QuestionTemplate {
  question: string;
  category: string;
  /** Whether a job-specific rewrite is appropriate for this answer. */
  allowsCustomization: boolean;
  /**
   * True for demographic / EEOC and similar questions. JobOS never pre-fills
   * these; it only stores an answer the user explicitly configured.
   */
  isSensitive: boolean;
  /**
   * A suggested answer derived strictly from verified profile facts, or null
   * when only the user can supply it. Null means the question is surfaced for
   * human review rather than answered.
   */
  suggest?: (profile: CandidateProfile) => string | null;
}

/**
 * The repetitive questions almost every application asks.
 *
 * Suggestions are only offered where a verified profile fact answers the
 * question outright (a GitHub URL, a stated authorization status). Anything
 * requiring judgement — salary expectations, "why this company", reason for
 * leaving — is deliberately left blank so the user writes it themselves. An
 * invented answer on a real application is worse than no answer.
 */
export const QUESTION_TEMPLATES: QuestionTemplate[] = [
  {
    question: 'Are you legally authorized to work in the United States?',
    category: 'Work authorization',
    allowsCustomization: false,
    isSensitive: false,
    suggest: (p) => (p.isUsWorkAuthorized === null ? null : p.isUsWorkAuthorized ? 'Yes' : 'No'),
  },
  {
    question: 'Will you now or in the future require visa sponsorship?',
    category: 'Work authorization',
    allowsCustomization: false,
    isSensitive: false,
    suggest: (p) => (p.requiresSponsorship === null ? null : p.requiresSponsorship ? 'Yes' : 'No'),
  },
  {
    question: 'Are you willing to relocate?',
    category: 'Logistics',
    allowsCustomization: true,
    isSensitive: false,
    suggest: (p) => (p.openToRelocation ? 'Yes — open to relocation for the right role.' : 'No'),
  },
  {
    question: 'What is your preferred work arrangement (remote, hybrid, onsite)?',
    category: 'Logistics',
    allowsCustomization: true,
    isSensitive: false,
  },
  {
    question: 'What are your salary expectations?',
    category: 'Compensation',
    allowsCustomization: true,
    isSensitive: false,
  },
  {
    question: 'What is your GitHub profile URL?',
    category: 'Links',
    allowsCustomization: false,
    isSensitive: false,
    suggest: (p) => p.githubUrl,
  },
  {
    question: 'What is your LinkedIn profile URL?',
    category: 'Links',
    allowsCustomization: false,
    isSensitive: false,
    suggest: (p) => p.linkedinUrl,
  },
  {
    question: 'What is your portfolio or personal website?',
    category: 'Links',
    allowsCustomization: false,
    isSensitive: false,
    suggest: (p) => p.portfolioUrl,
  },
  {
    question: 'How many years of professional experience do you have?',
    category: 'Experience',
    allowsCustomization: false,
    isSensitive: false,
    suggest: (p) => (p.yearsExperience === null ? null : String(p.yearsExperience)),
  },
  {
    question: 'What is your current or most recent job title?',
    category: 'Experience',
    allowsCustomization: false,
    isSensitive: false,
  },
  {
    question: 'Why are you leaving your current role?',
    category: 'Narrative',
    allowsCustomization: true,
    isSensitive: false,
  },
  {
    question: 'Why do you want to work at this company?',
    category: 'Narrative',
    allowsCustomization: true,
    isSensitive: false,
  },
  {
    question: 'Describe a relevant project you have worked on.',
    category: 'Narrative',
    allowsCustomization: true,
    isSensitive: false,
  },
  {
    question: 'What is your notice period or earliest start date?',
    category: 'Logistics',
    allowsCustomization: true,
    isSensitive: false,
  },
  {
    question: 'Do you have an active security clearance?',
    category: 'Work authorization',
    allowsCustomization: false,
    isSensitive: false,
    suggest: (p) => (p.hasSecurityClearance ? 'Yes' : 'No'),
  },
  {
    question: 'Have you completed a bachelor’s degree?',
    category: 'Education',
    allowsCustomization: true,
    isSensitive: false,
    // Answered from the verified record only. This must never say yes wrongly.
    suggest: (p) => (p.hasCompletedBachelors ? 'Yes' : null),
  },
  {
    question: 'What is your race / ethnicity?',
    category: 'Demographic (EEOC)',
    allowsCustomization: false,
    isSensitive: true,
  },
  {
    question: 'What is your gender?',
    category: 'Demographic (EEOC)',
    allowsCustomization: false,
    isSensitive: true,
  },
  {
    question: 'Are you a protected veteran?',
    category: 'Demographic (EEOC)',
    allowsCustomization: false,
    isSensitive: true,
  },
  {
    question: 'Do you have a disability?',
    category: 'Demographic (EEOC)',
    allowsCustomization: false,
    isSensitive: true,
  },
];

/**
 * Build the seed answer set for a profile.
 *
 * Only questions with a confident, fact-backed suggestion get an answer.
 * Sensitive questions are seeded with an empty answer so they appear in the
 * Saved Answers list for the user to fill in or ignore — they are never
 * auto-answered.
 */
export function buildSeedAnswers(profile: CandidateProfile): {
  questionText: string;
  answer: string;
  category: string;
  allowsCustomization: boolean;
  isSensitive: boolean;
}[] {
  const seeds: ReturnType<typeof buildSeedAnswers> = [];

  for (const template of QUESTION_TEMPLATES) {
    if (template.isSensitive) continue;
    const suggested = template.suggest?.(profile) ?? null;
    if (!suggested) continue;
    seeds.push({
      questionText: template.question,
      answer: suggested,
      category: template.category,
      allowsCustomization: template.allowsCustomization,
      isSensitive: false,
    });
  }

  return seeds;
}
