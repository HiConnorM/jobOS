import { splitSentences } from '@jobos/shared';

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
};

const RANGE_RE =
  /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\s*(?:\+|plus)?\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i;

const SINGLE_RE =
  /\b(?:(?:at\s+least|minimum\s+(?:of\s+)?|min\.?\s*|over|more\s+than)\s*)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\s*(?:\+|plus)?\s*(?:years?|yrs?)\b/i;

/** Sentences about vacation, tenure, or company age are not experience requirements. */
const IRRELEVANT_CONTEXT =
  /\b(?:vacation|pto|paid\s+time|tenure|founded|in\s+business|anniversary|over\s+the\s+(?:past|last)\s+\d+\s+years|for\s+the\s+past)\b/i;

const EXPERIENCE_CONTEXT =
  /\b(?:experience|background|working|professional|industry|hands[- ]on|building|developing|engineering|track\s+record|expertise)\b/i;

export interface ExperienceRequirement {
  min: number | null;
  max: number | null;
  evidence: string | null;
}

/**
 * Find the years-of-experience requirement.
 *
 * Only the lowest credible minimum is kept: postings commonly list "5+ years
 * of engineering" alongside "3+ years with Kubernetes", and the headline
 * requirement — the one that actually gates an application — is the smaller,
 * broader one being asked of the whole role.
 */
export function detectExperienceYears(text: string): ExperienceRequirement {
  if (!text) return { min: null, max: null, evidence: null };

  const candidates: { min: number; max: number | null; sentence: string }[] = [];

  for (const sentence of splitSentences(text)) {
    if (IRRELEVANT_CONTEXT.test(sentence)) continue;
    if (!EXPERIENCE_CONTEXT.test(sentence)) continue;

    const range = RANGE_RE.exec(sentence);
    if (range) {
      const min = toNumber(range[1]!);
      const max = toNumber(range[2]!);
      if (min !== null && min <= 40) {
        candidates.push({ min, max, sentence: sentence.slice(0, 300) });
        continue;
      }
    }
    const single = SINGLE_RE.exec(sentence);
    if (single) {
      const min = toNumber(single[1]!);
      if (min !== null && min > 0 && min <= 40) {
        candidates.push({ min, max: null, sentence: sentence.slice(0, 300) });
      }
    }
  }

  if (candidates.length === 0) return { min: null, max: null, evidence: null };
  candidates.sort((a, b) => a.min - b.min);
  const chosen = candidates[0]!;
  return { min: chosen.min, max: chosen.max, evidence: chosen.sentence };
}

function toNumber(token: string): number | null {
  const lower = token.toLowerCase();
  if (lower in WORD_NUMBERS) return WORD_NUMBERS[lower]!;
  const n = Number.parseInt(token, 10);
  return Number.isFinite(n) ? n : null;
}
