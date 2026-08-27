import type {
  CandidateDossier,
  CandidateEducation,
  CandidateExperience,
  CandidateProfile,
  CandidateProject,
  CandidateSkill,
  FactSource,
  ResumeRecord,
  ResumeVariant,
  SkillCategory,
  SkillConfidence,
} from '@jobos/shared';
import { AppError } from '@jobos/shared';
import { asc, eq } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import {
  candidateEducation,
  candidateExperiences,
  candidateProfiles,
  candidateProjects,
  candidateSkills,
  resumes,
} from '../schema.js';
import { nowIso, parseStringArray, stringifyJson } from '../json.js';

/**
 * The candidate record.
 *
 * Everything written here is either parsed from a resume the user imported or
 * typed by the user directly, and each fact carries its `source`. Nothing is
 * inferred: in particular `hasCompletedBachelors` defaults to false and only a
 * verified credential flips it, because the matching engine treats that flag as
 * a factual claim about the candidate.
 */
export class CandidateRepository {
  constructor(private readonly db: JobOsDatabase) {}

  getDossier(): CandidateDossier | null {
    const profile = this.db
      .select()
      .from(candidateProfiles)
      .orderBy(asc(candidateProfiles.id))
      .get();
    if (!profile) return null;
    return {
      profile: toProfile(profile),
      skills: this.listSkills(profile.id),
      experiences: this.listExperiences(profile.id),
      projects: this.listProjects(profile.id),
      education: this.listEducation(profile.id),
    };
  }

  getProfileId(): number | null {
    const row = this.db
      .select({ id: candidateProfiles.id })
      .from(candidateProfiles)
      .orderBy(asc(candidateProfiles.id))
      .get();
    return row?.id ?? null;
  }

  /** Create or replace the whole dossier. Used by resume import. */
  saveDossier(dossier: CandidateDossier): CandidateDossier {
    const timestamp = nowIso();
    const existingId = this.getProfileId();

    this.db.transaction((tx) => {
      let profileId: number;
      const profileValues = {
        fullName: dossier.profile.fullName,
        headline: dossier.profile.headline,
        email: dossier.profile.email,
        phone: dossier.profile.phone,
        location: dossier.profile.location,
        linkedinUrl: dossier.profile.linkedinUrl,
        githubUrl: dossier.profile.githubUrl,
        portfolioUrl: dossier.profile.portfolioUrl,
        summary: dossier.profile.summary,
        yearsExperience: dossier.profile.yearsExperience,
        hasCompletedBachelors: dossier.profile.hasCompletedBachelors,
        hasCompletedMasters: dossier.profile.hasCompletedMasters,
        hasSecurityClearance: dossier.profile.hasSecurityClearance,
        isUsWorkAuthorized: dossier.profile.isUsWorkAuthorized,
        requiresSponsorship: dossier.profile.requiresSponsorship,
        openToRelocation: dossier.profile.openToRelocation,
        updatedAt: timestamp,
      };

      if (existingId) {
        tx.update(candidateProfiles)
          .set(profileValues)
          .where(eq(candidateProfiles.id, existingId))
          .run();
        profileId = existingId;
        tx.delete(candidateSkills).where(eq(candidateSkills.profileId, profileId)).run();
        tx.delete(candidateExperiences).where(eq(candidateExperiences.profileId, profileId)).run();
        tx.delete(candidateProjects).where(eq(candidateProjects.profileId, profileId)).run();
        tx.delete(candidateEducation).where(eq(candidateEducation.profileId, profileId)).run();
      } else {
        const inserted = tx
          .insert(candidateProfiles)
          .values({ ...profileValues, createdAt: timestamp })
          .returning({ id: candidateProfiles.id })
          .get();
        profileId = inserted.id;
      }

      insertSkills(tx, profileId, dossier.skills);
      insertExperiences(tx, profileId, dossier.experiences);
      insertProjects(tx, profileId, dossier.projects);
      insertEducation(tx, profileId, dossier.education);
      return profileId;
    });

    return this.getDossier()!;
  }

  updateProfile(patch: Partial<CandidateProfile>): CandidateDossier {
    const id = this.getProfileId();
    if (!id) throw new AppError('NOT_FOUND', 'No candidate profile has been created yet');

    const allowed: (keyof CandidateProfile)[] = [
      'fullName',
      'headline',
      'email',
      'phone',
      'location',
      'linkedinUrl',
      'githubUrl',
      'portfolioUrl',
      'summary',
      'yearsExperience',
      'hasCompletedBachelors',
      'hasCompletedMasters',
      'hasSecurityClearance',
      'isUsWorkAuthorized',
      'requiresSponsorship',
      'openToRelocation',
    ];
    const values: Record<string, unknown> = { updatedAt: nowIso() };
    for (const key of allowed) {
      if (patch[key] !== undefined) values[key] = patch[key];
    }

    this.db.update(candidateProfiles).set(values).where(eq(candidateProfiles.id, id)).run();
    return this.getDossier()!;
  }

  saveSkills(skills: CandidateSkill[]): CandidateDossier {
    const id = this.requireProfileId();
    this.db.transaction((tx) => {
      tx.delete(candidateSkills).where(eq(candidateSkills.profileId, id)).run();
      insertSkills(tx, id, skills);
    });
    return this.getDossier()!;
  }

  saveExperiences(experiences: CandidateExperience[]): CandidateDossier {
    const id = this.requireProfileId();
    this.db.transaction((tx) => {
      tx.delete(candidateExperiences).where(eq(candidateExperiences.profileId, id)).run();
      insertExperiences(tx, id, experiences);
    });
    return this.getDossier()!;
  }

  saveProjects(projects: CandidateProject[]): CandidateDossier {
    const id = this.requireProfileId();
    this.db.transaction((tx) => {
      tx.delete(candidateProjects).where(eq(candidateProjects.profileId, id)).run();
      insertProjects(tx, id, projects);
    });
    return this.getDossier()!;
  }

  saveEducation(education: CandidateEducation[]): CandidateDossier {
    const id = this.requireProfileId();
    this.db.transaction((tx) => {
      tx.delete(candidateEducation).where(eq(candidateEducation.profileId, id)).run();
      insertEducation(tx, id, education);
    });
    return this.getDossier()!;
  }

  private requireProfileId(): number {
    const id = this.getProfileId();
    if (!id) throw new AppError('NOT_FOUND', 'No candidate profile has been created yet');
    return id;
  }

  private listSkills(profileId: number): CandidateSkill[] {
    return this.db
      .select()
      .from(candidateSkills)
      .where(eq(candidateSkills.profileId, profileId))
      .orderBy(asc(candidateSkills.name))
      .all()
      .map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category as SkillCategory,
        confidence: row.confidence as SkillConfidence,
        yearsExperience: row.yearsExperience,
        source: row.source as FactSource,
      }));
  }

  private listExperiences(profileId: number): CandidateExperience[] {
    return this.db
      .select()
      .from(candidateExperiences)
      .where(eq(candidateExperiences.profileId, profileId))
      .orderBy(asc(candidateExperiences.sortOrder))
      .all()
      .map((row) => ({
        id: row.id,
        employer: row.employer,
        title: row.title,
        startDate: row.startDate,
        endDate: row.endDate,
        isCurrent: row.isCurrent,
        location: row.location,
        highlights: parseStringArray(row.highlights),
        source: row.source as FactSource,
        sortOrder: row.sortOrder,
      }));
  }

  private listProjects(profileId: number): CandidateProject[] {
    return this.db
      .select()
      .from(candidateProjects)
      .where(eq(candidateProjects.profileId, profileId))
      .orderBy(asc(candidateProjects.sortOrder))
      .all()
      .map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        technologies: parseStringArray(row.technologies),
        url: row.url,
        highlights: parseStringArray(row.highlights),
        source: row.source as FactSource,
        sortOrder: row.sortOrder,
      }));
  }

  private listEducation(profileId: number): CandidateEducation[] {
    return this.db
      .select()
      .from(candidateEducation)
      .where(eq(candidateEducation.profileId, profileId))
      .orderBy(asc(candidateEducation.sortOrder))
      .all()
      .map((row) => ({
        id: row.id,
        institution: row.institution,
        credential: row.credential,
        field: row.field,
        startDate: row.startDate,
        endDate: row.endDate,
        completed: row.completed,
        notes: row.notes,
        source: row.source as FactSource,
        sortOrder: row.sortOrder,
      }));
  }
}

type Tx = Parameters<Parameters<JobOsDatabase['transaction']>[0]>[0];

function insertSkills(tx: Tx, profileId: number, skills: CandidateSkill[]): void {
  const seen = new Set<string>();
  for (const skill of skills) {
    const name = skill.name.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    tx.insert(candidateSkills)
      .values({
        profileId,
        name,
        category: skill.category,
        confidence: skill.confidence,
        yearsExperience: skill.yearsExperience,
        source: skill.source,
      })
      .run();
  }
}

function insertExperiences(tx: Tx, profileId: number, experiences: CandidateExperience[]): void {
  experiences.forEach((experience, index) => {
    tx.insert(candidateExperiences)
      .values({
        profileId,
        employer: experience.employer,
        title: experience.title,
        startDate: experience.startDate,
        endDate: experience.endDate,
        isCurrent: experience.isCurrent,
        location: experience.location,
        highlights: stringifyJson(experience.highlights),
        source: experience.source,
        sortOrder: experience.sortOrder ?? index,
      })
      .run();
  });
}

function insertProjects(tx: Tx, profileId: number, projects: CandidateProject[]): void {
  projects.forEach((project, index) => {
    tx.insert(candidateProjects)
      .values({
        profileId,
        name: project.name,
        description: project.description,
        technologies: stringifyJson(project.technologies),
        url: project.url,
        highlights: stringifyJson(project.highlights),
        source: project.source,
        sortOrder: project.sortOrder ?? index,
      })
      .run();
  });
}

function insertEducation(tx: Tx, profileId: number, education: CandidateEducation[]): void {
  education.forEach((entry, index) => {
    tx.insert(candidateEducation)
      .values({
        profileId,
        institution: entry.institution,
        credential: entry.credential,
        field: entry.field,
        startDate: entry.startDate,
        endDate: entry.endDate,
        completed: entry.completed,
        notes: entry.notes,
        source: entry.source,
        sortOrder: entry.sortOrder ?? index,
      })
      .run();
  });
}

function toProfile(row: typeof candidateProfiles.$inferSelect): CandidateProfile {
  return {
    id: row.id,
    fullName: row.fullName,
    headline: row.headline,
    email: row.email,
    phone: row.phone,
    location: row.location,
    linkedinUrl: row.linkedinUrl,
    githubUrl: row.githubUrl,
    portfolioUrl: row.portfolioUrl,
    summary: row.summary,
    yearsExperience: row.yearsExperience,
    hasCompletedBachelors: row.hasCompletedBachelors,
    hasCompletedMasters: row.hasCompletedMasters,
    hasSecurityClearance: row.hasSecurityClearance,
    isUsWorkAuthorized: row.isUsWorkAuthorized,
    requiresSponsorship: row.requiresSponsorship,
    openToRelocation: row.openToRelocation,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class ResumeRepository {
  constructor(private readonly db: JobOsDatabase) {}

  list(): ResumeRecord[] {
    return this.db
      .select()
      .from(resumes)
      .orderBy(asc(resumes.variant), asc(resumes.createdAt))
      .all()
      .map((row) => ({
        id: row.id,
        filename: row.filename,
        variant: row.variant as ResumeVariant,
        path: row.path,
        hash: row.hash,
        label: row.label,
        isActive: row.isActive,
        createdAt: row.createdAt,
      }));
  }

  get(id: number): ResumeRecord | null {
    return this.list().find((r) => r.id === id) ?? null;
  }

  /** The resume to lead with for a given variant, falling back to any active one. */
  forVariant(variant: ResumeVariant): ResumeRecord | null {
    const all = this.list();
    return (
      all.find((r) => r.variant === variant && r.isActive) ??
      all.find((r) => r.variant === variant) ??
      all.find((r) => r.isActive) ??
      null
    );
  }

  add(input: {
    filename: string;
    variant: ResumeVariant;
    path: string;
    hash: string;
    label?: string | null;
  }): ResumeRecord {
    const row = this.db.transaction((tx) => {
      // The newest import for a variant becomes the active one for it.
      tx.update(resumes).set({ isActive: false }).where(eq(resumes.variant, input.variant)).run();
      return tx
        .insert(resumes)
        .values({
          filename: input.filename,
          variant: input.variant,
          path: input.path,
          hash: input.hash,
          label: input.label ?? null,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: resumes.path,
          set: {
            variant: input.variant,
            hash: input.hash,
            label: input.label ?? null,
            isActive: true,
          },
        })
        .returning()
        .get();
    });

    return {
      id: row.id,
      filename: row.filename,
      variant: row.variant as ResumeVariant,
      path: row.path,
      hash: row.hash,
      label: row.label,
      isActive: row.isActive,
      createdAt: row.createdAt,
    };
  }

  setActive(id: number): ResumeRecord[] {
    const target = this.get(id);
    if (!target) throw new AppError('NOT_FOUND', `Resume ${id} does not exist`);
    this.db.transaction((tx) => {
      tx.update(resumes).set({ isActive: false }).where(eq(resumes.variant, target.variant)).run();
      tx.update(resumes).set({ isActive: true }).where(eq(resumes.id, id)).run();
    });
    return this.list();
  }

  delete(id: number): ResumeRecord[] {
    this.db.delete(resumes).where(eq(resumes.id, id)).run();
    return this.list();
  }

  count(): number {
    return this.list().length;
  }
}
