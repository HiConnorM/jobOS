import type { ResumeRecord, ResumeVariant, SavedAnswer } from '@jobos/shared';
import { QUESTION_TEMPLATES } from './questions.js';

export interface PreparedQuestion {
  question: string;
  answer: string;
  source: 'saved';
}

export interface UnansweredQuestion {
  question: string;
  reason: string;
}

export interface ApplicationPrep {
  matched: PreparedQuestion[];
  unmatched: UnansweredQuestion[];
  recommendedResumeVariant: ResumeVariant | null;
  recommendedResume: ResumeRecord | null;
  applyUrl: string;
}

export interface PrepareInput {
  applyUrl: string;
  recommendedResumeVariant: ResumeVariant | null;
  recommendedResume: ResumeRecord | null;
  savedAnswers: SavedAnswer[];
  /** Resolves a question to a stored answer using the same key normalisation. */
  lookup: (question: string) => SavedAnswer | null;
}

/**
 * Assemble what the user needs in front of them to fill in an application.
 *
 * The contract is: never invent an answer. A question with no approved answer
 * is returned in `unmatched` with the reason, so it shows up as something the
 * human must write rather than silently disappearing — or worse, being filled
 * with something plausible that the candidate never said.
 */
export function prepareApplication(input: PrepareInput): ApplicationPrep {
  const matched: PreparedQuestion[] = [];
  const unmatched: UnansweredQuestion[] = [];

  for (const template of QUESTION_TEMPLATES) {
    const saved = input.lookup(template.question);

    if (template.isSensitive) {
      // Demographic questions are only ever answered from an explicit
      // configuration, and never suggested by JobOS.
      if (saved && saved.answer.trim().length > 0) {
        matched.push({ question: template.question, answer: saved.answer, source: 'saved' });
      } else {
        unmatched.push({
          question: template.question,
          reason:
            'Demographic question — JobOS will not answer this unless you configure a response.',
        });
      }
      continue;
    }

    if (saved && saved.answer.trim().length > 0) {
      matched.push({ question: template.question, answer: saved.answer, source: 'saved' });
      continue;
    }

    unmatched.push({
      question: template.question,
      reason: template.allowsCustomization
        ? 'No approved answer yet — this one needs your own words.'
        : 'No approved answer yet — add one in Saved Answers to reuse it.',
    });
  }

  // Any additional answers the user saved themselves are worth surfacing too.
  const templateQuestions = new Set(QUESTION_TEMPLATES.map((t) => t.question));
  for (const saved of input.savedAnswers) {
    if (templateQuestions.has(saved.questionText)) continue;
    if (saved.answer.trim().length === 0) continue;
    matched.push({ question: saved.questionText, answer: saved.answer, source: 'saved' });
  }

  return {
    matched,
    unmatched,
    recommendedResumeVariant: input.recommendedResumeVariant,
    recommendedResume: input.recommendedResume,
    applyUrl: input.applyUrl,
  };
}
