import type { Kind, Category } from "../model";
import type { PendingPhoto } from "../../schedule/api";
export type Pin = { lat: number; lng: number };
export type Draft = {
  asset?: { id: string; name: string };
  type: Kind;
  category: Category | "";
  title: string;
  description: string;
  locationText: string;
  location: Pin | null;
  routeTo: string;
  safety: boolean;
  requireCompletionPhoto: boolean;
  price: string;
  photos: PendingPhoto[];
  pdf: PendingPhoto | null;
};
export function cents(raw: string) {
  const value = raw.trim().replace(/^\$\s*/, "");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?$/.test(value)) return 0;
  return Math.round(Number(value.replaceAll(",", "")) * 100);
}
export function validate(d: Draft, property: string, priced: boolean, needChoice: boolean, canPin: boolean) {
  const errors: Record<string, string> = {};
  if (!property) errors.property = "Property";
  if (!d.category) errors.category = "Category";
  if (needChoice && d.routeTo === "auto") errors.contractor = "Contractor";
  if (!d.title.trim() || d.title.length > 120) errors.title = "Title (1 to 120 characters)";
  if (d.description.length > 2000) errors.description = "Description (up to 2,000 characters)";
  const n = d.locationText.trim().length;
  if (!d.asset && !n && (!canPin || !d.location))
    errors.where = canPin ? "Where (a pin or a description)" : "Where (a description)";
  else if (d.asset?.name !== d.locationText && n && (n < 3 || n > 200))
    errors.where = "Describe the spot in 3 to 200 characters";
  if (d.photos.length > 10 || d.photos.some((p) => !p.file.type.startsWith("image/")))
    errors.photos = "Choose up to 10 images";
  if (priced) {
    const amount = cents(d.price);
    if (amount < 100 || amount > 10000000) errors.price = "Price ($1 to $100,000, up to two decimal places)";
    if (d.pdf && (d.pdf.file.type !== "application/pdf" || d.pdf.file.size > 20 * 1024 * 1024))
      errors.pdf = "Choose one PDF up to 20 MB";
  }
  return errors;
}
