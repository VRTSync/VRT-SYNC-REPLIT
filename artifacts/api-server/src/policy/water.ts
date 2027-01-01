import { isUnassignedHoa, type Actor } from "./actor";
import { canAccessCommunity } from "./community";

/** The Water page is for the community and its manager. Contractors never see it. */
export async function canReadWater(a: Actor, communityId: string): Promise<boolean> {
  return ["admin", "property_manager", "hoa_admin", "hoa_member"].includes(a.role)
    && !isUnassignedHoa(a) && await canAccessCommunity(a, communityId);
}
/** Entering bills is VRTSync's job, so no client has to. */
export const canEditWater = (a: Actor) => a.role === "admin";
export const canHaveWaterChecked = (a: Actor) => ["admin", "property_manager", "hoa_admin"].includes(a.role);
