import bcrypt from "bcryptjs";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { communities, communityMembers, companies, userActivity, users } from "@workspace/db";
import { db } from "./db";
import * as policy from "./policy";
import { removeAllPushTokens, revokeUserSessions } from "./storage";
import { companyUniqueConflict, normalizeEmailUsername, passwordProblem } from "./routes/userRules";

/** Who can sign in to a property, for its Property Managers and HOA Admin. Staff use the Users page. */
export class PeopleError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const HOA = ["hoa_admin", "hoa_member"] as const;
const name = z.string().transform((s) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim()).pipe(z.string().min(1).max(120));
const secret = z.string().max(200);
const adding = z.object({ communityId: z.string().min(1).max(256), role: z.enum(HOA), name, email: z.string().max(200), password: secret });
const changing = z.object({ name: name.optional(), email: z.string().max(200).optional(), password: secret.optional(), role: z.literal("hoa_admin").optional(), isActive: z.boolean().optional() })
  .strict().refine((d) => Object.keys(d).length > 0);

const TAKEN = "Someone already signs in with that email. Use Get help and VRTSync will sort it out.";
const manages = (a: policy.Actor) => policy.assertCan(policy.canManagePortalUsers(a), "Access denied");

export async function peoplePage(a: policy.Actor, communityId?: string) {
  manages(a);
  let ids: string[];
  if (communityId) {
    policy.assertCan((await policy.portalUserListAccess(a, communityId)) === "ok", "Access denied");
    ids = [communityId];
  } else if (a.hoaCommunityId) ids = [a.hoaCommunityId];
  else ids = (await db.select({ id: communityMembers.communityId }).from(communityMembers).where(eq(communityMembers.userId, a.id))).map((m) => m.id);
  const canAdd = HOA.filter((r) => policy.portalRoleAssignAccess(a, r) === "ok");
  if (!ids.length) return { people: [], others: [], canAdd, boardLimits: {} };
  const [rows, others, limits] = await Promise.all([
    db.select({ u: users, seen: userActivity.lastActiveAt }).from(users).leftJoin(userActivity, eq(userActivity.userId, users.id))
      .where(and(inArray(users.hoaCommunityId, ids), inArray(users.role, [...HOA]))).orderBy(asc(users.displayName)),
    db.select({ id: users.id, name: users.displayName, role: users.role, company: companies.name, communityId: communityMembers.communityId })
      .from(communityMembers).innerJoin(users, eq(users.id, communityMembers.userId)).leftJoin(companies, eq(companies.id, users.companyId))
      .where(and(inArray(communityMembers.communityId, ids), eq(users.isActive, true), inArray(users.role, ["property_manager", "contractor_manager", "contractor"])))
      .orderBy(asc(users.role), asc(users.displayName)),
    db.select({ id: communities.id, max: communities.boardMemberLimit }).from(communities).where(inArray(communities.id, ids)),
  ]);
  const people = await Promise.all(rows.map(async ({ u, seen }) => ({
    id: u.id, name: u.displayName, signIn: u.username, role: u.role, communityId: u.hoaCommunityId!, isActive: u.isActive,
    waiting: u.mustChangePassword, lastActiveAt: seen?.toISOString() ?? null, you: u.id === a.id,
    canManage: u.id !== a.id && (await policy.portalTargetAccess(a, u)) === "ok",
  })));
  return {
    people, canAdd, boardLimits: Object.fromEntries(limits.map((l) => [l.id, l.max])),
    others: others.map((o) => ({ ...o, company: policy.seesMemberCompanies(a) ? o.company : null })),
  };
}

/** Holds the property still, so two people can't take the last place at once. */
async function hold(tx: Tx, communityId: string) {
  const [row] = await tx.select({ id: communities.id, max: communities.boardMemberLimit }).from(communities).where(eq(communities.id, communityId)).for("update");
  if (!row) throw new PeopleError(404, "Property not found");
  return row;
}
async function room(tx: Tx, communityId: string, role: (typeof HOA)[number], except?: string) {
  const { max } = await hold(tx, communityId);
  const taken = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.hoaCommunityId, communityId), eq(users.role, role), eq(users.isActive, true), except ? ne(users.id, except) : undefined));
  if (role === "hoa_admin" && taken.length) throw new PeopleError(409, "This property already has an HOA Admin. Open a Board Member to hand it over.");
  if (role === "hoa_member" && taken.length >= max) throw new PeopleError(409, `This property already has ${max} Board Member${max === 1 ? "" : "s"}. Turn off access for one first, or ask VRTSync for more.`);
}
const emailOf = (raw: string) => {
  const email = normalizeEmailUsername(raw);
  if (!email) throw new PeopleError(400, "Enter their email address.");
  return email;
};
async function hashed(password: string, email: string) {
  const problem = passwordProblem(password, email);
  if (problem) throw new PeopleError(400, problem);
  return bcrypt.hash(password, 10);
}
async function free(tx: Tx, email: string, except?: string) {
  const [taken] = await tx.select({ id: users.id }).from(users).where(and(sql`lower(${users.username})=${email}`, except ? ne(users.id, except) : undefined)).limit(1);
  if (taken) throw new PeopleError(409, TAKEN);
}
const once = async <T>(work: Promise<T>) => {
  try {
    return await work;
  } catch (e) {
    if (companyUniqueConflict(e)) throw new PeopleError(409, TAKEN);
    throw e;
  }
};

export async function addPerson(a: policy.Actor, input: unknown) {
  manages(a);
  const d = adding.parse(input);
  policy.assertCan((await policy.portalCreateAccess(a, d.role, d.communityId)) === "ok", "Access denied");
  const email = emailOf(d.email), password = await hashed(d.password, email);
  return once(db.transaction(async (tx) => {
    await room(tx, d.communityId, d.role);
    await free(tx, email);
    const [row] = await tx.insert(users).values({ username: email, password, displayName: d.name, role: d.role, hoaCommunityId: d.communityId, mustChangePassword: true }).returning({ id: users.id });
    await tx.insert(communityMembers).values({ userId: row.id, communityId: d.communityId }).onConflictDoNothing();
    return row;
  }));
}

export async function changePerson(a: policy.Actor, id: string, input: unknown) {
  manages(a);
  if (id === a.id) throw new PeopleError(400, "Change your own details in Account settings.");
  const [target] = await db.select().from(users).where(eq(users.id, id));
  if (!target) throw new PeopleError(404, "That person was removed.");
  policy.assertCan((await policy.portalTargetAccess(a, target)) === "ok" && HOA.some((r) => r === target.role), "Access denied");
  const d = changing.parse(input);
  if (d.role) policy.assertCan(policy.portalRoleAssignAccess(a, d.role) === "ok", "Access denied");
  const email = d.email === undefined ? undefined : emailOf(d.email);
  const password = d.password === undefined ? undefined : await hashed(d.password, email ?? target.username);
  const communityId = target.hoaCommunityId!;
  const signedOut = await once(db.transaction(async (tx) => {
    await hold(tx, communityId);
    // Read again now that nobody else can change this property's people.
    const [now] = await tx.select().from(users).where(eq(users.id, id)).for("update");
    if (!now || now.hoaCommunityId !== communityId || now.role !== target.role) throw new PeopleError(409, "This person just changed. Close this and open them again.");
    if (email) await free(tx, email, id);
    const out = new Set<string>();
    if (d.role && now.role !== "hoa_admin") {
      if (!(d.isActive ?? now.isActive)) throw new PeopleError(400, "Turn their access on first.");
      // Handing over: whoever had it takes this person's place on the board.
      const before = await tx.update(users).set({ role: "hoa_member" })
        .where(and(eq(users.hoaCommunityId, communityId), eq(users.role, "hoa_admin"), eq(users.isActive, true))).returning({ id: users.id });
      before.forEach((b) => out.add(b.id));
      out.add(id);
    } else if (d.isActive && !now.isActive) await room(tx, communityId, now.role as (typeof HOA)[number], id);
    if (password || d.isActive === false) out.add(id);
    await tx.update(users).set({
      ...(d.name === undefined ? {} : { displayName: d.name }), ...(email ? { username: email } : {}), ...(d.role ? { role: d.role } : {}),
      ...(password ? { password, mustChangePassword: true } : {}), ...(d.isActive === undefined ? {} : { isActive: d.isActive }),
    }).where(eq(users.id, id));
    return [...out];
  }));
  for (const who of signedOut) await revokeUserSessions(who);
  if (d.isActive === false) await removeAllPushTokens(id);
  return { ok: true };
}
