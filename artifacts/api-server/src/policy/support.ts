import { and, eq } from "drizzle-orm";
import { supportRequests, type User } from "@workspace/db";
import { assertCan } from "./actor";
import { canAccessCommunity } from "./community";
import { isHoaRole } from "../auth";

export function canAskSupport(u: User) {
  return (
    u.isActive &&
    [
      "hoa_admin",
      "hoa_member",
      "property_manager",
      "contractor_manager",
      "contractor",
    ].includes(u.role)
  );
}
export async function supportCommunity(u: User, id?: string | null) {
  if (isHoaRole(u.role)) {
    assertCan(
      !!u.hoaCommunityId && (id == null || id === u.hoaCommunityId),
      "Assigned community required",
    );
    return u.hoaCommunityId;
  }
  assertCan(
    id == null || (await canAccessCommunity(u, id)),
    "Community unavailable",
  );
  return id ?? null;
}
export const supportStaffRole = "admin";
export function canReplyToSupport(r: {
  source: string;
  userId: string | null;
}) {
  return r.source === "app" && !!r.userId;
}

// Apply in SQL for both reads and row locks. A sign-in match never grants ownership.
export const ownedSupport = (userId: string) =>
  and(eq(supportRequests.userId, userId), eq(supportRequests.source, "app"));
