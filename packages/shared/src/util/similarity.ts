/**
 * Similarity between two job descriptions, 0–1.
 *
 * Jaccard overlap of word trigrams. Trigrams rather than single words because
 * two different backend roles at one company share most of their vocabulary —
 * the boilerplate, the benefits, the equal-opportunity paragraph — and would
 * look near-identical on a bag-of-words measure. Word *order* is what actually
 * distinguishes a genuine repost from a similar-but-different role.
 */
export function descriptionSimilarity(a: string, b: string): number {
  const left = trigrams(a);
  const right = trigrams(b);
  if (left.size === 0 || right.size === 0) return 0;

  let shared = 0;
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  for (const gram of smaller) if (larger.has(gram)) shared++;

  return shared / (left.size + right.size - shared);
}

function trigrams(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const grams = new Set<string>();
  for (let i = 0; i + 2 < words.length; i++) {
    grams.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  // A description too short for trigrams still deserves a comparison.
  if (grams.size === 0 && words.length > 0) for (const w of words) grams.add(w);
  return grams;
}
