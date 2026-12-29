import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../api";

/** An invoice someone saved in VRTSync. The list is never a full set of a community's bills. */
export interface Invoice {
  id: string;
  communityId: string;
  communityName: string;
  contractor: string;
  category: string;
  /** What it was for. */
  title: string;
  invoiceDate: string;
  amount: number | null;
  note: string | null;
  pdf: { name: string; href: string } | null;
  /** The finished work order it came with. */
  work: { href: string; label: string } | null;
  /** Map items it was for. No items and not the whole property: staff still have to place it. */
  place: { items: { id: string; name: string }[]; whole: boolean };
  /** Waiting for VRTSync staff to put it on the map. */
  placing: boolean;
  canEdit: boolean;
}
export interface InvoiceList {
  today: string;
  invoices: Invoice[];
  canAdd: boolean;
  /** VRTSync staff can say where any of these were. */
  canPlace: boolean;
  /** Names to choose from. Only staff choose. */
  contractors: string[];
}

export const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: n % 1 ? 2 : 0 });
export const date = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", options);

export function filter(list: Invoice[], search: string, contractor: string) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((i) => {
    if (contractor && i.contractor !== contractor) return false;
    const text = [i.title, i.contractor, i.communityName, ...i.place.items.map((x) => x.name), i.work?.label, i.note, i.pdf?.name].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
export function months(list: Invoice[]) {
  const groups = new Map<string, Invoice[]>();
  for (const i of [...list].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate)))
    groups.set(i.invoiceDate.slice(0, 7), [...(groups.get(i.invoiceDate.slice(0, 7)) ?? []), i]);
  return [...groups].map(([key, items]) => ({ key, items, label: date(key + "-15", { month: "long", year: "numeric" }) }));
}

export const where = (i: Invoice) =>
  i.place.whole ? "Whole property" : i.place.items.length > 2 ? `${i.place.items[0].name} and ${i.place.items.length - 1} more` : i.place.items.map((x) => x.name).join(", ");

export const useInvoices = (communityId: string | null, ready: boolean) =>
  useQuery({
    queryKey: ["invoices", communityId ?? "all"],
    enabled: ready,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<InvoiceList>("/api/app/invoices" + (communityId ? "?communityId=" + encodeURIComponent(communityId) : ""), { signal }),
  });

export async function uploadPdf(file: File) {
  const { uploadURL } = await api<{ uploadURL: string }>("/api/objects/upload", { method: "POST" });
  const sent = await fetch(uploadURL, { method: "PUT", body: file, headers: { "Content-Type": "application/pdf" } });
  if (!sent.ok) throw new Error("The PDF did not upload. Try again.");
  return { url: uploadURL, name: file.name };
}
