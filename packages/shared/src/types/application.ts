import type { ResumeVariant } from './candidate.js';

/**
 * The application pipeline. Order matters: `APPLICATION_STATUS_ORDER` drives
 * funnel analytics, and terminal states are excluded from "in flight" counts.
 */
export type ApplicationStatus =
  | 'discovered'
  | 'saved'
  | 'apply'
  | 'applied'
  | 'recruiter_screen'
  | 'interview'
  | 'technical_interview'
  | 'final_interview'
  | 'offer'
  | 'rejected'
  | 'withdrawn'
  | 'skipped';

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  discovered: 'Discovered',
  saved: 'Saved',
  apply: 'Apply',
  applied: 'Applied',
  recruiter_screen: 'Recruiter Screen',
  interview: 'Interview',
  technical_interview: 'Technical Interview',
  final_interview: 'Final Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  skipped: 'Skipped',
};

export const APPLICATION_STATUS_ORDER: readonly ApplicationStatus[] = [
  'discovered',
  'saved',
  'apply',
  'applied',
  'recruiter_screen',
  'interview',
  'technical_interview',
  'final_interview',
  'offer',
  'rejected',
  'withdrawn',
  'skipped',
] as const;

/** Statuses that mean a human actually spoke to the candidate. */
export const INTERVIEW_STATUSES: readonly ApplicationStatus[] = [
  'recruiter_screen',
  'interview',
  'technical_interview',
  'final_interview',
  'offer',
] as const;

export const TERMINAL_STATUSES: readonly ApplicationStatus[] = [
  'rejected',
  'withdrawn',
  'skipped',
] as const;

export interface ApplicationRecord {
  id: number;
  jobId: number;
  status: ApplicationStatus;
  appliedAt: string | null;
  resumeId: number | null;
  resumeVariant: ResumeVariant | null;
  notes: string | null;
  outcome: string | null;
  lastStatusChangeAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationEvent {
  id: number;
  applicationId: number;
  fromStatus: ApplicationStatus | null;
  toStatus: ApplicationStatus;
  note: string | null;
  occurredAt: string;
}

export interface SavedAnswer {
  id: number;
  questionKey: string;
  questionText: string;
  answer: string;
  allowsCustomization: boolean;
  category: string | null;
  isSensitive: boolean;
  lastUsedAt: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface JobFeedback {
  id: number;
  jobId: number;
  sentiment: 'like' | 'dislike' | null;
  skipReason: string | null;
  scoreAdjustment: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}
