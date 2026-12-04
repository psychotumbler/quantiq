/**
 * The precomputed Intel sweep.
 *
 * A live sweep reads ~85 feeds and takes 10-20 s, and Vercel's CDN copy does
 * not survive light traffic (4 Dec: 21 s first call ten hours after a deploy).
 * So the intel-collect workflow asks the site for a fresh sweep every 30 min
 * and keeps it on the orphan branch `intel-live` (scripts/publish_intel.sh).
 * /api/intel reads that copy first and sweeps live only when it is missing or
 * too old. The page shows the sweep's age either way.
 */

export const PRECOMPUTED_URL =
  "https://raw.githubusercontent.com/psychotumbler/quantiq/intel-live/intel.json";

/** Older than this and a live sweep is better than the copy. */
export const PRECOMPUTED_MAX_AGE_MS = 90 * 60 * 1000;

interface Sweepish {
  generatedAt?: string;
  sampleData?: boolean;
  stats?: { uniqueHeadlines?: number };
  articles?: unknown[];
}

/** Is this payload a usable, recent sweep? Exported for tests. */
export function usablePrecomputed(data: unknown, now = Date.now(), maxAgeMs = PRECOMPUTED_MAX_AGE_MS): boolean {
  const d = data as Sweepish | null;
  if (!d || typeof d !== "object" || d.sampleData) return false;
  if (!Array.isArray(d.articles) || !d.articles.length || !d.stats?.uniqueHeadlines) return false;
  const at = d.generatedAt ? Date.parse(d.generatedAt) : NaN;
  if (!Number.isFinite(at)) return false;
  const age = now - at;
  return age >= -5 * 60 * 1000 && age <= maxAgeMs;
}

/** The precomputed sweep, or null (missing, stale, malformed, slow). Never throws. */
export async function loadPrecomputed<T>(fetcher: typeof fetch = fetch, timeoutMs = 4000): Promise<T | null> {
  try {
    const res = await fetcher(PRECOMPUTED_URL, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return usablePrecomputed(data) ? (data as T) : null;
  } catch {
    return null;
  }
}
