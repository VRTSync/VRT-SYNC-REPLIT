import { isStaff } from "./session";

const enc = encodeURIComponent;

export function taskHref(role: string, taskId: string, communityId: string | null | undefined): string | null {
  if (isStaff(role)) {
    if (!communityId) return null;
    return "/web/admin/community/" + enc(communityId) + "/tasks?task=" + enc(taskId);
  }
  return null;
}

export function assetHref(_role: string, communityId: string | null | undefined, itemId: string): string | null {
  if (!communityId || !itemId) return null;
  return `/app/map?community=${enc(communityId)}&item=${enc(itemId)}`;
}
