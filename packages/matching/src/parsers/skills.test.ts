import { describe, expect, it } from 'vitest';
import { extractSkillNames, extractSkills, findSatisfyingSkill } from './skills.js';
import { classifyTitle, isDisqualifiedTitle, primaryRoleFamily } from './roles.js';

describe('extractSkills', () => {
  it('finds common stack terms', () => {
    const skills = extractSkillNames(
      'You will build services in TypeScript on Node.js backed by PostgreSQL and Redis.',
    );
    expect(skills).toEqual(
      expect.arrayContaining(['TypeScript', 'Node.js', 'PostgreSQL', 'Redis']),
    );
  });

  it('resolves aliases to canonical names', () => {
    expect(extractSkillNames('Experience with Postgres and k8s.')).toEqual(
      expect.arrayContaining(['PostgreSQL', 'Kubernetes']),
    );
  });

  it('matches punctuation-heavy names that word boundaries handle badly', () => {
    expect(extractSkillNames('Strong C# and .NET background.')).toEqual(
      expect.arrayContaining(['C#', '.NET']),
    );
    expect(extractSkillNames('Some C++ exposure.')).toContain('C++');
  });

  it('prefers the more specific alias', () => {
    const skills = extractSkillNames('We build mobile apps with React Native.');
    expect(skills).toContain('React Native');
  });

  it('does not match a term inside a longer word', () => {
    // "Gonzalez" must not register as Go; "Java" must not come from JavaScript.
    expect(extractSkillNames('Report to Maria Gonzalez on the team.')).not.toContain('Go');
    const js = extractSkillNames('Strong JavaScript fundamentals.');
    expect(js).toContain('JavaScript');
    expect(js).not.toContain('Java');
  });

  it('does not read Node.js as a bare "node" inside another word', () => {
    expect(extractSkillNames('Each node in the cluster is monitored.')).toContain('Node.js');
    expect(extractSkillNames('The nodes are replicated.')).not.toContain('Node.js');
  });

  it('counts occurrences so central terms rank first', () => {
    const skills = extractSkills('TypeScript is core. We write TypeScript daily. Some Python too.');
    expect(skills[0]!.canonical).toBe('TypeScript');
    expect(skills[0]!.occurrences).toBe(2);
  });

  it('returns an empty list for text with no technology', () => {
    expect(extractSkillNames('We value curiosity and kindness.')).toEqual([]);
  });

  it('handles empty input', () => {
    expect(extractSkills('')).toEqual([]);
  });
});

describe('findSatisfyingSkill', () => {
  it('accepts an exact match', () => {
    expect(findSatisfyingSkill('Node.js', new Set(['Node.js']))).toEqual({
      skill: 'Node.js',
      exact: true,
    });
  });

  it('accepts a related skill in either direction', () => {
    expect(findSatisfyingSkill('Node.js', new Set(['Fastify']))).toEqual({
      skill: 'Fastify',
      exact: false,
    });
    expect(findSatisfyingSkill('Express', new Set(['Node.js']))).toEqual({
      skill: 'Node.js',
      exact: false,
    });
  });

  it('returns null when nothing satisfies the requirement', () => {
    expect(findSatisfyingSkill('Kubernetes', new Set(['React']))).toBeNull();
  });
});

describe('classifyTitle', () => {
  it('classifies core engineering titles', () => {
    expect(primaryRoleFamily(classifyTitle('Backend Engineer'))).toBe('backend_engineer');
    expect(primaryRoleFamily(classifyTitle('Full Stack Developer'))).toBe('fullstack_engineer');
    expect(primaryRoleFamily(classifyTitle('Software Engineer'))).toBe('software_engineer');
    expect(primaryRoleFamily(classifyTitle('Platform Engineer'))).toBe('platform_engineer');
  });

  it('prefers the more specific family on a compound title', () => {
    expect(primaryRoleFamily(classifyTitle('Backend Software Engineer'))).toBe('backend_engineer');
  });

  it('classifies the AI and automation families', () => {
    expect(primaryRoleFamily(classifyTitle('AI Automation Engineer'))).toBe(
      'ai_automation_engineer',
    );
    expect(primaryRoleFamily(classifyTitle('Applied AI Engineer'))).toBe('applied_ai_engineer');
    expect(primaryRoleFamily(classifyTitle('Forward Deployed Engineer'))).toBe(
      'applied_ai_engineer',
    );
    expect(primaryRoleFamily(classifyTitle('Workflow Automation Engineer'))).toBe(
      'automation_engineer',
    );
  });

  it('classifies integration, implementation, and enterprise families', () => {
    expect(primaryRoleFamily(classifyTitle('Systems Integration Engineer'))).toBe(
      'integration_engineer',
    );
    expect(primaryRoleFamily(classifyTitle('Technical Implementation Engineer'))).toBe(
      'implementation_engineer',
    );
    expect(primaryRoleFamily(classifyTitle('Business Systems Analyst'))).toBe(
      'business_systems_engineer',
    );
    expect(primaryRoleFamily(classifyTitle('Enterprise Applications Engineer'))).toBe(
      'enterprise_applications_engineer',
    );
  });

  it('classifies ERP-flavoured titles', () => {
    expect(primaryRoleFamily(classifyTitle('Dynamics 365 Developer'))).toBe('erp_engineer');
    expect(primaryRoleFamily(classifyTitle('Prophet 21 Consultant'))).toBe('erp_engineer');
    expect(primaryRoleFamily(classifyTitle('ERP Implementation Consultant'))).toBe('erp_engineer');
  });

  it('classifies project and program management titles', () => {
    expect(primaryRoleFamily(classifyTitle('Technical Project Manager'))).toBe(
      'technical_project_manager',
    );
    expect(primaryRoleFamily(classifyTitle('Technical Program Manager'))).toBe(
      'technical_program_manager',
    );
  });

  it('ignores seniority and level noise in the title', () => {
    expect(primaryRoleFamily(classifyTitle('Senior Backend Engineer II, Payments'))).toBe(
      'backend_engineer',
    );
    expect(primaryRoleFamily(classifyTitle('Sr. Full Stack Engineer (Remote)'))).toBe(
      'fullstack_engineer',
    );
  });

  it('rejects titles outside the technology market', () => {
    expect(classifyTitle('Account Executive')).toEqual([]);
    expect(classifyTitle('Registered Nurse')).toEqual([]);
    expect(classifyTitle('Mechanical Engineer')).toEqual([]);
    expect(classifyTitle('Software Engineering Intern')).toEqual([]);
    expect(primaryRoleFamily(classifyTitle('Graphic Designer'))).toBe('other');
  });

  it('does not classify a sales engineer as a software engineer', () => {
    const families = classifyTitle('Sales Engineer').map((m) => m.family);
    expect(families).not.toContain('software_engineer');
  });

  it('does not classify QA automation as general automation', () => {
    const families = classifyTitle('QA Automation Engineer').map((m) => m.family);
    expect(families).not.toContain('automation_engineer');
    expect(families).toContain('qa_engineer');
  });

  it('ranks a useful family above a poorly-fitting one on the same title', () => {
    // Affinity, not just string strength, decides which family leads.
    const best = primaryRoleFamily(classifyTitle('Software Engineer, Security Tooling'));
    expect(best).toBe('software_engineer');
  });

  it('returns an empty list for an empty title', () => {
    expect(classifyTitle('')).toEqual([]);
  });
});

describe('isDisqualifiedTitle', () => {
  it('flags clearly out-of-scope roles', () => {
    expect(isDisqualifiedTitle('Senior Recruiter')).toBe(true);
    expect(isDisqualifiedTitle('Backend Engineer')).toBe(false);
  });
});
