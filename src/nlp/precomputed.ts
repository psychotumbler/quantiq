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
export async function loadPrecomputed<T>(
  fetcher: typeof fetch = fetch,
  timeoutMs = 4000,
  maxAgeMs = PRECOMPUTED_MAX_AGE_MS,
): Promise<T | null> {
  try {
    const res = await fetcher(PRECOMPUTED_URL, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return usablePrecomputed(data, Date.now(), maxAgeMs) ? (data as T) : null;
  } catch {
    return null;
  }
}

/** If a live sweep fails, a copy up to this old beats an error page (the page shows its age). */
export const FALLBACK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * A live sweep, or, when it fails, times out or comes back empty, an older
 * precomputed copy. Throws only when neither exists. On 5 Dec 2026 live sweeps
 * ran past Vercel's 60 s limit for an hour; once the copy passed 90 min old,
 * cold requests got a 504 instead of the 2-hour-old copy that was sitting there.
 */
export async function liveOrFallback<T extends Sweepish>(
  live: () => Promise<T>,
  loadOld: () => Promise<T | null>,
  deadlineMs: number,
): Promise<{ data: T; fallback: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    live().then((d) => ({ d, e: null as unknown }), (e: unknown) => ({ d: null, e })),
    new Promise<{ d: null; e: unknown }>((resolve) => {
      timer = setTimeout(() => resolve({ d: null, e: new Error("The news sweep did not finish in time.") }), deadlineMs);
    }),
  ]).finally(() => clearTimeout(timer));
  if (result.d && (result.d.stats?.uniqueHeadlines ?? 0) > 0) return { data: result.d, fallback: false };
  const old = await loadOld();
  if (old) return { data: old, fallback: true };
  if (result.d) return { data: result.d, fallback: false };
  throw result.e instanceof Error ? result.e : new Error("The news sweep failed.");
}
