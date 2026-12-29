import type { Invoice } from "@workspace/db";

/** Rows from before the Invoices page only carry a service type. */
export const invoiceTitle = (i: Pick<Invoice, "title" | "serviceType">) => i.title || i.serviceType;
export function categoryOf(i: Pick<Invoice, "category" | "serviceType">): string {
  if (i.category) return i.category;
  const s = i.serviceType.toLowerCase();
  return /irrigat|water|valve/.test(s) ? "irrigation" : /tree/.test(s) ? "tree" : /snow|ice/.test(s) ? "snow" : "landscape";
}
