import type { ClearanceLevel } from '@jobos/shared';
import { splitSentences } from '@jobos/shared';

const TS_SCI =
  /\b(?:ts\/sci|ts-sci|top\s+secret\s*\/\s*sci|sci\s+with\s+(?:a\s+)?(?:ci|full[- ]scope)\s+poly|sensitive\s+compartmented\s+information)\b/i;
const TOP_SECRET = /\btop\s+secret\b|\bts\s+clearance\b|\bactive\s+ts\b/i;
const SECRET = /\b(?:secret\s+clearance|active\s+secret|dod\s+secret|interim\s+secret)\b/i;
const PUBLIC_TRUST = /\bpublic\s+trust\b|\bmbi\b|\bsuitability\s+clearance\b/i;
const GENERIC =
  /\b(?:security\s+clearance|government\s+clearance|federal\s+clearance|clearance\s+required|active\s+clearance|dod\s+clearance|q\s+clearance|l\s+clearance)\b/i;

/** Language that means the employer will sponsor, not that one is already held. */
const OBTAINABLE =
  /\b(?:ability\s+to\s+obtain|able\s+to\s+obtain|willing(?:ness)?\s+to\s+obtain|eligible\s+to\s+obtain|must\s+be\s+able\s+to\s+obtain|we\s+will\s+sponsor|clearance\s+sponsorship|sponsor\s+(?:a\s+)?(?:security\s+)?clearance|obtain\s+and\s+maintain\s+a\s+(?:security\s+)?clearance|or\s+ability\s+to\s+obtain)\b/i;

const ACTIVE_REQUIRED =
  /\b(?:active\s+(?:and\s+current\s+)?(?:security\s+)?clearance|currently\s+hold|must\s+(?:currently\s+)?(?:possess|hold)|existing\s+clearance|current\s+active)\b/i;

const CITIZENSHIP =
  /\b(?:u\.?s\.?\s+citizen(?:ship)?(?:\s+is)?\s+(?:required|mandatory)|must\s+be\s+a\s+u\.?s\.?\s+citizen|us\s+citizenship\s+required|sole\s+u\.?s\.?\s+citizen|restricted\s+to\s+u\.?s\.?\s+citizens|itar)\b/i;

export interface ClearanceDetection {
  level: ClearanceLevel;
  isObtainable: boolean;
  requiresUsCitizenship: boolean;
  evidence: string | null;
  citizenshipEvidence: string | null;
}

/**
 * Detect clearance and citizenship gates.
 *
 * The obtainable-vs-held distinction is the important one. A posting that will
 * sponsor a clearance is worth applying to; one demanding an active TS/SCI is
 * not, for a candidate who does not hold one. Conflating them would either
 * discard a whole viable segment of the market or waste time on impossible ones.
 */
export function detectClearance(text: string): ClearanceDetection {
  const empty: ClearanceDetection = {
    level: 'none',
    isObtainable: false,
    requiresUsCitizenship: false,
    evidence: null,
    citizenshipEvidence: null,
  };
  if (!text) return empty;

  const sentences = splitSentences(text);
  let level: ClearanceLevel = 'none';
  let evidence: string | null = null;
  let obtainable = false;
  let sawActiveRequirement = false;
  let citizenship = false;
  let citizenshipEvidence: string | null = null;

  for (const sentence of sentences) {
    if (CITIZENSHIP.test(sentence)) {
      citizenship = true;
      citizenshipEvidence ??= sentence.slice(0, 300);
    }

    const detected = levelFor(sentence);
    if (detected === 'none') continue;

    if (clearanceRank(detected) > clearanceRank(level)) {
      level = detected;
      evidence = sentence.slice(0, 300);
    }
    if (OBTAINABLE.test(sentence)) obtainable = true;
    if (ACTIVE_REQUIRED.test(sentence)) sawActiveRequirement = true;
  }

  return {
    level,
    // An explicit "must currently hold" overrides any softer phrasing elsewhere.
    isObtainable: obtainable && !sawActiveRequirement,
    requiresUsCitizenship: citizenship,
    evidence,
    citizenshipEvidence,
  };
}

function levelFor(sentence: string): ClearanceLevel {
  if (TS_SCI.test(sentence)) return 'ts_sci';
  if (TOP_SECRET.test(sentence)) return 'top_secret';
  if (SECRET.test(sentence)) return 'secret';
  if (PUBLIC_TRUST.test(sentence)) return 'public_trust';
  if (GENERIC.test(sentence)) return 'unspecified';
  return 'none';
}

function clearanceRank(level: ClearanceLevel): number {
  switch (level) {
    case 'none':
      return 0;
    case 'public_trust':
      return 1;
    case 'unspecified':
      return 2;
    case 'secret':
      return 3;
    case 'top_secret':
      return 4;
    case 'ts_sci':
      return 5;
  }
}

export const CLEARANCE_LABELS: Record<ClearanceLevel, string> = {
  none: 'None',
  public_trust: 'Public Trust',
  unspecified: 'Security clearance (level unspecified)',
  secret: 'Secret',
  top_secret: 'Top Secret',
  ts_sci: 'TS/SCI',
};
