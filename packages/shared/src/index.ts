/**
 * Browser-safe surface of @jobos/shared.
 *
 * The renderer imports this barrel, so nothing here may touch a Node built-in.
 * Hashing and the dedupe helpers that depend on it live in `@jobos/shared/node`
 * instead — they are main-process concerns, and keeping them out of this entry
 * is what lets the renderer share the same types and labels.
 */
export * from './types/source.js';
export * from './types/job.js';
export * from './types/candidate.js';
export * from './types/matching.js';
export * from './types/company.js';
export * from './types/application.js';
export * from './types/search.js';
export * from './types/logging.js';
export * from './types/views.js';
export * from './types/freshness.js';
export * from './types/tailoring.js';
export * from './ipc.js';
export * from './errors.js';
export * from './util/text.js';
export * from './util/redact.js';
export * from './util/logger.js';
export * from './util/format.js';
export * from './metros.js';
export * from './ipc-schemas.js';
export * from './util/similarity.js';
export * from './util/freshness.js';
