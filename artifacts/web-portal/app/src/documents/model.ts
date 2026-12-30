import { useQuery } from "@tanstack/react-query";
import { api } from "../api";

export interface Folder {
  id: string;
  parentId: string | null;
  name: string;
}
export interface Doc {
  id: string;
  folderId: string | null;
  name: string;
  mime: string | null;
  size: number | null;
  addedOn: string;
  addedBy: string | null;
  /** Opens PDFs and pictures in the browser. Everything else downloads. */
  href: string;
}
export interface Drive {
  folders: Folder[];
  files: Doc[];
  canEdit: boolean;
}
export const MAX_MB = 50;
/** Offered when a property has nothing yet. */
export const STARTERS = ["Governing documents", "Insurance", "Contracts", "Budgets and financials", "Meeting minutes", "Plans and warranties"];

export type Kind = "pdf" | "picture" | "sheet" | "word" | "other";
export function kindOf(f: Pick<Doc, "mime" | "name">): Kind {
  const s = `${f.mime ?? ""} ${f.name.split(".").pop()}`.toLowerCase();
  if (s.includes("pdf")) return "pdf";
  if (/image\/|jpe?g|png|heic|webp/.test(s)) return "picture";
  if (/sheet|excel|csv|xls/.test(s)) return "sheet";
  if (/word|docx?$/.test(s)) return "word";
  return "other";
}
export const KIND_LABEL: Record<Kind, string> = { pdf: "PDF", picture: "Photo", sheet: "Sheet", word: "Word", other: "File" };
export const size = (n: number | null) =>
  !n ? "" : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1024 / 1024).toFixed(1).replace(/\.0$/, "") + " MB";
export const day = (iso: string) =>
  new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function pathTo(folders: Folder[], id: string | null): Folder[] {
  const path: Folder[] = [];
  for (let f = folders.find((x) => x.id === id); f && !path.includes(f); f = folders.find((x) => x.id === f!.parentId)) path.unshift(f);
  return path;
}
/** Files in a folder and in every folder inside it. */
export function countIn(d: Drive, id: string): number {
  return d.files.filter((f) => f.folderId === id).length + d.folders.filter((f) => f.parentId === id).reduce((n, f) => n + countIn(d, f.id), 0);
}
export function search(d: Drive, text: string) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  return { folders: d.folders.filter((f) => hit(f.name)), files: d.files.filter((f) => hit([f.name, ...pathTo(d.folders, f.folderId).map((x) => x.name)].join(" "))) };
}

export const useDrive = (communityId: string | null) =>
  useQuery({
    queryKey: ["documents", communityId],
    enabled: !!communityId,
    queryFn: ({ signal }) => api<Drive>("/api/app/documents?communityId=" + encodeURIComponent(communityId!), { signal }),
  });
/** How many files each property has, for "All properties". */
export const useCounts = (on: boolean) =>
  useQuery({
    queryKey: ["documents", "counts"],
    enabled: on,
    queryFn: ({ signal }) => api<{ counts: Record<string, number> }>("/api/app/documents/counts", { signal }),
  });

export async function send(file: File, communityId: string, folderId: string | null) {
  const { uploadURL } = await api<{ uploadURL: string }>("/api/objects/upload", { method: "POST" });
  const mime = file.type || "application/octet-stream";
  const put = await fetch(uploadURL, { method: "PUT", body: file, headers: { "Content-Type": mime } });
  if (!put.ok) throw new Error("It did not upload.");
  await api("/api/app/documents/files", { method: "POST", body: { communityId, folderId, name: file.name, url: uploadURL } });
}
