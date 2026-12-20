/** Index queries on ordered annotation tiers; no per-pointer O(n) scan. */
export function lowerBound<T>(rows: readonly T[], value: number, time: (row: T) => number): number {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (time(rows[mid]) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function nearestSnap(
  sortedTimes: readonly number[], cursor: number, time: number,
  lo: number, hi: number, threshold: number
): number {
  const split = lowerBound(sortedTimes, time, (x) => x);
  let first = lowerBound(sortedTimes, lo, (x) => x);
  if (sortedTimes[first] === lo) first++; // The caller deduplicates the index.
  const past = lowerBound(sortedTimes, hi, (x) => x);
  const next = Math.max(first, split), prior = Math.min(past - 1, split - 1);
  let best = time, distance = threshold;
  // Keep the playhead preferred on a tie. Only the nearest eligible item
  // on each side of the pointer can improve it, even outside the interval.
  for (const candidate of [cursor, prior >= first ? sortedTimes[prior] : NaN,
    next < past ? sortedTimes[next] : NaN]) {
    if (candidate > lo && candidate < hi && Math.abs(candidate - time) < distance) {
      best = candidate;
      distance = Math.abs(candidate - time);
    }
  }
  return best;
}
