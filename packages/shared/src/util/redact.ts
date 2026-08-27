/**
 * Keys whose values must never reach a log file. JobOS logs locally only, but
 * a resume, a saved answer, or a phone number still has no business sitting in
 * a diagnostics table the user might export or paste into a bug report.
 */
const SENSITIVE_KEY =
  /(pass|secret|token|key|auth|cookie|session|credential|ssn|answer|resume|phone|email|address)/i;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;

export function redactString(input: string): string {
  return input.replace(EMAIL_RE, '[redacted-email]').replace(PHONE_RE, '[redacted-phone]');
}

/**
 * Recursively redact a log context object. Values under sensitive keys are
 * replaced wholesale; free-text values are scrubbed for emails and phone
 * numbers that may have been embedded incidentally.
 */
export function redactContext(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth-limit]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(truncateForLog(value));
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message) };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((v) => redactContext(v, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[redacted]' : redactContext(v, depth + 1);
    }
    return out;
  }
  return '[unserializable]';
}

function truncateForLog(input: string, max = 500): string {
  return input.length <= max ? input : `${input.slice(0, max)}…[truncated]`;
}
