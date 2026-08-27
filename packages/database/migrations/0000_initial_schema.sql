CREATE TABLE `app_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`level` text NOT NULL,
	`scope` text NOT NULL,
	`message` text NOT NULL,
	`context` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_app_logs_created` ON `app_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_app_logs_level` ON `app_logs` (`level`);--> statement-breakpoint
CREATE TABLE `application_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`application_id` integer NOT NULL,
	`from_status` text,
	`to_status` text NOT NULL,
	`note` text,
	`occurred_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_application_events_application` ON `application_events` (`application_id`);--> statement-breakpoint
CREATE TABLE `applications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`status` text DEFAULT 'discovered' NOT NULL,
	`applied_at` text,
	`resume_id` integer,
	`resume_variant` text,
	`notes` text,
	`outcome` text,
	`last_status_change_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resume_id`) REFERENCES `resumes`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_applications_job` ON `applications` (`job_id`);--> statement-breakpoint
CREATE INDEX `idx_applications_status` ON `applications` (`status`);--> statement-breakpoint
CREATE INDEX `idx_applications_applied` ON `applications` (`applied_at`);--> statement-breakpoint
CREATE TABLE `candidate_education` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer NOT NULL,
	`institution` text NOT NULL,
	`credential` text DEFAULT '' NOT NULL,
	`field` text,
	`start_date` text,
	`end_date` text,
	`completed` integer DEFAULT false NOT NULL,
	`notes` text,
	`source` text DEFAULT 'resume' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `candidate_profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_candidate_education_profile` ON `candidate_education` (`profile_id`);--> statement-breakpoint
CREATE TABLE `candidate_experiences` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer NOT NULL,
	`employer` text NOT NULL,
	`title` text NOT NULL,
	`start_date` text,
	`end_date` text,
	`is_current` integer DEFAULT false NOT NULL,
	`location` text,
	`highlights` text DEFAULT '[]' NOT NULL,
	`source` text DEFAULT 'resume' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `candidate_profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_candidate_experiences_profile` ON `candidate_experiences` (`profile_id`);--> statement-breakpoint
CREATE TABLE `candidate_profiles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`full_name` text NOT NULL,
	`headline` text,
	`email` text,
	`phone` text,
	`location` text,
	`linkedin_url` text,
	`github_url` text,
	`portfolio_url` text,
	`summary` text,
	`years_experience` real,
	`has_completed_bachelors` integer DEFAULT false NOT NULL,
	`has_completed_masters` integer DEFAULT false NOT NULL,
	`has_security_clearance` integer DEFAULT false NOT NULL,
	`is_us_work_authorized` integer,
	`requires_sponsorship` integer,
	`open_to_relocation` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `candidate_projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`technologies` text DEFAULT '[]' NOT NULL,
	`url` text,
	`highlights` text DEFAULT '[]' NOT NULL,
	`source` text DEFAULT 'resume' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `candidate_profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_candidate_projects_profile` ON `candidate_projects` (`profile_id`);--> statement-breakpoint
CREATE TABLE `candidate_skills` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`confidence` text DEFAULT 'demonstrated' NOT NULL,
	`years_experience` real,
	`source` text DEFAULT 'resume' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `candidate_profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_candidate_skills_profile` ON `candidate_skills` (`profile_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_candidate_skills_unique` ON `candidate_skills` (`profile_id`,`name`);--> statement-breakpoint
CREATE TABLE `companies` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`provider` text NOT NULL,
	`identifier` text NOT NULL,
	`markets` text DEFAULT '[]' NOT NULL,
	`industry` text,
	`career_page_url` text,
	`enabled` integer DEFAULT true NOT NULL,
	`last_scan_at` text,
	`last_success_at` text,
	`last_error` text,
	`last_job_count` integer,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_companies_source` ON `companies` (`provider`,`identifier`);--> statement-breakpoint
CREATE INDEX `idx_companies_enabled` ON `companies` (`enabled`);--> statement-breakpoint
CREATE INDEX `idx_companies_name` ON `companies` (`name`);--> statement-breakpoint
CREATE TABLE `job_feedback` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`sentiment` text,
	`skip_reason` text,
	`score_adjustment` integer DEFAULT 0 NOT NULL,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_job_feedback_job` ON `job_feedback` (`job_id`);--> statement-breakpoint
CREATE TABLE `job_matches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`score` integer NOT NULL,
	`base_score` integer NOT NULL,
	`tier` text NOT NULL,
	`dimensions` text DEFAULT '[]' NOT NULL,
	`penalties` text DEFAULT '[]' NOT NULL,
	`explanation` text DEFAULT '{}' NOT NULL,
	`matched_skills` text DEFAULT '[]' NOT NULL,
	`missing_skills` text DEFAULT '[]' NOT NULL,
	`recommended_resume_variant` text NOT NULL,
	`analysis` text DEFAULT '{}' NOT NULL,
	`primary_role_family` text DEFAULT 'other' NOT NULL,
	`seniority` text DEFAULT 'unknown' NOT NULL,
	`degree_requirement` text DEFAULT 'none' NOT NULL,
	`clearance` text DEFAULT 'none' NOT NULL,
	`risk_count` integer DEFAULT 0 NOT NULL,
	`scored_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_job_matches_job` ON `job_matches` (`job_id`);--> statement-breakpoint
CREATE INDEX `idx_job_matches_score` ON `job_matches` (`score`);--> statement-breakpoint
CREATE INDEX `idx_job_matches_tier` ON `job_matches` (`tier`);--> statement-breakpoint
CREATE INDEX `idx_job_matches_family` ON `job_matches` (`primary_role_family`);--> statement-breakpoint
CREATE TABLE `job_sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`company_id` integer,
	`company_name` text DEFAULT '' NOT NULL,
	`source_url` text NOT NULL,
	`apply_url` text NOT NULL,
	`first_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`last_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_job_sources_job` ON `job_sources` (`job_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_job_sources_source` ON `job_sources` (`provider`,`external_id`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`company_id` integer NOT NULL,
	`company_name` text NOT NULL,
	`title` text NOT NULL,
	`normalized_title` text NOT NULL,
	`description_html` text,
	`description_text` text DEFAULT '' NOT NULL,
	`location_raw` text,
	`locations` text DEFAULT '[]' NOT NULL,
	`metro_ids` text DEFAULT '[]' NOT NULL,
	`remote_type` text DEFAULT 'unknown' NOT NULL,
	`employment_type` text DEFAULT 'unknown' NOT NULL,
	`department` text,
	`team` text,
	`salary_min` integer,
	`salary_max` integer,
	`salary_currency` text,
	`salary_period` text,
	`salary_annual_min` integer,
	`salary_annual_max` integer,
	`salary_raw` text,
	`salary_source` text,
	`posted_at` text,
	`first_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`last_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`apply_url` text NOT NULL,
	`source_url` text NOT NULL,
	`content_hash` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`raw_payload` text,
	`is_active` integer DEFAULT true NOT NULL,
	`closed_at` text,
	`is_hidden` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_jobs_source` ON `jobs` (`provider`,`external_id`);--> statement-breakpoint
CREATE INDEX `idx_jobs_dedupe` ON `jobs` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `idx_jobs_content_hash` ON `jobs` (`content_hash`);--> statement-breakpoint
CREATE INDEX `idx_jobs_company` ON `jobs` (`company_id`);--> statement-breakpoint
CREATE INDEX `idx_jobs_active` ON `jobs` (`is_active`);--> statement-breakpoint
CREATE INDEX `idx_jobs_posted` ON `jobs` (`posted_at`);--> statement-breakpoint
CREATE INDEX `idx_jobs_first_seen` ON `jobs` (`first_seen_at`);--> statement-breakpoint
CREATE INDEX `idx_jobs_active_first_seen` ON `jobs` (`is_active`,`first_seen_at`);--> statement-breakpoint
CREATE INDEX `idx_jobs_salary` ON `jobs` (`salary_annual_max`);--> statement-breakpoint
CREATE INDEX `idx_jobs_remote` ON `jobs` (`remote_type`);--> statement-breakpoint
CREATE TABLE `resumes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`filename` text NOT NULL,
	`variant` text NOT NULL,
	`path` text NOT NULL,
	`hash` text NOT NULL,
	`label` text,
	`is_active` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_resumes_variant` ON `resumes` (`variant`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_resumes_path` ON `resumes` (`path`);--> statement-breakpoint
CREATE TABLE `saved_answers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`question_key` text NOT NULL,
	`question_text` text NOT NULL,
	`answer` text NOT NULL,
	`allows_customization` integer DEFAULT true NOT NULL,
	`category` text,
	`is_sensitive` integer DEFAULT false NOT NULL,
	`last_used_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_saved_answers_key` ON `saved_answers` (`question_key`);--> statement-breakpoint
CREATE TABLE `scan_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`started_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`finished_at` text,
	`status` text DEFAULT 'running' NOT NULL,
	`sources_total` integer DEFAULT 0 NOT NULL,
	`sources_succeeded` integer DEFAULT 0 NOT NULL,
	`sources_failed` integer DEFAULT 0 NOT NULL,
	`jobs_fetched` integer DEFAULT 0 NOT NULL,
	`jobs_added` integer DEFAULT 0 NOT NULL,
	`jobs_updated` integer DEFAULT 0 NOT NULL,
	`jobs_closed` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer,
	`results` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_scan_runs_started` ON `scan_runs` (`started_at`);--> statement-breakpoint
CREATE TABLE `search_profiles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`metro_ids` text DEFAULT '[]' NOT NULL,
	`include_remote_us` integer DEFAULT true NOT NULL,
	`remote_preference` text DEFAULT 'remote_preferred' NOT NULL,
	`role_families` text DEFAULT '[]' NOT NULL,
	`min_salary` integer,
	`preferred_salary` integer,
	`ignore_unknown_salary` integer DEFAULT true NOT NULL,
	`max_seniority` text,
	`excluded_terms` text DEFAULT '[]' NOT NULL,
	`excluded_companies` text DEFAULT '[]' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
