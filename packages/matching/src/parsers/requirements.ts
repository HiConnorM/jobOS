import { splitSentences } from '@jobos/shared';

export interface RequirementSections {
  /** Text under "Requirements" / "You have" / "Must have" headings. */
  required: string;
  /** Text under "Nice to have" / "Preferred" / "Bonus" headings. */
  preferred: string;
  /** Everything else, including responsibilities and company boilerplate. */
  other: string;
}

const REQUIRED_HEADING =
  /^(?:\s*[•\-*•]?\s*)?(?:(?:minimum|basic|core|key|essential)\s+)?(?:requirements?|qualifications?|what\s+you(?:'|’)?ll?\s+need|what\s+we(?:'|’)?re\s+looking\s+for|who\s+you\s+are|you\s+have|must\s+haves?|skills?\s+(?:and|&)\s+experience|about\s+you|your\s+(?:background|experience)|required\s+skills?|we\s+require)\b/i;

const PREFERRED_HEADING =
  /^(?:\s*[•\-*•]?\s*)?(?:(?:nice|good)\s+to\s+haves?|preferred(?:\s+(?:qualifications?|skills?|experience))?|bonus(?:\s+points?)?|pluses?|it(?:'|’)?s\s+a\s+plus|additionally|desired\s+(?:skills?|qualifications?)|extra\s+credit|icing\s+on\s+the\s+cake|even\s+better)\b/i;

const CLOSING_HEADING =
  /^(?:\s*[•\-*•]?\s*)?(?:benefits?|perks?|compensation|salary|what\s+we\s+offer|our\s+(?:benefits|values|culture)|equal\s+opportunity|eeo|about\s+(?:us|the\s+company)|why\s+(?:join|work)|diversity|accommodations?|how\s+to\s+apply|application\s+process|privacy)\b/i;

/**
 * Split a description into required / preferred / other sections.
 *
 * This is what lets required-skill overlap be scored separately from
 * nice-to-haves — a job asking for Kubernetes under "bonus points" is a very
 * different proposition from one gating on it, and a flat keyword scan cannot
 * tell the two apart.
 */
export function splitRequirementSections(text: string): RequirementSections {
  if (!text) return { required: '', preferred: '', other: '' };

  const lines = text.split('\n');
  const required: string[] = [];
  const preferred: string[] = [];
  const other: string[] = [];

  let current: 'required' | 'preferred' | 'other' = 'other';

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;

    // Headings are short lines; a long sentence that happens to start with
    // "Requirements" is body text, not a section break.
    const isHeadingCandidate = trimmed.length <= 90;
    if (isHeadingCandidate) {
      if (PREFERRED_HEADING.test(trimmed)) {
        current = 'preferred';
        continue;
      }
      if (REQUIRED_HEADING.test(trimmed)) {
        current = 'required';
        continue;
      }
      if (CLOSING_HEADING.test(trimmed)) {
        current = 'other';
        continue;
      }
    }

    if (current === 'required') required.push(trimmed);
    else if (current === 'preferred') preferred.push(trimmed);
    else other.push(trimmed);
  }

  // Inline "X is a plus" bullets belong in preferred even inside a required
  // block, which is how most postings are actually written.
  const INLINE_PREFERRED =
    /\b(?:is\s+a\s+(?:big\s+)?plus|nice\s+to\s+have|preferred|bonus|would\s+be\s+great|not\s+required|familiarity\s+with)\b/i;
  const finalRequired: string[] = [];
  for (const line of required) {
    if (INLINE_PREFERRED.test(line)) preferred.push(line);
    else finalRequired.push(line);
  }

  return {
    required: finalRequired.join('\n'),
    preferred: preferred.join('\n'),
    other: other.join('\n'),
  };
}

/** Sentences that read like hard gates, used for evidence quoting. */
export function findRequirementSentences(text: string): string[] {
  return splitSentences(text).filter((s) =>
    /\b(?:must|required|require|minimum|at\s+least|mandatory|need\s+to\s+have)\b/i.test(s),
  );
}
