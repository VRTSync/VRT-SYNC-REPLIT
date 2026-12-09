export function storageGet(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
export function storageSet(key: string, value: string): boolean {
  try { window.localStorage.setItem(key, value); return true; } catch { return false; }
}
export function storageRemove(key: string): void {
  try { window.localStorage.removeItem(key); } catch { /* storage unavailable */ }
}
/** Same key the /web portal uses. */
export function communityKey(userId: string): string {
  return "vrtsync_community_" + userId;
}

const MAX_RECENT_PROPERTIES = 5;

export function recentPropertiesKey(userId: string): string {
  return "vrtsync_recent_properties_" + userId;
}

function readRawRecent(userId: string): string[] {
  const raw = storageGet(recentPropertiesKey(userId));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string" && x.length > 0);
  } catch {
    return [];
  }
}

/** Return up to 5 recent accessible property IDs, pruning any IDs no longer accessible. */
export function getRecentPropertyIds(userId: string, accessibleIds: Set<string>): string[] {
  const raw = readRawRecent(userId);
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const id of raw) {
    if (!accessibleIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
    if (kept.length >= MAX_RECENT_PROPERTIES) break;
  }
  if (kept.length !== raw.length) {
    storageSet(recentPropertiesKey(userId), JSON.stringify(kept));
  }
  return kept;
}

/** Record a property pick at the front of the user's recent list (max 5). */
export function recordRecentProperty(userId: string, propertyId: string): string[] {
  const next = [propertyId, ...readRawRecent(userId).filter((id) => id !== propertyId)].slice(0, MAX_RECENT_PROPERTIES);
  storageSet(recentPropertiesKey(userId), JSON.stringify(next));
  return next;
}
