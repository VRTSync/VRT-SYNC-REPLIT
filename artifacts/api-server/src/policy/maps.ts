import { isClientRole } from "../auth";
import { canAccessCommunity } from "./community";
import { canReadCommunitySchedule } from "./schedule";
import { canCreateHubItem, communityViewer } from "./synchub";
import { users, type Company } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import type { Actor } from "./actor";
import { canUseCommunityAssets } from "./assets";

/** Map payloads retain the same membership-only rule as asset reads. */
export function canUseCommunityMapData(actor: Actor, communityId: string): Promise<boolean> {
  return canUseCommunityAssets(actor, communityId);
}

export function canSeeInactiveAssetTypes(actor: Actor): boolean {
  return actor.role === "admin";
}

export function seesFullSearchIndex(actor: Actor): boolean {
  return actor.role === "admin";
}

export const managesMap = (a: Actor) => a.role === "admin";
export const mapAlertRecipients = () => and(eq(users.role, "admin"), eq(users.isActive, true));
export const seesMissingDetails = (a: Actor) => managesMap(a) || a.role === "contractor_manager";
/** Who may change the notes every printed map of a property carries. Others can still add their own to one print. */
export const canSavePrintNotes = async (a: Actor, id: string) =>
  (managesMap(a) || a.role === "property_manager" || a.role === "contractor_manager") &&
  (await canUseCommunityMapData(a, id));
export const canSuggestMap = async (a: Actor, id: string) =>
  !isClientRole(a.role) && (await canUseCommunityMapData(a, id));

// Called after the map read gate. SyncHub and schedule have separate scopes.
export async function mapCapabilities(a: Actor, id: string, company?: Company) {
  const viewer = communityViewer(a, await canAccessCommunity(a, id), company);
  return {
    createWork: !!viewer && canCreateHubItem(viewer),
    seeSchedule: await canReadCommunitySchedule(a, id),
    suggest: await canSuggestMap(a, id),
    review: managesMap(a),
    edit: managesMap(a),
    present: a.role !== "contractor",
  };
}
