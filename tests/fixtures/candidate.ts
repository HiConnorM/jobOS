import type { CandidateDossier, CandidateSkill, MetroArea, SearchProfile } from '@jobos/shared';
import { DEFAULT_METRO_AREAS } from '@jobos/shared';

/**
 * Test candidate built from the verified facts in Connor_Morgan_Software_Engi.pdf.
 *
 * Contact details are placeholders — this file is committed to a public repo,
 * and nothing here depends on how to reach the candidate.
 *
 * Nothing here is invented. In particular: no completed degree (the resume says
 * "coursework through the start of senior year"), no security clearance, and
 * AWS/Spark/kdb+/R are marked `exposure` because the resume lists them under
 * "exposure to", not as demonstrated skills. Tests depend on those distinctions.
 */
const skill = (
  name: string,
  category: CandidateSkill['category'],
  confidence: CandidateSkill['confidence'] = 'demonstrated',
): CandidateSkill => ({ name, category, confidence, yearsExperience: null, source: 'resume' });

export const CANDIDATE_SKILLS: CandidateSkill[] = [
  skill('TypeScript', 'language'),
  skill('JavaScript', 'language'),
  skill('Python', 'language'),
  skill('SQL', 'language'),
  skill('C++', 'language', 'familiar'),
  skill('C#', 'language', 'familiar'),
  skill('Java', 'language', 'familiar'),
  skill('Dart', 'language', 'familiar'),
  skill('Swift', 'language', 'familiar'),
  skill('HTML/CSS', 'language'),
  skill('Node.js', 'backend'),
  skill('Express', 'backend'),
  skill('NestJS', 'backend'),
  skill('Fastify', 'backend'),
  skill('REST APIs', 'backend'),
  skill('PostgreSQL', 'database'),
  skill('Prisma', 'database'),
  skill('Redis', 'infrastructure'),
  skill('BullMQ', 'infrastructure'),
  skill('React', 'frontend'),
  skill('Next.js', 'frontend'),
  skill('Vue', 'frontend', 'familiar'),
  skill('Tailwind CSS', 'frontend'),
  skill('React Native', 'frontend', 'familiar'),
  skill('Flutter', 'frontend', 'familiar'),
  skill('Docker', 'infrastructure'),
  skill('Vercel', 'cloud'),
  skill('GitHub Actions', 'infrastructure'),
  skill('CI/CD', 'infrastructure'),
  skill('Git', 'infrastructure'),
  skill('Linux', 'infrastructure'),
  skill('Observability', 'infrastructure'),
  skill('System Design', 'practice'),
  skill('Microservices', 'backend'),
  skill('Distributed Systems', 'backend'),
  skill('Event-Driven Architecture', 'backend'),
  skill('Database Design', 'database'),
  skill('Testing', 'practice'),
  skill('Security', 'practice'),
  skill('Agile', 'practice'),
  skill('LLM APIs', 'ai'),
  skill('AI Integration', 'ai'),
  skill('Workflow Automation', 'ai'),
  skill('Systems Integration', 'domain'),
  skill('Webhooks', 'backend'),
  skill('Data Migration', 'domain'),
  skill('UAT', 'practice'),
  skill('Production Support', 'practice'),
  skill('Technical Documentation', 'practice'),
  skill('SDLC Ownership', 'practice'),
  skill('Project Management', 'practice'),
  skill('Stakeholder Management', 'practice'),
  skill('Requirements Gathering', 'practice'),
  skill('Performance Optimization', 'practice'),
  // Listed on the resume under "exposure to" — deliberately not demonstrated.
  skill('AWS', 'cloud', 'exposure'),
];

export const CANDIDATE: CandidateDossier = {
  profile: {
    fullName: 'Connor Morgan',
    headline: 'Software Engineer | Backend & Distributed Systems | Full-Stack | AI Automation',
    email: 'candidate@example.com',
    phone: '(555) 555-0100',
    location: 'Louisiana',
    linkedinUrl: 'https://linkedin.com/in/the-connor-morgan',
    githubUrl: 'https://github.com/HiConnorM',
    portfolioUrl: null,
    summary: 'Software engineer and technical founder with 5+ years spanning full-stack product development, backend services, technical operations, and IT support.',
    yearsExperience: 5,
    hasCompletedBachelors: false,
    hasCompletedMasters: false,
    hasSecurityClearance: false,
    isUsWorkAuthorized: true,
    requiresSponsorship: false,
    openToRelocation: true,
  },
  skills: CANDIDATE_SKILLS,
  experiences: [
    {
      employer: 'MOSO LLC',
      title: 'Founder & Lead Software Engineer',
      startDate: '2024-08',
      endDate: null,
      isCurrent: true,
      location: null,
      highlights: ['Architected and shipped 10+ production web, mobile, and internal applications across 7 client engagements.'],
      source: 'resume',
      sortOrder: 0,
    },
    {
      employer: 'North Cypress Fitness',
      title: 'Software Developer & Technical Operations Lead',
      startDate: '2021-06',
      endDate: '2024-08',
      isCurrent: false,
      location: null,
      highlights: ['Developed 10+ internal automations, reporting workflows, and digital tools.'],
      source: 'resume',
      sortOrder: 1,
    },
    {
      employer: 'Ashley Furniture',
      title: 'IT Support Specialist',
      startDate: '2020-11',
      endDate: '2021-06',
      isCurrent: false,
      location: null,
      highlights: ['Provided Tier 1/2 support to 25+ users across 30+ Windows endpoints.'],
      source: 'resume',
      sortOrder: 2,
    },
  ],
  projects: [
    {
      name: 'RiskForge',
      description: 'Deterministic Monte Carlo risk-simulation platform.',
      technologies: ['TypeScript', 'Fastify', 'PostgreSQL', 'Prisma', 'Redis', 'BullMQ', 'Docker'],
      url: 'https://github.com/HiConnorM/riskforge',
      highlights: [],
      source: 'resume',
      sortOrder: 0,
    },
  ],
  education: [
    {
      institution: 'University of New Orleans',
      credential: 'Computer Science, B.S. Coursework',
      field: 'Computer Science',
      startDate: '2023',
      endDate: '2024',
      // Coursework through the start of senior year — no credential awarded.
      completed: false,
      notes: 'Completed coursework through the start of senior year; concentration in software development with a mathematics minor track.',
      source: 'resume',
      sortOrder: 0,
    },
  ],
};

export const METROS: MetroArea[] = DEFAULT_METRO_AREAS;

export const SEARCH_PROFILE: SearchProfile = {
  id: 1,
  name: 'Default',
  enabled: true,
  metroIds: DEFAULT_METRO_AREAS.map((m) => m.id),
  includeRemoteUs: true,
  remotePreference: 'remote_preferred',
  roleFamilies: [],
  minSalary: 90_000,
  preferredSalary: 130_000,
  ignoreUnknownSalary: true,
  maxSeniority: 'senior',
  excludedTerms: [],
  excludedCompanies: [],
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
};
