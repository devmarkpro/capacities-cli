/** Computes Levenshtein edit distance between two strings. */
export function editDistance(left: string, right: string): number {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  const rows = a.length + 1;
  const cols = b.length + 1;

  let prev = Array.from({ length: cols }, (_, index) => index);
  for (let row = 1; row < rows; row++) {
    const curr = new Array<number>(cols);
    curr[0] = row;
    for (let col = 1; col < cols; col++) {
      const cost = a[row - 1] === b[col - 1] ? 0 : 1;
      curr[col] = Math.min(
        (prev[col] ?? 0) + 1,
        (curr[col - 1] ?? 0) + 1,
        (prev[col - 1] ?? 0) + cost,
      );
    }
    prev = curr;
  }

  return prev[cols - 1] ?? 0;
}

/**
 * Returns up to `limit` closest candidates to `target`, ranked by edit distance (with a small
 * boost for shared prefixes).
 */
export function suggestClosest(target: string, candidates: readonly string[], limit = 3): string[] {
  const normalizedTarget = target.trim().toLowerCase();
  const unique = [...new Set(candidates)];
  const scored = unique
    .map((candidate) => {
      const normalized = candidate.toLowerCase();
      const distance = editDistance(normalizedTarget, normalized);
      const maxLen = Math.max(normalizedTarget.length, normalized.length);
      const prefixMatch =
        normalized.startsWith(normalizedTarget) || normalizedTarget.startsWith(normalized);
      return { candidate, distance, maxLen, prefixMatch };
    })
    .filter(
      (entry) => entry.prefixMatch || entry.distance <= Math.max(2, Math.floor(entry.maxLen * 0.6)),
    )
    .sort((left, right) => {
      if (left.distance !== right.distance) return left.distance - right.distance;
      if (left.prefixMatch !== right.prefixMatch) return left.prefixMatch ? -1 : 1;
      if (left.candidate < right.candidate) return -1;
      if (left.candidate > right.candidate) return 1;
      return 0;
    });

  return scored.slice(0, limit).map((entry) => entry.candidate);
}
