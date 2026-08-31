import type {
  CandidateDossier,
  CandidateEducation,
  CandidateExperience,
  CandidateProfile,
  CandidateProject,
  CandidateSkill,
  SkillCategory,
} from '@jobos/shared';
import { findSkill } from '@jobos/matching';

/**
 * Build a structured candidate profile from resume text.
 *
 * The governing rule is that JobOS never asserts anything the resume does not
 * say. Concretely, that means:
 *
 *  - `hasCompletedBachelors` stays false unless a completed credential is
 *    stated. "Coursework", "in progress", or a date range alone is not a degree.
 *  - Skills listed after an "exposure to" marker are recorded as `exposure`,
 *    not as demonstrated experience.
 *  - Years of experience come from an explicit claim, never from arithmetic on
 *    employment dates.
 *
 * Everything produced here is shown to the user for review before it is used,
 * so uncertainty is surfaced rather than resolved by guessing.
 */

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
const LINKEDIN_RE = /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9-_%]+/i;
const GITHUB_RE = /(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-_.]+/i;
const PORTFOLIO_RE =
  /(?:https?:\/\/)?(?:www\.)?[A-Za-z0-9-]+\.(?:dev|io|com|me|app)(?:\/[A-Za-z0-9\-_/]*)?/i;

const YEARS_RE = /\b(\d{1,2})\+?\s*(?:years?|yrs?)\b/i;

/** Section headings, matched case-insensitively against a whole line. */
const SECTION_PATTERNS: { key: ResumeSection; re: RegExp }[] = [
  { key: 'summary', re: /^(?:professional\s+)?(?:summary|profile|objective|about)\b/i },
  { key: 'skills', re: /^(?:technical\s+)?(?:skills|technologies|competencies|tech\s+stack)\b/i },
  {
    key: 'experience',
    re: /^(?:professional\s+|work\s+|relevant\s+)?experience\b|^employment\b|^work\s+history\b/i,
  },
  { key: 'projects', re: /^(?:selected\s+|personal\s+|key\s+)?(?:engineering\s+)?projects\b/i },
  { key: 'education', re: /^education\b|^academic\b/i },
  { key: 'additional', re: /^additional\b|^other\b|^certifications?\b|^awards?\b/i },
];

type ResumeSection =
  'header' | 'summary' | 'skills' | 'experience' | 'projects' | 'education' | 'additional';

export interface ParsedResume {
  dossier: CandidateDossier;
  /** Things the parser could not determine, surfaced for user review. */
  warnings: string[];
  rawText: string;
}

export function parseResume(text: string, options: { fallbackName?: string } = {}): ParsedResume {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const sections = splitSections(lines);
  const warnings: string[] = [];

  const profile = buildProfile(lines, sections, warnings, options.fallbackName);
  const skills = buildSkills(sections.skills, warnings);
  const experiences = buildExperiences(sections.experience, warnings, profile.fullName);
  const projects = buildProjects(sections.projects);
  const education = buildEducation(sections.education, warnings);

  // The degree flags are derived only from verified education entries.
  profile.hasCompletedBachelors = education.some(
    (e) => e.completed && /\b(bachelor|b\.?s\.?|b\.?a\.?)\b/i.test(e.credential),
  );
  profile.hasCompletedMasters = education.some(
    (e) => e.completed && /\b(master|m\.?s\.?|mba|ph\.?d)\b/i.test(e.credential),
  );

  if (education.length > 0 && !profile.hasCompletedBachelors) {
    warnings.push(
      'No completed degree was found. JobOS will not claim one; confirm this on the review screen if it is wrong.',
    );
  }
  if (skills.length === 0) {
    warnings.push(
      'No skills section was recognised — add your skills manually on the review screen.',
    );
  }
  if (experiences.length === 0) {
    warnings.push('No work experience was recognised — add it manually on the review screen.');
  }

  return {
    dossier: { profile, skills, experiences, projects, education },
    warnings,
    rawText: text,
  };
}

// ---------------------------------------------------------------------------
// Sectioning
// ---------------------------------------------------------------------------

type Sections = Record<ResumeSection, string[]>;

function splitSections(lines: string[]): Sections {
  const sections: Sections = {
    header: [],
    summary: [],
    skills: [],
    experience: [],
    projects: [],
    education: [],
    additional: [],
  };

  let current: ResumeSection = 'header';
  for (const line of lines) {
    const heading = detectHeading(line);
    if (heading) {
      current = heading;
      continue;
    }
    sections[current].push(line);
  }

  return sections;
}

function detectHeading(line: string): ResumeSection | null {
  // Headings are short and typically set in caps; a long sentence starting
  // with "Experience" is prose, not a section break.
  if (line.length > 60) return null;
  const cleaned = line.replace(/[^A-Za-z\s&/]/g, '').trim();
  if (cleaned.length < 3) return null;

  for (const { key, re } of SECTION_PATTERNS) {
    if (re.test(cleaned)) return key;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

function buildProfile(
  lines: string[],
  sections: Sections,
  warnings: string[],
  fallbackName?: string,
): CandidateProfile {
  const head = lines.slice(0, 12).join(' \n ');
  const all = lines.join('\n');

  const email = EMAIL_RE.exec(all)?.[0] ?? null;
  const phone = PHONE_RE.exec(head)?.[0] ?? null;
  const linkedin = LINKEDIN_RE.exec(all)?.[0] ?? null;
  const github = GITHUB_RE.exec(all)?.[0] ?? null;

  const name = detectName(lines) ?? fallbackName ?? 'Unknown';
  if (name === 'Unknown') {
    warnings.push('Could not determine your name from the resume — set it on the review screen.');
  }

  const headline = detectHeadline(lines, name);
  const summary = sections.summary.join(' ').trim() || null;

  // Years of experience must be an explicit claim. Inferring it from job dates
  // would put a number in front of employers that the resume never made.
  const yearsSource = `${summary ?? ''}\n${headline ?? ''}`;
  const yearsMatch = YEARS_RE.exec(yearsSource);
  const yearsExperience = yearsMatch ? Number.parseInt(yearsMatch[1]!, 10) : null;
  if (yearsExperience === null) {
    warnings.push(
      'No explicit years-of-experience claim found — set it on the review screen to improve scoring.',
    );
  }

  const location = detectLocation(lines);

  return {
    fullName: name,
    headline,
    email,
    phone,
    location,
    linkedinUrl: linkedin ? ensureProtocol(linkedin) : null,
    githubUrl: github ? ensureProtocol(github) : null,
    portfolioUrl: detectPortfolio(all, linkedin, github),
    summary,
    yearsExperience,
    // Set from verified education below; never guessed here.
    hasCompletedBachelors: false,
    hasCompletedMasters: false,
    hasSecurityClearance:
      /\b(?:active|current)\s+(?:secret|top\s+secret|ts\/sci)\s+clearance\b/i.test(all),
    isUsWorkAuthorized: null,
    requiresSponsorship: null,
    openToRelocation: /\brelocat/i.test(head),
  };
}

/** Words that mark a line as a heading or a job title, never a person's name. */
const NON_NAME_WORDS =
  /\b(?:summary|profile|objective|skills?|experience|employment|education|projects?|technical|professional|selected|engineering|additional|certifications?|awards?|references?|contact|resume|curriculum|vitae|engineer|developer|manager|architect|analyst|consultant|specialist|director|intern|remote|nationwide|relocation)\b/i;

/**
 * Find the candidate's name.
 *
 * Two-column resumes interleave when flattened to text, so the first line is
 * frequently a section heading from the other column rather than the name. The
 * name is therefore chosen by proximity to the contact details, which are
 * unambiguous, with a positional scan only as a fallback.
 */
function detectName(lines: string[]): string | null {
  const window = lines.slice(0, 20);

  const isNameLike = (line: string): string | null => {
    const cleaned = line.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 4 || cleaned.length > 45) return null;
    if (EMAIL_RE.test(cleaned) || PHONE_RE.test(cleaned) || /https?:|\.com|@|\||\d/.test(cleaned))
      return null;
    if (NON_NAME_WORDS.test(cleaned)) return null;

    const words = cleaned.split(' ').filter(Boolean);
    if (words.length < 2 || words.length > 4) return null;
    // Accept both "Connor Morgan" and the all-caps styling many resumes use.
    const looksLikeName = words.every(
      (w) => /^[A-Z][a-zA-Z''.-]*$/.test(w) || /^[A-Z''.-]+$/.test(w),
    );
    if (!looksLikeName) return null;

    return words
      .map((w) => (w === w.toUpperCase() ? w.charAt(0) + w.slice(1).toLowerCase() : w))
      .join(' ');
  };

  const contactIndex = window.findIndex((l) => EMAIL_RE.test(l) || PHONE_RE.test(l));
  if (contactIndex !== -1) {
    // Nearest name-like line to the contact block, searching outward.
    for (let distance = 1; distance <= 6; distance++) {
      for (const index of [contactIndex - distance, contactIndex + distance]) {
        if (index < 0 || index >= window.length) continue;
        const name = isNameLike(window[index]!);
        if (name) return name;
      }
    }
  }

  for (const line of window.slice(0, 8)) {
    const name = isNameLike(line);
    if (name) return name;
  }
  return null;
}

function detectHeadline(lines: string[], name: string): string | null {
  const nameIndex = lines.findIndex((l) => l.toLowerCase().includes(name.toLowerCase()));
  const start = nameIndex === -1 ? 0 : nameIndex + 1;

  for (const line of lines.slice(start, start + 4)) {
    if (line.length < 8 || line.length > 130) continue;
    if (EMAIL_RE.test(line) || PHONE_RE.test(line)) continue;
    if (
      /\b(engineer|developer|manager|architect|analyst|consultant|specialist|lead)\b/i.test(line)
    ) {
      return line.replace(/\s+/g, ' ').trim();
    }
  }
  return null;
}

const US_STATE_NAMES =
  /^(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming)$/i;

/**
 * Find the candidate's location in the contact block.
 *
 * Only shapes that are actually places are accepted — "City, ST", a US state
 * name, or a remote marker. A pipe-separated headline such as
 * "Senior Backend Engineer | Distributed Systems" looks structurally identical
 * to a contact line, so shape alone is not enough to tell them apart.
 */
function detectLocation(lines: string[]): string | null {
  for (const line of lines.slice(0, 12)) {
    if (!/\|/.test(line)) continue;
    for (const segment of line.split('|').map((s) => s.trim())) {
      if (!segment || segment.length > 40) continue;
      if (EMAIL_RE.test(segment) || PHONE_RE.test(segment) || /https?:|\.com/.test(segment))
        continue;
      if (NON_NAME_WORDS.test(segment) && !/^remote\b/i.test(segment)) continue;

      if (/^[A-Z][a-zA-Z .'-]+,\s*[A-Z]{2}$/.test(segment)) return segment;
      if (US_STATE_NAMES.test(segment)) return segment;
    }
  }
  return null;
}

function detectPortfolio(
  text: string,
  linkedin: string | null,
  github: string | null,
): string | null {
  const matches = text.match(new RegExp(PORTFOLIO_RE.source, 'gi')) ?? [];
  for (const candidate of matches) {
    const lower = candidate.toLowerCase();
    if (linkedin && lower.includes('linkedin.com')) continue;
    if (github && lower.includes('github.com')) continue;
    if (/linkedin\.com|github\.com|gmail\.com|outlook\.com|yahoo\.com/.test(lower)) continue;
    return ensureProtocol(candidate);
  }
  return null;
}

function ensureProtocol(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

/** Markers after which listed technologies are exposure, not experience. */
const EXPOSURE_MARKER =
  /\b(?:exposure to|familiar(?:ity)? with|learning|basic knowledge of|some experience with)\b/i;

const CATEGORY_HINTS: { re: RegExp; category: SkillCategory }[] = [
  { re: /^languages?\b/i, category: 'language' },
  { re: /^(?:backend|back[- ]end|server|data(?:bases?)?)\b/i, category: 'backend' },
  { re: /^(?:frontend|front[- ]end|ui|mobile)\b/i, category: 'frontend' },
  { re: /^(?:cloud|devops|infrastructure|platform|tools?)\b/i, category: 'infrastructure' },
  { re: /^(?:ai|ml|machine learning|quant)\b/i, category: 'ai' },
  { re: /^(?:engineering|practices?|methodolog)/i, category: 'practice' },
];

/** A "Backend & Data:" style category label at the start of a line. */
const CATEGORY_LABEL_RE = /^[A-Za-z][A-Za-z &/+-]{1,40}:/;

function buildSkills(lines: string[], warnings: string[]): CandidateSkill[] {
  const skills = new Map<string, CandidateSkill>();
  let unrecognised = 0;

  // An "exposure to" list frequently wraps onto the next line, and a flattened
  // two-column PDF can even push an unrelated line between the marker and its
  // list. Exposure therefore persists across lines until the next category
  // label, rather than resetting at every newline.
  let stickyExposure = false;
  let stickyCategory: SkillCategory = 'tool';

  for (const line of lines) {
    const isLabelled = CATEGORY_LABEL_RE.test(line);
    const separatorIndex = isLabelled ? line.indexOf(':') : -1;
    const label = separatorIndex > 0 ? line.slice(0, separatorIndex) : '';
    const body = separatorIndex > 0 ? line.slice(separatorIndex + 1) : line;

    if (isLabelled) {
      stickyExposure = false;
      stickyCategory =
        CATEGORY_HINTS.find((hint) => hint.re.test(label.trim()))?.category ?? 'tool';
    }
    const defaultCategory = stickyCategory;

    const markerIndex = body.search(EXPOSURE_MARKER);
    const confirmedPart = stickyExposure
      ? ''
      : markerIndex === -1
        ? body
        : body.slice(0, markerIndex);
    const exposurePart = stickyExposure ? body : markerIndex === -1 ? '' : body.slice(markerIndex);
    if (markerIndex !== -1) stickyExposure = true;

    for (const [part, confidence] of [
      [confirmedPart, 'demonstrated'] as const,
      [exposurePart, 'exposure'] as const,
    ]) {
      for (const token of splitSkillTokens(part)) {
        const known = findSkill(token);
        if (!known) {
          if (token.length > 1) unrecognised++;
          continue;
        }
        const existing = skills.get(known.canonical);
        // A skill named twice keeps the stronger claim.
        if (existing && existing.confidence === 'demonstrated') continue;
        skills.set(known.canonical, {
          name: known.canonical,
          category: known.category ?? defaultCategory,
          confidence,
          yearsExperience: null,
          source: 'resume',
        });
      }
    }
  }

  if (unrecognised > 12) {
    warnings.push(
      `${unrecognised} listed technologies are not in the matching dictionary and will not affect scores.`,
    );
  }

  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function splitSkillTokens(text: string): string[] {
  return text
    .replace(EXPOSURE_MARKER, '')
    .split(/[,;•|]|\s{2,}/)
    .map((t) => t.replace(/^[\s\-–—]+|[\s.]+$/g, '').trim())
    .filter((t) => t.length > 0 && t.length < 40);
}

// ---------------------------------------------------------------------------
// Experience
// ---------------------------------------------------------------------------

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const DATE_RANGE_RE = new RegExp(
  String.raw`(${MONTH}\.?\s*\d{4}|\d{4})\s*(?:-|–|—|to)\s*(${MONTH}\.?\s*\d{4}|\d{4}|present|current|now)`,
  'i',
);

function buildExperiences(
  lines: string[],
  warnings: string[],
  candidateName?: string | null,
): CandidateExperience[] {
  const experiences: CandidateExperience[] = [];
  let current: CandidateExperience | null = null;

  for (const line of lines) {
    const bullet = /^[•·▪◦*\-–]\s*/.test(line);

    if (bullet) {
      const highlight = line.replace(/^[•·▪◦*\-–]\s*/, '').trim();
      if (current && highlight.length > 0) current.highlights.push(highlight);
      continue;
    }

    const dateMatch = DATE_RANGE_RE.exec(line);
    const withoutDates = line.replace(DATE_RANGE_RE, '').replace(/\s+/g, ' ').trim();

    // An employer/title line typically pairs the two with a separator.
    const parts = withoutDates
      .split(/\s*\|\s*|\s+[–—]\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    // A wrapped bullet, before anything else is considered: no separator, no
    // dates, and a highlight already open to continue. Dropping these silently
    // truncated every highlight at the column edge.
    if (!dateMatch && parts.length === 1 && current && current.highlights.length > 0) {
      const last = current.highlights.length - 1;
      current.highlights[last] = `${current.highlights[last]} ${line}`.replace(/\s+/g, ' ');
      continue;
    }

    if (parts.length >= 2 || (dateMatch && parts.length >= 1)) {
      const [first, second] = parts;
      const employer = first ?? 'Unknown employer';
      const title = second ?? 'Unknown title';

      // A page header or footer repeats the candidate's own name beside their
      // headline, which matches the "employer | title" shape exactly. Nobody
      // employs themselves under their own name, so this is never a real role.
      if (candidateName && isSamePerson(employer, candidateName)) continue;

      current = {
        employer: tidyCase(employer),
        title: tidyCase(title),
        startDate: dateMatch ? normalizeMonthYear(dateMatch[1]!) : null,
        endDate: dateMatch && !isPresent(dateMatch[2]!) ? normalizeMonthYear(dateMatch[2]!) : null,
        isCurrent: dateMatch ? isPresent(dateMatch[2]!) : false,
        location: null,
        highlights: [],
        source: 'resume',
        sortOrder: experiences.length,
      };
      experiences.push(current);
    }
  }

  const incomplete = experiences.filter((e) => e.startDate === null).length;
  if (incomplete > 0) {
    warnings.push(`${incomplete} role(s) are missing dates — add them on the review screen.`);
  }

  return experiences;
}

/** Loose name comparison, ignoring case, punctuation, and spacing. */
function isSamePerson(a: string, b: string): boolean {
  const normalize = (v: string): string => v.toLowerCase().replace(/[^a-z]/g, '');
  const left = normalize(a);
  const right = normalize(b);
  return left.length > 0 && left === right;
}

function isPresent(value: string): boolean {
  return /present|current|now/i.test(value);
}

function normalizeMonthYear(value: string): string {
  const months: Record<string, string> = {
    jan: '01',
    feb: '02',
    mar: '03',
    apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    aug: '08',
    sep: '09',
    oct: '10',
    nov: '11',
    dec: '12',
  };
  const match = new RegExp(`(${MONTH})\\.?\\s*(\\d{4})`, 'i').exec(value);
  if (match) {
    const month = months[match[1]!.slice(0, 3).toLowerCase()] ?? '01';
    return `${match[2]}-${month}`;
  }
  const year = /\d{4}/.exec(value);
  return year ? year[0] : value.trim();
}

/**
 * Words spelled out letter by letter, which title-casing would render wrong.
 * "MOSO LLC" must not become "Moso Llc" — that is the user's employer's name
 * printed incorrectly on every job they apply to.
 *
 * Abbreviations that are *read* as words are deliberately absent: "Corp",
 * "Inc", and "Ltd" are correct title-cased, and forcing them uppercase would be
 * the same mistake in the other direction.
 */
const KEEP_UPPERCASE =
  /^(?:LLC|L\.L\.C\.|LLP|PLC|PLLC|LP|USA|US|UK|EU|IT|HR|QA|AI|ML|UX|UI|API|SDK|CI|CD|IBM|AWS|GCP|SQL|PHP|CSS|HTML|XML|JSON|SAP|CRM|ERP|SEO|B2B|B2C|NASA|MIT|UCLA|NYU|USC)$/;

function tidyCase(value: string): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (cleaned !== cleaned.toUpperCase()) return cleaned;

  // Convert SHOUTED headings to title case for display, leaving alone the words
  // that are legitimately capitals and anything carrying a digit or symbol.
  return cleaned
    .split(' ')
    .map((word) => {
      const bare = word.replace(/[^A-Za-z&.]/g, '');
      if (KEEP_UPPERCASE.test(bare) || /\d/.test(word)) return word;
      if (word.length <= 2) return word;
      return word.charAt(0) + word.slice(1).toLowerCase();
    })
    .join(' ');
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

function buildProjects(lines: string[]): CandidateProject[] {
  const projects: CandidateProject[] = [];
  let current: CandidateProject | null = null;
  // True when the previous line ended mid-URL, so this line carries its tail.
  let wrappedUrl = false;

  for (const line of lines) {
    if (/^[•·▪◦*\-–]\s*/.test(line)) {
      wrappedUrl = false;
      const highlight = line.replace(/^[•·▪◦*\-–]\s*/, '').trim();
      if (current && highlight) {
        current.highlights.push(highlight);
        if (!current.description) current.description = highlight;
      }
      continue;
    }

    const parts = line
      .split(/\s*\|\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length < 1 || parts[0]!.length > 80) continue;
    if (/https?:\/\//.test(parts[0]!)) continue;

    if (parts.length === 1 && current) {
      // A wrapped bullet: the sentence continues on the next line. Appending it
      // matters beyond tidiness — a highlight cut off at the column edge loses
      // exactly the technology list that carries its skill signal.
      if (current.highlights.length > 0) {
        const last = current.highlights.length - 1;
        current.highlights[last] = `${current.highlights[last]} ${line}`.replace(/\s+/g, ' ');
        if (current.description) current.description = current.highlights[last]!;
        continue;
      }

      // Otherwise the technologies list has wrapped, possibly carrying the tail
      // of the repo URL that was set beside it.
      let text = line;
      if (wrappedUrl) {
        const tail = /(\S+)\s*$/.exec(line)?.[1] ?? '';
        current.url = (current.url ?? '') + tail;
        text = line.slice(0, line.length - tail.length);
      }
      const extra = stripTrailingUrl(text);
      if (extra.trailing) current.url = (current.url ?? '') + extra.trailing;
      for (const tech of splitSkillTokens(extra.text)) {
        const canonical = findSkill(tech)?.canonical ?? tech;
        if (canonical && !current.technologies.includes(canonical)) {
          current.technologies.push(canonical);
        }
      }
      continue;
    }

    const { text: tail, trailing } = stripTrailingUrl(parts.slice(1).join(', '));
    const technologies = parts.length > 1 ? splitSkillTokens(tail) : [];
    const inline = new RegExp(GITHUB_RE.source, 'i').exec(line)?.[0] ?? null;
    const url = trailing ?? inline;

    current = {
      name: tidyCase(parts[0]!),
      description: '',
      technologies: technologies
        .map((t) => findSkill(t)?.canonical ?? t)
        .filter((t, i, arr) => arr.indexOf(t) === i),
      url: url ? ensureProtocol(url) : null,
      highlights: [],
      source: 'resume',
      sortOrder: projects.length,
    };
    // A URL ending in "/" or mid-slug on "-" was cut off by the column edge and
    // continues on the next line.
    wrappedUrl = /[/-]$/.test(trailing ?? '');
    projects.push(current);
  }

  return projects.filter((p) => p.highlights.length > 0 || p.technologies.length > 0);
}

/**
 * Split a trailing repo URL off the end of a technologies list.
 *
 * The URL is laid out in its own right-hand column but extracts as part of the
 * same line, so without this it lands in the technology list — turning a repo
 * link into a fake skill.
 */
function stripTrailingUrl(text: string): { text: string; trailing: string | null } {
  const match = /\s*((?:https?:\/\/)?(?:www\.)?(?:github|gitlab|bitbucket)\.com\/\S*)\s*$/i.exec(
    text,
  );
  if (!match) return { text, trailing: null };
  return { text: text.slice(0, match.index).trim(), trailing: match[1]! };
}

// ---------------------------------------------------------------------------
// Education
// ---------------------------------------------------------------------------

/**
 * Language that means a credential was NOT awarded. This list is the single
 * most consequential piece of the parser: mistaking coursework for a degree
 * would make JobOS claim a qualification the candidate does not hold.
 */
const INCOMPLETE_MARKERS =
  /\b(?:coursework|in\s+progress|expected|anticipated|pursuing|attending|completed\s+coursework|partial|did\s+not\s+(?:complete|graduate)|withdrew|no\s+degree|through\s+the\s+start\s+of)\b/i;

const COMPLETED_MARKERS =
  /\b(?:graduated|awarded|conferred|earned|degree\s+received|magna\s+cum\s+laude|summa\s+cum\s+laude|cum\s+laude|b\.?s\.?\s+in|b\.?a\.?\s+in|bachelor\s+of|master\s+of)\b/i;

const CREDENTIAL_RE =
  /\b(?:bachelor(?:'?s)?(?:\s+of\s+[a-z]+)?|b\.?s\.?|b\.?a\.?|master(?:'?s)?(?:\s+of\s+[a-z]+)?|m\.?s\.?|m\.?b\.?a\.?|ph\.?d\.?|associate(?:'?s)?|a\.?a\.?s?\.?|certificate|diploma)\b/i;

function buildEducation(lines: string[], warnings: string[]): CandidateEducation[] {
  const entries: CandidateEducation[] = [];
  let current: CandidateEducation | null = null;

  for (const line of lines) {
    const dateMatch = DATE_RANGE_RE.exec(line);
    const parts = line
      .split(/\s*\|\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    const looksLikeInstitution =
      /\b(?:university|college|institute|school|academy)\b/i.test(line) && parts[0]!.length < 90;

    if (looksLikeInstitution) {
      const institution = tidyCase(parts[0]!.replace(DATE_RANGE_RE, '').trim());
      const credentialText = parts.slice(1).join(' | ').replace(DATE_RANGE_RE, '').trim();

      current = {
        institution,
        credential: credentialText || 'Unspecified',
        field: extractField(credentialText),
        startDate: dateMatch ? normalizeMonthYear(dateMatch[1]!) : null,
        endDate: dateMatch && !isPresent(dateMatch[2]!) ? normalizeMonthYear(dateMatch[2]!) : null,
        // Default false. A credential is only claimed once positively verified.
        completed: false,
        notes: null,
        source: 'resume',
        sortOrder: entries.length,
      };
      entries.push(current);
      current.completed = judgeCompletion(line);
      continue;
    }

    if (current) {
      const note = line.replace(/^[•·▪◦*\-–]\s*/, '').trim();
      if (!note) continue;
      current.notes = current.notes ? `${current.notes} ${note}` : note;
      // A later line can retract completion but never assert it on its own.
      if (INCOMPLETE_MARKERS.test(note)) current.completed = false;
    }
  }

  const claimed = entries.filter((e) => e.completed);
  if (claimed.length > 0) {
    warnings.push(
      `Detected ${claimed.length} completed credential(s). Confirm on the review screen — JobOS will state this to employers.`,
    );
  }

  return entries;
}

function judgeCompletion(text: string): boolean {
  if (INCOMPLETE_MARKERS.test(text)) return false;
  if (!CREDENTIAL_RE.test(text)) return false;
  return COMPLETED_MARKERS.test(text);
}

function extractField(text: string): string | null {
  const match = /\b(?:in|of)\s+([A-Z][A-Za-z\s&]{2,40})/.exec(text);
  if (match) return match[1]!.trim();
  const subject =
    /\b(computer science|software engineering|information (?:systems|technology)|mathematics|electrical engineering|data science|business administration)\b/i.exec(
      text,
    );
  return subject ? subject[0] : null;
}
