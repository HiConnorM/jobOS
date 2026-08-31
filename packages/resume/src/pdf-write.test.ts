import { describe, expect, it } from 'vitest';
import { extractPdfText } from './pdf-text.js';
import { measureText, renderPdf, toLatin1, wrapText } from './pdf-write.js';
import {
  buildResumeBlocks,
  formatDateRange,
  formatMonth,
  renderResumePdf,
} from './resume-layout.js';

/**
 * PDF writing.
 *
 * Every test here round-trips through JobOS's own reader. Asserting on the
 * bytes would prove only that the writer is self-consistent; reading the text
 * back proves a conforming parser can actually recover it, which is what an
 * applicant tracking system will be doing.
 */

const PROFILE = {
  fullName: 'Jordan Rivera',
  email: 'jordan@example.com',
  phone: '(512) 555-0142',
  location: 'Austin, TX',
  linkedinUrl: 'https://linkedin.com/in/jordan-rivera',
  githubUrl: null,
  portfolioUrl: null,
};

const INPUT = {
  profile: PROFILE,
  headline: 'Backend Engineer',
  summary: ['Backend engineer with 6 years building distributed systems.'],
  skills: [
    { name: 'TypeScript', confidence: 'demonstrated' },
    { name: 'PostgreSQL', confidence: 'demonstrated' },
    { name: 'AWS', confidence: 'exposure' },
  ],
  experiences: [
    {
      employer: 'Acme Corp',
      title: 'Senior Backend Engineer',
      startDate: '2021-03',
      endDate: null,
      isCurrent: true,
      bullets: [{ text: 'Tuned PostgreSQL queries, cutting p99 latency by 40%.' }],
    },
  ],
  projects: [
    { name: 'LedgerKit', technologies: ['TypeScript'], highlights: ['Double-entry engine.'] },
  ],
  education: [
    { institution: 'University of Texas', credential: 'B.S. Computer Science', completed: false },
  ],
};

describe('measureText', () => {
  it('measures a capital wider than a lowercase i', () => {
    expect(measureText('W', 10)).toBeGreaterThan(measureText('i', 10));
  });

  it('scales with font size', () => {
    expect(measureText('hello', 20)).toBeCloseTo(measureText('hello', 10) * 2, 5);
  });
});

describe('wrapText', () => {
  it('breaks a paragraph to fit the column', () => {
    const lines = wrapText('the quick brown fox jumps over the lazy dog', 60, 10);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(measureText(line, 10)).toBeLessThanOrEqual(60);
  });

  /** A long URL must not run off the page. */
  it('splits a single word longer than the column', () => {
    const lines = wrapText('https://example.com/a/very/long/path/that/never/ends', 50, 10);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(measureText(line, 10)).toBeLessThanOrEqual(50);
  });

  it('returns nothing for empty input', () => {
    expect(wrapText('   ', 100, 10)).toEqual([]);
  });
});

describe('toLatin1', () => {
  it('transliterates typographic punctuation the base fonts cannot show', () => {
    expect(toLatin1('“quoted” — dash… it’s')).toBe('"quoted" - dash... it\'s');
  });

  it('drops characters outside the encoding rather than emitting mojibake', () => {
    expect(toLatin1('hello 日本語 world')).toBe('hello  world');
  });

  it('keeps accented Latin-1 names intact', () => {
    expect(toLatin1('José Müller')).toBe('José Müller');
  });
});

describe('renderPdf', () => {
  it('produces a PDF this project can read back', () => {
    const pdf = renderPdf([
      { kind: 'text', text: 'HELLO WORLD', style: { size: 18, bold: true } },
      { kind: 'rule' },
      { kind: 'text', text: 'Body text on the next line.', style: { size: 10 } },
    ]);

    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const { text } = extractPdfText(pdf);
    expect(text).toContain('HELLO WORLD');
    expect(text).toContain('Body text on the next line.');
  });

  it('escapes parentheses, which are structural inside a PDF string', () => {
    const pdf = renderPdf([
      { kind: 'text', text: 'Senior Engineer (Remote) \\ contract', style: { size: 10 } },
    ]);
    expect(extractPdfText(pdf).text).toContain('Senior Engineer (Remote)');
  });

  it('flows onto a second page rather than overprinting the first', () => {
    const many = Array.from({ length: 90 }, (_, i) => ({
      kind: 'text' as const,
      text: `Line number ${i} with enough text to occupy a full row of the column.`,
      style: { size: 10 },
    }));

    const pdf = renderPdf(many);
    expect(pdf.toString('latin1')).toContain('/Count 2');
    const { text } = extractPdfText(pdf);
    expect(text).toContain('Line number 0');
    expect(text).toContain('Line number 89');
  });
});

describe('resume layout', () => {
  const pdf = renderResumePdf(INPUT, 'Jordan Rivera — Backend Engineer');
  const { text } = extractPdfText(pdf);

  it('renders every section', () => {
    for (const heading of ['SUMMARY', 'SKILLS', 'EXPERIENCE', 'PROJECTS', 'EDUCATION']) {
      expect(text).toContain(heading);
    }
  });

  it('renders the candidate and their contact details', () => {
    expect(text).toContain('Jordan Rivera');
    expect(text).toContain('jordan@example.com');
    // The protocol is stripped for readability but the handle is kept.
    expect(text).toContain('linkedin.com/in/jordan-rivera');
  });

  it('keeps bullet text verbatim', () => {
    expect(text).toContain('Tuned PostgreSQL queries, cutting p99 latency by 40%.');
  });

  /**
   * The whole app refuses to overstate the candidate; the document it produces
   * has to hold the same line, or the guarantee ends exactly where it matters.
   */
  it('labels an exposure-level skill instead of listing it as equal', () => {
    expect(text).toContain('Exposure to: AWS');
    const skillsLine = text.split('\n').find((l) => l.includes('TypeScript'))!;
    expect(skillsLine).not.toContain('AWS');
  });

  it('marks an unfinished credential rather than implying a degree', () => {
    expect(text).toContain('coursework, not completed');
  });

  it('omits a section the candidate has nothing for', () => {
    const bare = renderResumePdf({ ...INPUT, projects: [], education: [], summary: [] }, 'Bare');
    const bareText = extractPdfText(bare).text;
    expect(bareText).not.toContain('PROJECTS');
    expect(bareText).not.toContain('EDUCATION');
    expect(bareText).toContain('EXPERIENCE');
  });

  it('drops a role whose bullets were all filtered out', () => {
    const blocks = buildResumeBlocks({
      ...INPUT,
      experiences: [{ ...INPUT.experiences[0]!, bullets: [] }],
    });
    expect(JSON.stringify(blocks)).not.toContain('EXPERIENCE');
  });
});

describe('date formatting', () => {
  it('renders a month key as a readable month', () => {
    expect(formatMonth('2021-03')).toBe('Mar 2021');
  });

  it('passes through anything it cannot parse', () => {
    expect(formatMonth('sometime')).toBe('sometime');
    expect(formatMonth('2021-13')).toBe('2021-13');
    expect(formatMonth(null)).toBeNull();
  });

  it('shows a current role as running to Present', () => {
    expect(formatDateRange('2021-03', null, true)).toBe('Mar 2021 - Present');
    expect(formatDateRange('2018-06', '2021-02', false)).toBe('Jun 2018 - Feb 2021');
  });
});
