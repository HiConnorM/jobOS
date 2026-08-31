import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { extractPdfText } from './pdf-text.js';
import { parseResume } from './profile.js';
import { importResumeFile } from './import.js';

/**
 * An optional real resume, supplied by whoever is running the suite:
 *
 *   JOBOS_TEST_RESUME=/path/to/resume.pdf pnpm test
 *
 * Nothing personal is committed — no path, no contact details. These tests skip
 * when the variable is unset or the file cannot be read, and the redacted
 * fixture below provides the permanent coverage either way.
 *
 * Readability is tested rather than existence: a file can be present but
 * unreadable under macOS's privacy protections, and a test that fails for lack
 * of permission tells you nothing about the code.
 */
const REAL_RESUME = process.env.JOBOS_TEST_RESUME ?? '';
const hasRealResume = ((): boolean => {
  if (!REAL_RESUME || !existsSync(REAL_RESUME)) return false;
  try {
    readFileSync(REAL_RESUME, { flag: 'r' });
    return true;
  } catch {
    return false;
  }
})();

/**
 * A redacted capture of the real PDF's extracted text, committed so the awkward
 * cases it exposes stay covered even where the PDF itself is unavailable:
 * two-column flattening that puts a section heading before the name, and an
 * "exposure to" list that wraps across an interleaved line.
 */
const TWO_COLUMN = readFileSync(
  new URL('../../../tests/fixtures/resume-two-column.txt', import.meta.url),
  'utf8',
);

const SYNTHETIC = [
  'Jordan Rivera',
  'Senior Backend Engineer | Distributed Systems',
  'Austin, TX | (512) 555-0142 | jordan.rivera@example.com',
  'linkedin.com/in/jordan-rivera | github.com/jrivera',
  '',
  'PROFESSIONAL SUMMARY',
  'Backend engineer with 7+ years building distributed systems and APIs.',
  '',
  'TECHNICAL SKILLS',
  'Languages: TypeScript, Python, SQL, Go',
  'Backend & Data: Node.js, Fastify, PostgreSQL, Redis',
  'Cloud & DevOps: Docker, CI/CD, Linux; exposure to Kubernetes, Terraform',
  '',
  'PROFESSIONAL EXPERIENCE',
  'ACME CORP | Senior Backend Engineer Mar 2021 - Present',
  '• Built an event pipeline processing 2M messages per day',
  '• Reduced p99 latency by 40%',
  'BETA LLC | Backend Engineer Jun 2018 - Feb 2021',
  '• Designed the billing service',
  '',
  'SELECTED ENGINEERING PROJECTS',
  'LEDGERKIT | TypeScript, Fastify, PostgreSQL',
  '• Double-entry accounting engine with deterministic reconciliation',
  '',
  'EDUCATION',
  'UNIVERSITY OF TEXAS | B.S. in Computer Science 2014 - 2018',
  'Graduated with honors.',
].join('\n');

describe('parseResume — synthetic resume', () => {
  const parsed = parseResume(SYNTHETIC);

  it('extracts contact details', () => {
    expect(parsed.dossier.profile.fullName).toBe('Jordan Rivera');
    expect(parsed.dossier.profile.email).toBe('jordan.rivera@example.com');
    expect(parsed.dossier.profile.phone).toContain('512');
    expect(parsed.dossier.profile.linkedinUrl).toContain('linkedin.com/in/jordan-rivera');
    expect(parsed.dossier.profile.githubUrl).toContain('github.com/jrivera');
    expect(parsed.dossier.profile.location).toBe('Austin, TX');
  });

  it('reads an explicitly stated years-of-experience claim', () => {
    expect(parsed.dossier.profile.yearsExperience).toBe(7);
  });

  it('extracts skills and resolves them to canonical names', () => {
    const names = parsed.dossier.skills.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining(['TypeScript', 'Python', 'Node.js', 'PostgreSQL', 'Redis', 'Docker']),
    );
  });

  it('records post-marker technologies as exposure, not experience', () => {
    const kubernetes = parsed.dossier.skills.find((s) => s.name === 'Kubernetes');
    const typescript = parsed.dossier.skills.find((s) => s.name === 'TypeScript');
    expect(kubernetes?.confidence).toBe('exposure');
    expect(typescript?.confidence).toBe('demonstrated');
  });

  it('extracts roles with dates and bullets', () => {
    expect(parsed.dossier.experiences).toHaveLength(2);
    const first = parsed.dossier.experiences[0]!;
    expect(first.employer).toBe('Acme Corp');
    expect(first.isCurrent).toBe(true);
    expect(first.startDate).toBe('2021-03');
    expect(first.highlights).toHaveLength(2);
  });

  it('closes out a past role with an end date', () => {
    const second = parsed.dossier.experiences[1]!;
    expect(second.isCurrent).toBe(false);
    expect(second.endDate).toBe('2021-02');
  });

  it('extracts projects with their technologies', () => {
    const project = parsed.dossier.projects[0]!;
    expect(project.name).toBe('Ledgerkit');
    expect(project.technologies).toEqual(
      expect.arrayContaining(['TypeScript', 'Fastify', 'PostgreSQL']),
    );
  });

  it('recognises a genuinely completed degree', () => {
    expect(parsed.dossier.education[0]!.completed).toBe(true);
    expect(parsed.dossier.profile.hasCompletedBachelors).toBe(true);
  });

  it('does not claim a security clearance that is not stated', () => {
    expect(parsed.dossier.profile.hasSecurityClearance).toBe(false);
  });
});

/**
 * A resume laid out with wrapped lines, a right-aligned repo column, and a
 * running page footer — the shape a real two-page PDF extracts to. Every case
 * here comes from a genuine resume that parsed wrongly.
 */
const WRAPPED = [
  'Connor Example',
  'SOFTWARE ENGINEER | BACKEND | FULL-STACK',
  'Louisiana | Remote | (555) 555-0100 | someone@example.com',
  '',
  'PROFESSIONAL EXPERIENCE',
  'MOSO LLC | Founder & Lead Software Engineer Aug 2024 - Present',
  '• Architected and shipped 10+ production applications using TypeScript,',
  'React, Next.js, Node.js, PostgreSQL, and cloud infrastructure.',
  '• Automated operational workflows, saving 20+ staff',
  'hours per week across recurring processes.',
  '',
  'SELECTED ENGINEERING PROJECTS',
  'RISKFORGE | TypeScript, Fastify, PostgreSQL, Redis github.com/example/',
  'riskforge',
  '• Built a Monte Carlo risk-simulation platform with 2 runnable services.',
  'SOL CYCLE | Next.js, React, TypeScript, PWA github.com/example/sol-',
  'cycle-app',
  '• Built a privacy-first local-only tracker.',
  '',
  'EDUCATION',
  'UNIVERSITY OF NEW ORLEANS | Computer Science Coursework 2016 - 2018',
  // The page footer, which repeats the candidate's own name beside their
  // headline and so matches the "employer | title" shape exactly.
  'Connor Example | Software Engineer',
].join('\n');

describe('parseResume — wrapped lines and running footers', () => {
  const parsed = parseResume(WRAPPED);

  /**
   * A resume never lists the candidate as their own employer. Without this the
   * page footer became a fourth job with no dates and no highlights.
   */
  it('does not turn a page footer into a job', () => {
    expect(parsed.dossier.experiences).toHaveLength(1);
    expect(parsed.dossier.experiences.map((e) => e.employer)).not.toContain('Connor Example');
  });

  /** "MOSO LLC" must not be displayed as "Moso Llc". */
  it('keeps a letter-by-letter suffix upper-case', () => {
    expect(parsed.dossier.experiences[0]!.employer).toBe('Moso LLC');
  });

  /**
   * A highlight cut off at the column edge loses exactly the technology list
   * that carries its skill signal.
   */
  it('joins a highlight that wrapped onto the next line', () => {
    const highlights = parsed.dossier.experiences[0]!.highlights;
    expect(highlights).toHaveLength(2);
    expect(highlights[0]).toContain('TypeScript, React, Next.js');
    expect(highlights[0]).not.toMatch(/,$/);
    expect(highlights[1]).toContain('hours per week');
  });

  /**
   * The repo link sits in a narrow right-hand column and wraps, so the tail
   * lands alone on the following line. Read as a new project it becomes a
   * nonsense entry named after a URL fragment.
   */
  it('stitches a wrapped repo URL back together instead of inventing a project', () => {
    const names = parsed.dossier.projects.map((p) => p.name);
    expect(parsed.dossier.projects).toHaveLength(2);
    expect(names).toEqual(['Riskforge', 'Sol Cycle']);
    expect(names).not.toContain('Riskforge'.toLowerCase());
  });

  it('keeps the URL out of the technology list', () => {
    for (const project of parsed.dossier.projects) {
      for (const tech of project.technologies) {
        expect(tech).not.toMatch(/github|\.com/i);
      }
    }
    expect(parsed.dossier.projects[0]!.technologies).toContain('PostgreSQL');
  });

  it('rejoins a URL that wrapped mid-slug', () => {
    expect(parsed.dossier.projects[1]!.url).toContain('sol-cycle-app');
  });

  it('still refuses to claim a degree from coursework', () => {
    expect(parsed.dossier.profile.hasCompletedBachelors).toBe(false);
  });
});

describe('parseResume — degree honesty', () => {
  const withCoursework = (educationLines: string[]) =>
    parseResume(['Jane Doe', 'EDUCATION', ...educationLines].join('\n'));

  it('does not treat coursework as a completed degree', () => {
    const parsed = withCoursework([
      'UNIVERSITY OF NEW ORLEANS | Computer Science, B.S. Coursework 2023 - 2024',
      'Completed coursework through the start of senior year.',
    ]);
    expect(parsed.dossier.education[0]!.completed).toBe(false);
    expect(parsed.dossier.profile.hasCompletedBachelors).toBe(false);
  });

  it('does not treat an expected graduation as completed', () => {
    const parsed = withCoursework(['STATE UNIVERSITY | B.S. Computer Science, expected 2027']);
    expect(parsed.dossier.education[0]!.completed).toBe(false);
  });

  it('does not treat a bare date range as a completed degree', () => {
    const parsed = withCoursework(['SOME COLLEGE | Computer Science 2019 - 2023']);
    expect(parsed.dossier.education[0]!.completed).toBe(false);
  });

  it('lets a later line retract completion', () => {
    const parsed = withCoursework([
      'BIG UNIVERSITY | Bachelor of Science in Computer Science 2018 - 2022',
      'Did not complete the final semester.',
    ]);
    expect(parsed.dossier.education[0]!.completed).toBe(false);
  });

  it('warns when no completed degree is found', () => {
    const parsed = withCoursework(['COMMUNITY COLLEGE | Computer Science Coursework 2021 - 2023']);
    expect(parsed.warnings.join(' ')).toMatch(/no completed degree/i);
  });
});

describe('parseResume — resilience', () => {
  it('handles an empty document without throwing', () => {
    const parsed = parseResume('');
    expect(parsed.dossier.skills).toEqual([]);
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });

  it('falls back to a supplied name when none can be detected', () => {
    const parsed = parseResume('SKILLS\nTypeScript, Python', { fallbackName: 'Sam Taylor' });
    expect(parsed.dossier.profile.fullName).toBe('Sam Taylor');
  });

  it('leaves years of experience null rather than inferring it from dates', () => {
    const parsed = parseResume(
      ['Sam Taylor', 'EXPERIENCE', 'ACME | Engineer Jan 2015 - Present', '• Did work'].join('\n'),
    );
    // Ten years of employment is not a claim the resume made.
    expect(parsed.dossier.profile.yearsExperience).toBeNull();
    expect(parsed.warnings.join(' ')).toMatch(/years-of-experience/i);
  });
});

describe('extractPdfText', () => {
  it('rejects a file that is not a PDF', () => {
    expect(() => extractPdfText(Buffer.from('hello world'))).toThrow(/does not look like a PDF/i);
  });

  it('reports an image-only PDF instead of returning an empty profile', () => {
    // A minimal, valid PDF header with no text-showing operators.
    const stub = Buffer.from('%PDF-1.4\n1 0 obj\n<</Type/Catalog>>\nendobj\ntrailer\n%%EOF');
    expect(() => extractPdfText(stub)).toThrow(/no selectable text/i);
  });

  /**
   * Every page restarts y at the top of the sheet, so runs must be grouped per
   * page before being ordered vertically. Sorting them all together interleaves
   * page two into page one line by line, which destroys every section boundary
   * — a two-page resume then parses with no employers, no dates, and sections
   * spliced into each other.
   */
  it('keeps pages in order rather than interleaving them by height', () => {
    const pdf = buildTwoPagePdf(
      ['PAGE ONE TOP', 'PAGE ONE BOTTOM'],
      ['PAGE TWO TOP', 'PAGE TWO BOTTOM'],
    );

    const { lines } = extractPdfText(pdf);
    expect(lines).toEqual(['PAGE ONE TOP', 'PAGE ONE BOTTOM', 'PAGE TWO TOP', 'PAGE TWO BOTTOM']);
  });

  /**
   * A right-aligned date sits a fraction of a point off the baseline of the job
   * title beside it. Split apart, it reads as a role with no dates followed by
   * a stray date with no role.
   */
  it('joins a right-aligned date to the title on the same visual line', () => {
    const pdf = buildTwoPagePdf(
      [
        { text: 'ACME CORP | Senior Engineer', x: 72, y: 700 },
        { text: 'Mar 2021 - Present', x: 430, y: 700.4 },
      ],
      [],
    );

    const { lines } = extractPdfText(pdf);
    expect(lines[0]).toBe('ACME CORP | Senior Engineer Mar 2021 - Present');
  });
});

type Placed = string | { text: string; x: number; y: number };

/**
 * Build a minimal two-page PDF whose pages deliberately reuse the same y
 * coordinates, which is what makes the page-ordering bug observable.
 */
function buildTwoPagePdf(pageOne: Placed[], pageTwo: Placed[]): Buffer {
  const stream = (items: Placed[]): Buffer => {
    const body = items
      .map((item, index) => {
        const placed = typeof item === 'string' ? { text: item, x: 72, y: 700 - index * 40 } : item;
        return `BT /F1 12 Tf ${placed.x} ${placed.y} Td (${placed.text}) Tj ET`;
      })
      .join('\n');
    // Content streams are Flate-encoded; the reader inflates before parsing.
    return deflateSync(Buffer.from(body || 'BT /F1 12 Tf 0 0 Td () Tj ET', 'latin1'));
  };

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const object = (number: number, dict: string, data?: Buffer): void => {
    parts.push(Buffer.from(`${number} 0 obj\n${dict}\n`, 'latin1'));
    if (data) {
      parts.push(Buffer.from('stream\n', 'latin1'), data, Buffer.from('\nendstream\n', 'latin1'));
    }
    parts.push(Buffer.from('endobj\n', 'latin1'));
  };

  object(1, '<</Type/Catalog/Pages 2 0 R>>');
  object(2, '<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2>>');
  object(3, '<</Type/Page/Parent 2 0 R/Contents 4 0 R>>');
  object(4, '<</Filter/FlateDecode>>', stream(pageOne));
  object(5, '<</Type/Page/Parent 2 0 R/Contents 6 0 R>>');
  object(6, '<</Filter/FlateDecode>>', stream(pageTwo));
  parts.push(Buffer.from('trailer\n<</Root 1 0 R>>\n%%EOF', 'latin1'));

  return Buffer.concat(parts);
}

describe.skipIf(!hasRealResume)('the real resume PDF', () => {
  it('extracts text from the actual file', async () => {
    const buffer = await readFile(REAL_RESUME);
    const result = extractPdfText(buffer);
    expect(result.characterCount).toBeGreaterThan(2000);
    expect(result.text).toContain('Connor Morgan');
    expect(result.text).toContain('TypeScript');
  });

  it('decodes headings, which use a different subset font', async () => {
    const buffer = await readFile(REAL_RESUME);
    const { text } = extractPdfText(buffer);
    // A wrong font/CMap binding yields plausible gibberish rather than an error,
    // so assert on a heading that only decodes correctly with the right map.
    expect(text).toContain('PROFESSIONAL SUMMARY');
    expect(text).toContain('TECHNICAL SKILLS');
    expect(text).toContain('EDUCATION');
  });

  it('builds a profile with the verified facts', async () => {
    const imported = await importResumeFile(REAL_RESUME);
    const { profile, skills, education } = imported.dossier;

    // Assert that extraction worked, not what the contact details say — the
    // supplied resume is whatever the person running the suite pointed at.
    expect(profile.fullName).toMatch(/^[A-Z][a-z]+ [A-Z]/);
    expect(profile.email).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i);
    expect(profile.yearsExperience).toBeGreaterThan(0);

    const names = skills.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'TypeScript',
        'Node.js',
        'PostgreSQL',
        'Redis',
        'BullMQ',
        'Fastify',
        'React',
        'Docker',
      ]),
    );

    // The resume lists AWS only under "exposure to".
    expect(skills.find((s) => s.name === 'AWS')?.confidence).toBe('exposure');

    // The resume says "coursework", not a completed degree.
    expect(profile.hasCompletedBachelors).toBe(false);
    expect(education.every((e) => !e.completed)).toBe(true);
    expect(profile.hasSecurityClearance).toBe(false);
  });
});

describe('a real two-column resume extraction', () => {
  const parsed = parseResume(TWO_COLUMN);

  it('finds the name even though a section heading comes first', () => {
    // Flattening two columns puts "SELECTED ENGINEERING PROJECTS" on line 1.
    expect(TWO_COLUMN.split('\n')[0]).toMatch(/SELECTED ENGINEERING PROJECTS/);
    expect(parsed.dossier.profile.fullName).toBe('Connor Morgan');
  });

  it('picks the location out of the contact line, not the headline', () => {
    expect(parsed.dossier.profile.location).toBe('Louisiana');
  });

  it('reads the stated years of experience', () => {
    expect(parsed.dossier.profile.yearsExperience).toBe(5);
  });

  it('extracts the core stack', () => {
    const names = parsed.dossier.skills.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'TypeScript',
        'JavaScript',
        'Python',
        'SQL',
        'Node.js',
        'Fastify',
        'NestJS',
        'PostgreSQL',
        'Redis',
        'BullMQ',
        'React',
        'Next.js',
        'Docker',
        'CI/CD',
        'LLM APIs',
      ]),
    );
  });

  it('keeps an exposure list as exposure even when it wraps across lines', () => {
    // "…; exposure to" ends one line and "Spark, kdb+/q, R, AWS" lands two
    // lines later, with an unrelated column fragment in between.
    expect(parsed.dossier.skills.find((s) => s.name === 'AWS')?.confidence).toBe('exposure');
    expect(parsed.dossier.skills.find((s) => s.name === 'TypeScript')?.confidence).toBe(
      'demonstrated',
    );
  });

  it('does not claim a degree from coursework', () => {
    expect(parsed.dossier.profile.hasCompletedBachelors).toBe(false);
    expect(parsed.dossier.education.length).toBeGreaterThan(0);
    expect(parsed.dossier.education.every((e) => !e.completed)).toBe(true);
  });

  it('does not claim a security clearance', () => {
    expect(parsed.dossier.profile.hasSecurityClearance).toBe(false);
  });

  it('records relocation openness stated in the contact line', () => {
    expect(parsed.dossier.profile.openToRelocation).toBe(true);
  });
});
