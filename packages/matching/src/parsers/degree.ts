import type { DegreeRequirement } from '@jobos/shared';
import { splitSentences } from '@jobos/shared';

const BACHELORS =
  /\b(?:bachelor'?s?(?:\s+degree)?|b\.?s\.?(?:\s+degree)?|b\.?a\.?(?:\s+degree)?|undergraduate\s+degree|4[- ]year\s+degree|college\s+degree|degree\s+in\s+(?:computer|software|engineering|information))\b/i;

const ADVANCED =
  /\b(?:master'?s?(?:\s+degree)?|m\.?s\.?(?:\s+degree)?|m\.?eng\.?|mba|ph\.?d\.?|doctorate|doctoral)\b/i;

/** Phrases that make a degree optional. Their presence changes the outcome entirely. */
const EQUIVALENT =
  /\b(?:or\s+equivalent(?:\s+(?:practical\s+)?(?:work\s+)?experience)?|or\s+relevant\s+(?:work\s+)?experience|or\s+commensurate\s+experience|equivalent\s+(?:practical\s+)?experience|in\s+lieu\s+of\s+a\s+degree|degree\s+or\s+equivalent|or\s+comparable\s+experience|experience\s+in\s+lieu\s+of|we\s+(?:don'?t|do\s+not)\s+require\s+a\s+degree|no\s+degree\s+required|degree\s+is\s+not\s+required)\b/i;

const PREFERRED =
  /\b(?:preferred|a\s+plus|nice\s+to\s+have|desirable|ideally|bonus\s+points|would\s+be\s+(?:a\s+)?(?:plus|great)|not\s+required)\b/i;

const REQUIRED =
  /\b(?:required|must\s+have|minimum|at\s+least|requirement|you\s+have|we\s+require|mandatory)\b/i;

/** Postings that state outright that no degree is needed. */
const EXPLICITLY_NO_DEGREE =
  /\b(?:no\s+degree\s+(?:is\s+)?required|degree\s+is\s+not\s+required|we\s+(?:don'?t|do\s+not)\s+require\s+a\s+degree|a\s+degree\s+is\s+not\s+necessary|without\s+a\s+degree)\b/i;

export interface DegreeDetection {
  requirement: DegreeRequirement;
  evidence: string | null;
  mentionsAdvanced: boolean;
}

/**
 * Classify a posting's degree expectation.
 *
 * "Degree required", "degree or equivalent experience", and "degree preferred"
 * are three different situations for a candidate without a completed degree,
 * and collapsing them would either hide good jobs or waste time on closed ones.
 * When a posting says both, the softer reading wins — that is how a recruiter
 * would read it too.
 */
export function detectDegreeRequirement(text: string): DegreeDetection {
  if (!text) return { requirement: 'none', evidence: null, mentionsAdvanced: false };

  const sentences = splitSentences(text);

  // An explicit "no degree required" is a positive signal worth surfacing, but
  // it names no degree noun, so it has to be matched before the per-sentence
  // scan below — which only considers sentences mentioning a credential.
  const explicitlyOptional = sentences.find((s) => EXPLICITLY_NO_DEGREE.test(s));
  if (explicitlyOptional) {
    return {
      requirement: 'or_equivalent_experience',
      evidence: explicitlyOptional.slice(0, 300),
      mentionsAdvanced: false,
    };
  }
  let best: DegreeDetection = { requirement: 'none', evidence: null, mentionsAdvanced: false };
  let sawAdvancedRequired = false;
  let advancedEvidence: string | null = null;

  for (const sentence of sentences) {
    const hasBachelors = BACHELORS.test(sentence);
    const hasAdvanced = ADVANCED.test(sentence);
    if (!hasBachelors && !hasAdvanced) continue;

    const softened = EQUIVALENT.test(sentence);
    const preferred = PREFERRED.test(sentence);
    const required = REQUIRED.test(sentence);

    if (hasAdvanced && !hasBachelors && required && !preferred && !softened) {
      sawAdvancedRequired = true;
      advancedEvidence = sentence;
    }

    let level: DegreeRequirement;
    if (softened) level = 'or_equivalent_experience';
    else if (preferred) level = 'preferred';
    else if (required) level = 'required';
    else level = 'preferred';

    if (rank(level) > rank(best.requirement)) {
      best = {
        requirement: level,
        evidence: sentence.slice(0, 300),
        mentionsAdvanced: hasAdvanced,
      };
    } else if (best.evidence === null) {
      best = {
        requirement: level,
        evidence: sentence.slice(0, 300),
        mentionsAdvanced: hasAdvanced,
      };
    }
  }

  // A hard master's/PhD gate is strictly worse than a bachelor's gate and is
  // reported separately so it can be penalised harder.
  if (sawAdvancedRequired && best.requirement !== 'or_equivalent_experience') {
    return {
      requirement: 'advanced_required',
      evidence: advancedEvidence?.slice(0, 300) ?? best.evidence,
      mentionsAdvanced: true,
    };
  }
  return best;
}

/** Softer readings outrank harder ones so a single "or equivalent" wins. */
function rank(requirement: DegreeRequirement): number {
  switch (requirement) {
    case 'none':
      return 0;
    case 'preferred':
      return 1;
    case 'required':
      return 2;
    case 'advanced_required':
      return 3;
    case 'or_equivalent_experience':
      return 4;
  }
}
