import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { communities } from "@workspace/db";
import { db } from "./db";
import { invoicePage } from "./invoicePage";
import * as policy from "./policy";
import { PlaceError } from "./places";
import { reportServices } from "./scheduleStorage";
import { dayNumber, todayInDenver } from "./scheduleDates";
import { reportWork } from "./synchub/storage";

const query = z.object({ communityId: z.string().min(1).max(256), from: z.iso.date(), to: z.iso.date() });
/** Everything on the Reports page for one property. Each part comes from the page it lives on, so the numbers agree. */
export async function propertyReport(a: policy.Actor, input: unknown) {
  policy.assertCan(policy.canReadReports(a), "Access denied");
  const { communityId, from, to } = query.parse(input);
  policy.assertCan(!policy.isUnassignedHoa(a) && await policy.canAccessCommunity(a, communityId), "Access denied");
  if (from > to) throw new PlaceError(400, "The start date is after the end date.");
  if (dayNumber(to) - dayNumber(from) > 400) throw new PlaceError(400, "Choose a year or less.");
  const [community] = await db.select({ name: communities.name }).from(communities).where(eq(communities.id, communityId));
  if (!community) throw new PlaceError(404, "Property not found");
  const [work, services, bills] = await Promise.all([reportWork(a, communityId, from, to), reportServices(a, communityId, from, to), invoicePage(a, { communityId })]);
  return {
    today: todayInDenver(), community: community.name, ...work, services,
    invoices: bills.invoices.filter((i) => i.invoiceDate >= from && i.invoiceDate <= to),
  };
}
