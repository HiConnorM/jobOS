import type { RoleFamily } from '@jobos/shared';
import { normalizeTitle } from '@jobos/shared';
import {
  DISQUALIFYING_TITLE_TERMS,
  ROLE_FAMILY_DEFINITIONS,
  type TitleMatch,
} from '../taxonomy/titles.js';

/**
 * Classify a job title into role families.
 *
 * Longer phrase matches score higher, so "backend software engineer" resolves
 * to backend_engineer rather than the broader software_engineer. A title can
 * legitimately belong to several families ("Full Stack / Product Engineer"),
 * and all of them are returned so scoring can use the best fit.
 */
export function classifyTitle(title: string): TitleMatch[] {
  const normalized = normalizeTitle(title);
  if (!normalized) return [];

  const padded = ` ${normalized} `;
  if (
    DISQUALIFYING_TITLE_TERMS.some(
      (term) => padded.includes(` ${term.trim()} `) || padded.includes(term),
    )
  ) {
    return [];
  }

  const coreTitle = stripTitleModifiers(normalized);

  const matches: TitleMatch[] = [];
  for (const definition of ROLE_FAMILY_DEFINITIONS) {
    if (definition.exclusions?.some((ex) => padded.includes(ex))) continue;

    let best: { phrase: string; strength: number } | null = null;
    for (const phrase of definition.patterns) {
      if (!padded.includes(phrase)) continue;
      // Coverage is measured against the title with level modifiers removed:
      // "Senior" is scored by the seniority dimension, so letting it dilute
      // the title match here would penalise the same word twice.
      const coverage = phrase.length / Math.max(coreTitle.length, phrase.length);
      const strength = Math.min(1, 0.62 + coverage * 0.38);
      if (!best || strength > best.strength) best = { phrase, strength };
    }
    if (best) {
      matches.push({
        family: definition.family,
        strength: best.strength,
        affinity: definition.affinity,
        matchedPhrase: best.phrase,
      });
    }
  }

  // Drop families whose matched phrase is contained inside a longer match from
  // another family. "ERP Implementation Consultant" matches both the ERP and
  // the generic implementation family; the specific one is the right answer,
  // and affinity alone would let the generic one win.
  const specific = matches.filter(
    (m) =>
      !matches.some(
        (other) =>
          other !== m &&
          other.matchedPhrase.length > m.matchedPhrase.length &&
          other.matchedPhrase.includes(m.matchedPhrase),
      ),
  );

  // Rank by how useful the match is to the candidate, not just how well it
  // matched the string — an exact "QA Engineer" hit should not outrank a
  // slightly weaker "Backend Engineer" hit on the same title.
  specific.sort((a, b) => b.strength * b.affinity - a.strength * a.affinity);
  return specific;
}

export function primaryRoleFamily(matches: TitleMatch[]): RoleFamily {
  return matches[0]?.family ?? 'other';
}

/** True when the title is clearly outside the technology roles JobOS targets. */
export function isDisqualifiedTitle(title: string): boolean {
  const padded = ` ${normalizeTitle(title)} `;
  return DISQUALIFYING_TITLE_TERMS.some((term) => padded.includes(term));
}

/**
 * Remove seniority words and trailing team/product qualifiers so title coverage
 * reflects the role itself. "Senior Backend Engineer, Payments" and "Backend
 * Engineer" describe the same job family with equal clarity.
 */
function stripTitleModifiers(normalized: string): string {
  return normalized
    .replace(
      /\b(?:senior|sr|snr|junior|jr|staff|principal|lead|associate|entry level|mid level|intermediate|distinguished|fellow)\b/g,
      ' ',
    )
    .split(/\s*[,-]\s*/)[0]!
    .replace(/\s+/g, ' ')
    .trim();
}
