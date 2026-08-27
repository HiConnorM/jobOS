import type { JobAnalysis, ResumeVariant } from '@jobos/shared';
import { AI_AUTOMATION_SKILLS, BACKEND_ARCHITECTURE_SKILLS } from './taxonomy/skills.js';

const IMPLEMENTATION_SKILLS = new Set([
  'Systems Integration',
  'Data Migration',
  'UAT',
  'ERP',
  'Dynamics 365',
  'Prophet 21',
  'Salesforce',
  'Requirements Gathering',
  'Stakeholder Management',
  'Production Support',
  'Technical Documentation',
  'ETL',
  'Webhooks',
]);

const PROJECT_SKILLS = new Set([
  'Project Management',
  'Stakeholder Management',
  'Requirements Gathering',
  'Agile',
  'Technical Documentation',
  'SDLC Ownership',
  'UAT',
  'Data Migration',
]);

/**
 * Pick the resume variant to lead with.
 *
 * Scores each variant against the posting's detected skills and role family,
 * then takes the highest. Ties fall back to the software-engineering resume,
 * which is the safest default for an unclear posting.
 */
export function recommendResumeVariant(analysis: JobAnalysis, title: string): ResumeVariant {
  const skills = new Set(analysis.allSkills);
  const titleLower = title.toLowerCase();

  const scores: Record<ResumeVariant, number> = {
    software_engineering: 0,
    ai_automation: 0,
    systems_implementation: 0,
    technical_project: 0,
  };

  for (const skill of skills) {
    if (BACKEND_ARCHITECTURE_SKILLS.has(skill)) scores.software_engineering += 1;
    if (AI_AUTOMATION_SKILLS.has(skill)) scores.ai_automation += 1.2;
    if (IMPLEMENTATION_SKILLS.has(skill)) scores.systems_implementation += 1.2;
    if (PROJECT_SKILLS.has(skill)) scores.technical_project += 1;
  }

  switch (analysis.primaryRoleFamily) {
    case 'backend_engineer':
    case 'fullstack_engineer':
    case 'software_engineer':
    case 'product_engineer':
    case 'platform_engineer':
    case 'frontend_engineer':
      scores.software_engineering += 6;
      break;
    case 'ai_automation_engineer':
    case 'applied_ai_engineer':
    case 'automation_engineer':
      scores.ai_automation += 7;
      break;
    case 'integration_engineer':
    case 'implementation_engineer':
    case 'solutions_engineer':
    case 'business_systems_engineer':
    case 'enterprise_applications_engineer':
    case 'erp_engineer':
    case 'systems_engineer':
      scores.systems_implementation += 7;
      break;
    case 'technical_project_manager':
    case 'technical_program_manager':
      scores.technical_project += 8;
      break;
    case 'internal_tools_engineer':
      scores.software_engineering += 3;
      scores.ai_automation += 3;
      break;
    default:
      scores.software_engineering += 1;
      break;
  }

  if (/\b(ai|llm|genai|automation)\b/.test(titleLower)) scores.ai_automation += 3;
  if (/\b(implementation|integration|erp|deployment)\b/.test(titleLower))
    scores.systems_implementation += 3;
  if (/\b(project|program|delivery)\s+manager\b/.test(titleLower)) scores.technical_project += 4;

  let best: ResumeVariant = 'software_engineering';
  let bestScore = scores.software_engineering;
  for (const [variant, score] of Object.entries(scores) as [ResumeVariant, number][]) {
    if (score > bestScore) {
      best = variant;
      bestScore = score;
    }
  }
  return best;
}
