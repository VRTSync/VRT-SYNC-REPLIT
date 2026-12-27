/* Half-typed work, kept in this browser tab so a refresh, Back or a sign-out doesn't lose it. */
const PREFIX = "synchub:draft:";
export type DraftKey = string | null;
/** The user is part of the key: someone else signing in on this tab never sees it. */
export const draftKey = (userId: string | undefined, ...parts: (string | null | undefined)[]): DraftKey =>
  userId ? PREFIX + [userId, ...parts.map((p) => p ?? "")].join(":") : null;
export function readDraft<T>(key: DraftKey): T | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null; // Private browsing, or an old shape.
  }
}
export function saveDraft(key: DraftKey, value: unknown) {
  if (!key) return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Private browsing */
  }
}
export function clearDraft(key: DraftKey) {
  if (!key) return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Private browsing */
  }
}
