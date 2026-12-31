import { isUnassignedHoa, type Actor } from "./actor";
import { canAccessCommunity } from "./community";

/** The Water page: everyone on a property except crews. */
export async function canReadWater(a: Actor, communityId: string): Promise<boolean> {
  return ["admin", "property_manager", "hoa_admin", "hoa_member", "contractor_manager"].includes(a.role)
    && !isUnassignedHoa(a) && await canAccessCommunity(a, communityId);
}
/** Entering bills is VRTSync's job, so no client has to. */
export const canEditWater = (a: Actor) => a.role === "admin";
/** What the community pays for water is between the community and its manager. Contractors see gallons. */
export const seesWaterCost = (a: Actor) => a.role !== "contractor_manager";
export const canHaveWaterChecked = (a: Actor) =>
  ["admin", "property_manager", "hoa_admin"].includes(a.role) || (a.role === "contractor_manager" && !!a.companyId);
/** Contractors open only the work orders their company is on. */
export const opensWaterWork = (a: Actor, companies: string[]) => a.role !== "contractor_manager" || (!!a.companyId && companies.includes(a.companyId));
