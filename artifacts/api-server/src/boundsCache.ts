import * as storage from "./storage";

export type CommunityBounds = {
  bounds: [[number, number], [number, number]];
  center: [number, number];
} | null;

const BOUNDS_CACHE_TTL_MS = 10 * 60 * 1000;
const boundsCache = new Map<string, { value: CommunityBounds; expiresAt: number }>();

export function invalidateCommunityBoundsCache(communityId: string): void {
  boundsCache.delete(communityId);
}

export function clearCommunityBoundsCache(): void {
  boundsCache.clear();
}

export async function getCachedCommunityBounds(communityId: string): Promise<CommunityBounds> {
  const now = Date.now();
  const cached = boundsCache.get(communityId);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }
  const value = await storage.getCommunityBounds(communityId);
  boundsCache.set(communityId, { value, expiresAt: Date.now() + BOUNDS_CACHE_TTL_MS });
  return value;
}

/** Resolve bounds for many communities, computing uncached entries with bounded concurrency. */
export async function getCachedCommunityBoundsBatch(
  communityIds: string[],
  maxConcurrency = 4,
): Promise<Map<string, CommunityBounds>> {
  const result = new Map<string, CommunityBounds>();
  const now = Date.now();
  const missing: string[] = [];

  for (const id of communityIds) {
    const cached = boundsCache.get(id);
    if (cached && cached.expiresAt > now) {
      result.set(id, cached.value);
    } else {
      missing.push(id);
    }
  }

  if (missing.length === 0) {
    return result;
  }

  let cursor = 0;
  const workerCount = Math.min(Math.max(1, maxConcurrency), missing.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < missing.length) {
      const id = missing[cursor++];
      const value = await storage.getCommunityBounds(id);
      boundsCache.set(id, { value, expiresAt: Date.now() + BOUNDS_CACHE_TTL_MS });
      result.set(id, value);
    }
  });
  await Promise.all(workers);

  return result;
}
