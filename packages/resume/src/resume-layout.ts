import type { CandidateProfile } from '@jobos/shared';
import { renderPdf, type PdfBlock } from './pdf-write.js';

/**
 * Lay a tailored resume out as a PDF.
 *
 * The structure is deliberately conventional — name, contact, summary, skills,
 * experience, projects, education — because a resume that reads oddly gets
 * discarded before anyone evaluates its content, and because applicant tracking
 * systems parse the conventional shape most reliably.
 *
 * This module only *arranges* what it is handed. It has no opinion about what
 * belongs on the resume; that decision was already made, honestly, by the
 * tailoring engine.
 */

/** The subset of a tailored resume this layout needs. */
export interface ResumeLayoutInput {
  profile: Pick<
    CandidateProfile,
    'fullName' | 'email' | 'phone' | 'location' | 'linkedinUrl' | 'githubUrl' | 'portfolioUrl'
  >;
  headline: string | null;
  summary: string[];
  skills: { name: string; confidence: string }[];
  experiences: {
    employer: string;
    title: string;
    startDate: string | null;
    endDate: string | null;
    isCurrent: boolean;
    bullets: { text: string }[];
  }[];
  projects: { name: string; technologies: string[]; highlights: string[] }[];
  education: { institution: string; credential: string; completed: boolean }[];
}

const HEADING = { size: 10, bold: true, spaceBefore: 12 } as const;
const BODY = { size: 9.5 } as const;
const BULLET_INDENT = 12;

export function buildResumeBlocks(input: ResumeLayoutInput): PdfBlock[] {
  const blocks: PdfBlock[] = [];

  blocks.push({ kind: 'text', text: input.profile.fullName, style: { size: 19, bold: true } });

  if (input.headline) {
    blocks.push({ kind: 'text', text: input.headline, style: { size: 9.5, grey: 0.25 } });
  }

  const contact = [
    input.profile.location,
    input.profile.phone,
    input.profile.email,
    input.profile.linkedinUrl,
    input.profile.githubUrl,
    input.profile.portfolioUrl,
  ]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map(stripProtocol);

  if (contact.length > 0) {
    blocks.push({
      kind: 'text',
      text: contact.join('  |  '),
      style: { size: 8.5, grey: 0.3, spaceBefore: 2 },
    });
  }

  if (input.summary.length > 0) {
    blocks.push({ kind: 'text', text: 'SUMMARY', style: HEADING });
    blocks.push({ kind: 'rule' });
    blocks.push({ kind: 'text', text: input.summary.join(' '), style: BODY });
  }

  if (input.skills.length > 0) {
    blocks.push({ kind: 'text', text: 'SKILLS', style: HEADING });
    blocks.push({ kind: 'rule' });
    // Exposure-level skills are labelled rather than listed alongside the rest.
    // Presenting them identically is the small dishonesty this whole app exists
    // to avoid, and a reader who spots it discounts everything else.
    const solid = input.skills.filter((s) => s.confidence !== 'exposure').map((s) => s.name);
    const exposure = input.skills.filter((s) => s.confidence === 'exposure').map((s) => s.name);

    if (solid.length > 0) blocks.push({ kind: 'text', text: solid.join('  ·  '), style: BODY });
    if (exposure.length > 0) {
      blocks.push({
        kind: 'text',
        text: `Exposure to: ${exposure.join(', ')}`,
        style: { size: 9, grey: 0.35, spaceBefore: 3 },
      });
    }
  }

  const withBullets = input.experiences.filter((e) => e.bullets.length > 0);
  if (withBullets.length > 0) {
    blocks.push({ kind: 'text', text: 'EXPERIENCE', style: HEADING });
    blocks.push({ kind: 'rule' });

    for (const experience of withBullets) {
      blocks.push({
        kind: 'text',
        text: `${experience.employer}  |  ${experience.title}`,
        style: { size: 10, bold: true, spaceBefore: 7 },
      });
      const dates = formatDateRange(experience.startDate, experience.endDate, experience.isCurrent);
      if (dates) {
        blocks.push({ kind: 'text', text: dates, style: { size: 8.5, grey: 0.35 } });
      }
      for (const bullet of experience.bullets) {
        blocks.push({
          kind: 'text',
          text: `- ${bullet.text}`,
          style: { ...BODY, indent: BULLET_INDENT, spaceBefore: 2 },
        });
      }
    }
  }

  if (input.projects.length > 0) {
    blocks.push({ kind: 'text', text: 'PROJECTS', style: HEADING });
    blocks.push({ kind: 'rule' });

    for (const project of input.projects) {
      const stack =
        project.technologies.length > 0 ? `  |  ${project.technologies.join(', ')}` : '';
      blocks.push({
        kind: 'text',
        text: `${project.name}${stack}`,
        style: { size: 10, bold: true, spaceBefore: 7 },
      });
      for (const highlight of project.highlights) {
        blocks.push({
          kind: 'text',
          text: `- ${highlight}`,
          style: { ...BODY, indent: BULLET_INDENT, spaceBefore: 2 },
        });
      }
    }
  }

  if (input.education.length > 0) {
    blocks.push({ kind: 'text', text: 'EDUCATION', style: HEADING });
    blocks.push({ kind: 'rule' });
    for (const entry of input.education) {
      // An unfinished credential is labelled as such. Printing it like a
      // completed degree is a fabrication, however conventional it looks.
      const suffix = entry.completed ? '' : ' (coursework, not completed)';
      blocks.push({
        kind: 'text',
        text: `${entry.institution}  |  ${entry.credential}${suffix}`,
        style: { ...BODY, spaceBefore: 3 },
      });
    }
  }

  return blocks;
}

export function renderResumePdf(input: ResumeLayoutInput, title: string): Buffer {
  return renderPdf(buildResumeBlocks(input), { title });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2021-03" → "Mar 2021". Anything unparseable is passed through as-is. */
export function formatMonth(value: string | null): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return value;
  const month = Number.parseInt(match[2]!, 10);
  if (month < 1 || month > 12) return value;
  return `${MONTHS[month - 1]} ${match[1]}`;
}

export function formatDateRange(
  start: string | null,
  end: string | null,
  isCurrent: boolean,
): string | null {
  const from = formatMonth(start);
  const to = isCurrent ? 'Present' : formatMonth(end);
  if (!from && !to) return null;
  if (!from) return to;
  return `${from} - ${to ?? 'Present'}`;
}

function stripProtocol(value: string): string {
  return value.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}
