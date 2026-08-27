import { SKILL_DEFINITIONS, type SkillDefinition } from '../taxonomy/skills.js';

/**
 * Alias → canonical lookup, plus a compiled matcher per alias.
 *
 * Word boundaries alone are not enough: "C#", "C++", ".NET" and "Node.js"
 * contain regex-significant characters that `\b` handles badly (there is no
 * word boundary after "#"), so each alias gets a boundary expression chosen for
 * its actual shape.
 */
interface CompiledAlias {
  alias: string;
  definition: SkillDefinition;
  re: RegExp;
}

function escapeRe(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileAlias(alias: string, definition: SkillDefinition): CompiledAlias {
  const escaped = escapeRe(alias);
  const startsWord = /^[a-z0-9]/i.test(alias);
  const endsWord = /[a-z0-9]$/i.test(alias);
  const prefix = startsWord ? '(?<![a-z0-9+#.])' : '(?<![a-z0-9])';
  const suffix = endsWord ? '(?![a-z0-9+#]|\\.[a-z])' : '(?![a-z0-9])';
  return { alias, definition, re: new RegExp(`${prefix}${escaped}${suffix}`, 'i') };
}

const COMPILED: CompiledAlias[] = [];
for (const definition of SKILL_DEFINITIONS) {
  for (const alias of definition.aliases) {
    COMPILED.push(compileAlias(alias, definition));
  }
  // The canonical name is itself a valid surface form.
  if (!definition.aliases.includes(definition.canonical.toLowerCase())) {
    COMPILED.push(compileAlias(definition.canonical.toLowerCase(), definition));
  }
}
// Longest aliases first so "react native" wins over "react".
COMPILED.sort((a, b) => b.alias.length - a.alias.length);

export interface ExtractedSkill {
  canonical: string;
  matchedAlias: string;
  /** How many times the term appears; frequent terms are more central to the role. */
  occurrences: number;
}

/** Find every dictionary skill mentioned in a block of text. */
export function extractSkills(text: string): ExtractedSkill[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const found = new Map<string, ExtractedSkill>();

  for (const { alias, definition, re } of COMPILED) {
    const global = new RegExp(re.source, 'gi');
    const matches = lower.match(global);
    if (!matches || matches.length === 0) continue;
    const existing = found.get(definition.canonical);
    if (existing) {
      existing.occurrences += matches.length;
      if (alias.length > existing.matchedAlias.length) existing.matchedAlias = alias;
    } else {
      found.set(definition.canonical, {
        canonical: definition.canonical,
        matchedAlias: alias,
        occurrences: matches.length,
      });
    }
  }

  return [...found.values()].sort((a, b) => b.occurrences - a.occurrences);
}

export function extractSkillNames(text: string): string[] {
  return extractSkills(text).map((s) => s.canonical);
}

/**
 * Does the candidate's skill set satisfy `required`, directly or by a related
 * skill? Returns the satisfying skill so the explanation can name it.
 */
export function findSatisfyingSkill(
  required: string,
  candidateSkills: Set<string>,
): { skill: string; exact: boolean } | null {
  if (candidateSkills.has(required)) return { skill: required, exact: true };
  const definition = SKILL_DEFINITIONS.find((d) => d.canonical === required);
  if (!definition?.related) return null;
  for (const related of definition.related) {
    if (candidateSkills.has(related)) return { skill: related, exact: false };
  }
  // Also accept the inverse direction: holding NestJS satisfies "Node.js"
  // because NestJS lists Node.js as related.
  for (const candidate of candidateSkills) {
    const candidateDef = SKILL_DEFINITIONS.find((d) => d.canonical === candidate);
    if (candidateDef?.related?.includes(required)) return { skill: candidate, exact: false };
  }
  return null;
}
