import { useQuery } from "@tanstack/react-query";
import { api } from "../api";

export interface Contact {
  id: string;
  communityId: string;
  communityName?: string;
  name: string;
  title: string | null;
  company: string | null;
  phone: string | null;
  email: string | null;
  contactType: string;
  notes: string | null;
}
/** Saved value, the heading on the page, and the choice when adding. In the order people need them. */
export const TYPES: { key: string; heading: string; one: string }[] = [
  { key: "Emergency", heading: "Emergency", one: "Emergency" },
  { key: "HOA Board", heading: "HOA Board", one: "HOA Board" },
  { key: "Property Management", heading: "Property management", one: "Property management" },
  { key: "Contractor", heading: "Contractors", one: "Contractor" },
  { key: "Vendor", heading: "Vendors", one: "Vendor" },
  { key: "City/Municipality", heading: "City and utilities", one: "City or utility" },
  { key: "Other", heading: "Other", one: "Other" },
];
export const typeOf = (c: Contact) => TYPES.find((t) => t.key === c.contactType) ?? TYPES[TYPES.length - 1];
export const under = (c: Contact) => [c.title, c.company !== c.name && c.company].filter(Boolean).join(" · ");
export const initials = (name: string) =>
  name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() || "?";
/** Ten digits get the usual spacing. Anything else stays as it was typed. */
export function pretty(phone: string) {
  const m = phone.trim().match(/^(?:\+?1[\s.-]*)?\(?(\d{3})\)?[\s.-]*(\d{3})[\s.-]*(\d{4})(?:[\s,]*(?:ext\.?|x|#)\s*(\d+))?$/i);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}${m[4] ? " x" + m[4] : ""}` : phone.trim();
}
/** What the phone dials. Keeps an extension as a pause. */
export function dial(phone: string) {
  const [main, ext] = phone.split(/\s*(?:ext\.?|x|#)\s*(?=\d)/i);
  return "tel:" + main.replace(/[^\d+]/g, "") + (ext ? "," + ext.replace(/\D/g, "") : "");
}
export function matches(c: Contact, text: string) {
  const digits = text.replace(/\D/g, "");
  const all = [c.name, c.title, c.company, c.phone, c.email, c.notes, typeOf(c).one, typeOf(c).heading, c.communityName].join(" ").toLowerCase();
  return text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => all.includes(w)) || (digits.length > 2 && !/[a-z]/i.test(text) && (c.phone ?? "").replace(/\D/g, "").includes(digits));
}
export const useContacts = (on: boolean, communityId: string | null) =>
  useQuery({
    queryKey: ["contacts", communityId],
    enabled: on,
    queryFn: ({ signal }) => api<Contact[]>("/api/contacts" + (communityId ? "?communityId=" + encodeURIComponent(communityId) : ""), { signal }),
  });
