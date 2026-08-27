import type { RoleFamily } from '@jobos/shared';

export interface RoleFamilyDefinition {
  family: RoleFamily;
  /**
   * Phrases matched against the normalised title. Longer, more specific
   * phrases win, so "backend software engineer" beats a bare "engineer".
   */
  patterns: string[];
  /** Phrases in the title that rule this family out entirely. */
  exclusions?: string[];
  /**
   * How well this family fits the candidate, 0..1. Applied to the role/title
   * dimension. Derived from the resume, not from the job market.
   */
  affinity: number;
}

/**
 * Role families and their surface forms.
 *
 * Titles vary wildly between employers, so matching works on phrases rather
 * than exact strings. `affinity` encodes how well each family fits Connor's
 * verified background: backend/full-stack/AI-automation/integration work is a
 * direct fit, while data, security, and mobile roles are adjacent at best.
 */
export const ROLE_FAMILY_DEFINITIONS: RoleFamilyDefinition[] = [
  {
    family: 'backend_engineer',
    patterns: [
      'backend engineer',
      'back end engineer',
      'back-end engineer',
      'backend software engineer',
      'backend developer',
      'back end developer',
      'server side engineer',
      'server-side engineer',
      'api engineer',
      'services engineer',
    ],
    affinity: 1,
  },
  {
    family: 'fullstack_engineer',
    patterns: [
      'full stack engineer',
      'fullstack engineer',
      'full-stack engineer',
      'full stack developer',
      'fullstack developer',
      'full-stack developer',
      'full stack software engineer',
      'full stack web developer',
    ],
    affinity: 1,
  },
  {
    family: 'software_engineer',
    patterns: [
      'software engineer',
      'software developer',
      'software development engineer',
      'sde',
      'programmer analyst',
      'software engineering',
      'engineer software',
      'polyglot engineer',
      'generalist engineer',
    ],
    exclusions: [
      'sales',
      'sales engineer',
      'security engineer',
      'network engineer',
      'hardware',
      'firmware',
      'mechanical',
      'electrical',
      'civil',
      'chemical',
      'manufacturing',
      'quality engineer',
    ],
    affinity: 0.95,
  },
  {
    family: 'product_engineer',
    patterns: [
      'product engineer',
      'product software engineer',
      'growth engineer',
      'founding engineer',
    ],
    affinity: 0.95,
  },
  {
    family: 'application_developer',
    patterns: [
      'application developer',
      'applications developer',
      'application engineer',
      'applications engineer',
      'app developer',
      'application programmer',
    ],
    exclusions: ['enterprise applications', 'business applications'],
    affinity: 0.9,
  },
  {
    family: 'platform_engineer',
    patterns: [
      'platform engineer',
      'platform software engineer',
      'infrastructure engineer',
      'developer platform',
      'developer experience engineer',
      'developer productivity engineer',
    ],
    affinity: 0.85,
  },
  {
    family: 'internal_tools_engineer',
    patterns: [
      'internal tools engineer',
      'internal tooling',
      'internal systems engineer',
      'tools engineer',
      'business tools engineer',
    ],
    affinity: 0.95,
  },
  {
    family: 'ai_automation_engineer',
    patterns: [
      'ai automation engineer',
      'automation engineer ai',
      'ai automation',
      'ai workflow engineer',
      'ai operations engineer',
      'aiops engineer',
    ],
    affinity: 1,
  },
  {
    family: 'applied_ai_engineer',
    patterns: [
      'applied ai engineer',
      'ai engineer',
      'ai integration engineer',
      'ai implementation engineer',
      'ai solutions engineer',
      'ai software engineer',
      'llm engineer',
      'genai engineer',
      'generative ai engineer',
      'ai product engineer',
      'forward deployed engineer',
      'ai application engineer',
    ],
    exclusions: ['research scientist', 'machine learning research', 'ai researcher'],
    affinity: 1,
  },
  {
    family: 'automation_engineer',
    patterns: [
      'automation engineer',
      'workflow automation engineer',
      'process automation engineer',
      'rpa developer',
      'rpa engineer',
      'business automation',
    ],
    exclusions: [
      'test automation',
      'qa automation',
      'automation test',
      'controls engineer',
      'industrial',
    ],
    affinity: 0.95,
  },
  {
    family: 'integration_engineer',
    patterns: [
      'integration engineer',
      'integrations engineer',
      'systems integration engineer',
      'system integration engineer',
      'api integration engineer',
      'integration developer',
      'integration specialist',
    ],
    affinity: 1,
  },
  {
    family: 'implementation_engineer',
    patterns: [
      'implementation engineer',
      'technical implementation engineer',
      'implementation consultant',
      'technical implementation',
      'implementation specialist',
      'onboarding engineer',
      'deployment engineer',
      'implementation manager',
    ],
    affinity: 1,
  },
  {
    family: 'solutions_engineer',
    patterns: [
      'solutions engineer',
      'solution engineer',
      'technical solutions engineer',
      'solutions architect',
      'solution architect',
      'technical solutions',
      'sales engineer',
      'presales engineer',
      'pre-sales engineer',
      'solutions consultant',
    ],
    affinity: 0.8,
  },
  {
    family: 'business_systems_engineer',
    patterns: [
      'business systems engineer',
      'business systems analyst',
      'business systems developer',
      'business technology engineer',
      'business systems',
    ],
    affinity: 0.9,
  },
  {
    family: 'enterprise_applications_engineer',
    patterns: [
      'enterprise applications engineer',
      'enterprise application engineer',
      'business applications engineer',
      'business applications developer',
      'enterprise systems engineer',
      'enterprise systems analyst',
      'corporate applications',
    ],
    affinity: 0.9,
  },
  {
    family: 'erp_engineer',
    patterns: [
      'erp developer',
      'erp engineer',
      'erp integration engineer',
      'erp implementation consultant',
      'erp analyst',
      'erp consultant',
      'dynamics 365',
      'd365 developer',
      'dynamics developer',
      'netsuite developer',
      'prophet 21',
      'p21 developer',
      'epicor developer',
      'sap developer',
    ],
    affinity: 0.85,
  },
  {
    family: 'technical_project_manager',
    patterns: [
      'technical project manager',
      'it project manager',
      'software project manager',
      'technical delivery manager',
      'engineering project manager',
      'technical program manager ii',
    ],
    affinity: 0.85,
  },
  {
    family: 'technical_program_manager',
    patterns: [
      'technical program manager',
      'tpm',
      'program manager technical',
      'technical programme manager',
    ],
    affinity: 0.8,
  },
  {
    family: 'devops_engineer',
    patterns: [
      'devops engineer',
      'dev ops engineer',
      'site reliability engineer',
      'sre',
      'release engineer',
      'build engineer',
    ],
    affinity: 0.75,
  },
  {
    family: 'cloud_engineer',
    patterns: [
      'cloud engineer',
      'cloud infrastructure engineer',
      'cloud developer',
      'cloud solutions engineer',
    ],
    affinity: 0.7,
  },
  {
    family: 'systems_engineer',
    patterns: [
      'systems engineer',
      'system engineer',
      'systems developer',
      'systems analyst',
      'it systems engineer',
    ],
    exclusions: [
      'aerospace',
      'mechanical',
      'hardware',
      'rf ',
      'satellite',
      'avionics',
      'defense systems',
    ],
    affinity: 0.8,
  },
  {
    family: 'frontend_engineer',
    patterns: [
      'frontend engineer',
      'front end engineer',
      'front-end engineer',
      'frontend developer',
      'front end developer',
      'ui engineer',
      'web developer',
      'react developer',
      'react engineer',
    ],
    affinity: 0.75,
  },
  {
    family: 'data_engineer',
    patterns: [
      'data engineer',
      'analytics engineer',
      'data platform engineer',
      'etl developer',
      'data integration engineer',
    ],
    affinity: 0.6,
  },
  {
    family: 'security_engineer',
    patterns: [
      'security engineer',
      'application security engineer',
      'appsec engineer',
      'security software engineer',
    ],
    affinity: 0.35,
  },
  {
    family: 'qa_engineer',
    patterns: [
      'qa engineer',
      'qa automation engineer',
      'quality assurance engineer',
      'test engineer',
      'sdet',
      'automation test engineer',
      'test automation engineer',
      'quality engineer',
    ],
    affinity: 0.45,
  },
  {
    family: 'mobile_engineer',
    patterns: [
      'mobile engineer',
      'ios engineer',
      'android engineer',
      'ios developer',
      'android developer',
      'mobile developer',
      'react native developer',
    ],
    affinity: 0.5,
  },
  {
    family: 'engineering_manager',
    patterns: [
      'engineering manager',
      'software engineering manager',
      'director of engineering',
      'vp of engineering',
      'head of engineering',
      'development manager',
    ],
    affinity: 0.35,
  },
];

/**
 * Titles that are definitively not a fit. Matching one forces the `other`
 * family and a near-zero role score, which keeps non-technical postings from a
 * broad company board out of the queue.
 */
export const DISQUALIFYING_TITLE_TERMS = [
  'account executive',
  'account manager',
  'sales representative',
  'sales development',
  'business development representative',
  'bdr',
  'sdr ',
  'customer success manager',
  'recruiter',
  'talent acquisition',
  'sourcer',
  'human resources',
  'people operations',
  'graphic designer',
  'ux designer',
  'ui designer',
  'product designer',
  'brand designer',
  'content writer',
  'copywriter',
  'social media',
  'marketing manager',
  'seo specialist',
  'accountant',
  'bookkeeper',
  'controller',
  'financial analyst',
  'payroll',
  'nurse',
  'physician',
  'therapist',
  'pharmacist',
  'clinical',
  'warehouse',
  'driver',
  'technician ii',
  'field technician',
  'installer',
  'attorney',
  'paralegal',
  'legal counsel',
  'teacher',
  'instructor',
  'professor',
  'barista',
  'server ',
  'cashier',
  'retail associate',
  'research scientist',
  'data scientist',
  'machine learning scientist',
  'hardware engineer',
  'firmware engineer',
  'mechanical engineer',
  'electrical engineer',
  'civil engineer',
  'chemical engineer',
  'manufacturing engineer',
  'process engineer',
  'network engineer',
  'network administrator',
  'help desk',
  'desktop support',
  'intern',
  'internship',
  'co-op',
  'apprentice',
];

export interface TitleMatch {
  family: RoleFamily;
  /** 0..1 — how strongly the title matched this family. */
  strength: number;
  affinity: number;
  matchedPhrase: string;
}
