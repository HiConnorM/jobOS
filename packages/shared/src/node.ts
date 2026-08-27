/**
 * Node-only surface of @jobos/shared.
 *
 * Re-exports the browser-safe barrel too, so main-process code can import
 * everything from one place. The renderer must never import this module.
 */
export * from './index.js';
export * from './util/hash.js';
export * from './dedupe.js';
