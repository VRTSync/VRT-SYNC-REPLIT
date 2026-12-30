import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";

export type PeopleRole = "hoa_admin" | "hoa_member";
export interface Person {
  id: string;
  name: string;
  /** What they sign in with. An email, except on some older accounts. */
  signIn: string;
  role: PeopleRole;
  communityId: string;
  isActive: boolean;
  /** Still on the temporary password. */
  waiting: boolean;
  lastActiveAt: string | null;
  you: boolean;
  canManage: boolean;
}
export interface Other {
  id: string;
  name: string;
  role: string;
  company: string | null;
  communityId: string;
}
export interface People {
  people: Person[];
  others: Other[];
  /** What this person may add and hand over. */
  canAdd: PeopleRole[];
  /** Board Member places on each property. There is always one HOA Admin. */
  boardLimits: Record<string, number>;
}
export const ROLE: Record<PeopleRole, { one: string; group: string; can: string }> = {
  hoa_admin: { one: "HOA Admin", group: "HOA Admin", can: "Speaks for the HOA. Sends requests, approves work and manages the board's sign-ins." },
  hoa_member: { one: "Board Member", group: "Board Members", can: "Sees everything on the property. Can't change anything." },
};
export const places = (d: People, communityId: string, role: PeopleRole) => (role === "hoa_admin" ? 1 : (d.boardLimits[communityId] ?? 0));
export function last(p: Person, now = Date.now()) {
  if (!p.isActive) return "Access is off";
  if (!p.lastActiveAt) return "Hasn't signed in yet";
  const days = Math.floor((now - new Date(p.lastActiveAt).getTime()) / 86400000);
  if (days < 1) return "Active today";
  if (days < 7) return days === 1 ? "Active yesterday" : `Active ${days} days ago`;
  return "Last active " + new Date(p.lastActiveAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
export const usePeople = (on: boolean, communityId: string | null) =>
  useQuery({
    queryKey: ["people", communityId],
    enabled: on,
    queryFn: ({ signal }) => api<People>("/api/app/people" + (communityId ? "?communityId=" + encodeURIComponent(communityId) : ""), { signal }),
  });
export function useSave(done: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, method, body }: { id?: string; method: "POST" | "PATCH"; body: object }) => api("/api/app/people" + (id ? "/" + encodeURIComponent(id) : ""), { method, body }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["people"] });
      done();
    },
  });
}
export const invite = (name: string, email: string, password: string, again = false) =>
  `Hi ${name.trim().split(/\s+/)[0]}, ${again ? "here is a new temporary password for VRTSync" : "you now have access to VRTSync"}.\n\nSign in: ${location.origin}/web/login\nEmail: ${email}\nTemporary password: ${password}\n\nYou will choose your own password when you sign in.`;
