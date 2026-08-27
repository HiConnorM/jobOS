import { createHash } from 'node:crypto';

export function sha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Short, collision-resistant-enough digest for dedupe keys and log correlation. */
export function shortHash(input: string, length = 16): string {
  return sha256(input).slice(0, length);
}
