/**
 * Files the monthly pipeline publishes to the repository's `data` branch
 * (.github/workflows/monthly-factors.yml): the factor portfolio's schedule and
 * the factor profile's percentile reference. Read over HTTPS, cached for an
 * hour, with the copy bundled at build time as the fallback - so the site
 * works even if GitHub is unreachable, just with older figures.
 */
const BASE = process.env.PUBLISHED_BASE_URL
  ?? "https://raw.githubusercontent.com/psychotumbler/quantiq/data/data/portfolio";
const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { at: number; value: Promise<unknown | null> }>();

export function getPublished<T>(file: string): Promise<T | null> {
  const hit = cache.get(file);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T | null>;
  const value = (async () => {
    try {
      const res = await fetch(`${BASE}/${file}`, { cache: "no-store", signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  })();
  cache.set(file, { at: Date.now(), value });
  value.then((v) => { if (v === null) cache.delete(file); });
  return value as Promise<T | null>;
}
