import { sql, and, eq, asc, desc, inArray } from "drizzle-orm";
import {
  supportRequests as r,
  supportMessages as m,
  users,
  communities,
} from "@workspace/db";
import type { SupportListParams, ContactInput } from "@workspace/api-zod";
import { db } from "../db";
import { canReplyToSupport, ownedSupport, supportStaffRole } from "../policy";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Ticket = typeof r.$inferSelect;
export class SupportError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const missing = () => new SupportError(404, "Request not found");
const clock = sql`clock_timestamp()`;
async function alert(tx: Tx, t: Ticket, event: "new" | "reply" | "solved") {
  if (!t.communityId || t.source !== "app") return;
  const title = {
    new: "New support request",
    reply: "Support replied",
    solved: "Support request solved",
  }[event];
  const recipients =
    event === "new"
      ? sql`role=${supportStaffRole} and is_active`
      : sql`id=${t.userId}`;
  await tx.execute(sql`insert into notifications(community_id,recipient_user_id,type,title,body,support_request_id)
 select ${t.communityId},id,${"support." + event},${title},${`View request #${t.number} in the web portal.`},${t.id} from users where ${recipients}`);
}
export async function createRequest(
  input: typeof r.$inferInsert,
  message: string,
) {
  return db.transaction(async (tx) => {
    // Serialize the quota check and insert across simultaneous requests and servers.
    const contact = input.source === "sign_in";
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${"support:" + (contact ? "public" : input.userId)}))`,
    );
    const quota = contact
      ? sql`source='sign_in' and created_at > now()-interval '24 hours'`
      : sql`user_id=${input.userId} and created_at > now()-interval '1 hour'`;
    const [usage] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(r)
      .where(quota);
    if (usage.n >= (contact ? 100 : 10))
      throw new SupportError(429, "Too many requests. Try again later.");
    const [ticket] = await tx.insert(r).values(input).returning();
    await tx.insert(m).values({
      requestId: ticket.id,
      body: message,
      authorUserId: ticket.userId,
      fromStaff: false,
    });
    await alert(tx, ticket, "new");
    return { id: ticket.id };
  });
}
export function contactRequest(c: ContactInput) {
  return createRequest(
    {
      source: "sign_in",
      subject: "Can't sign in",
      contactName: c.name.trim(),
      contactUsername: c.username.trim(),
      contactCommunity: c.community.trim(),
      contactReach: c.reach.trim(),
    },
    c.message.trim(),
  );
}
const fields = {
  id: r.id,
  number: r.number,
  subject: r.subject,
  status: r.status,
  createdAt: r.createdAt,
  communityId: r.communityId,
  page: r.page,
};
const post = { body: m.body, fromStaff: m.fromStaff, createdAt: m.createdAt };
const unseen = sql<boolean>`exists(select 1 from support_messages sm where sm.request_id=support_requests.id and sm.from_staff and not sm.internal and (support_requests.customer_seen_at is null or sm.created_at>support_requests.customer_seen_at))`;
export async function mine(user: string, countsOnly: boolean) {
  if (countsOnly) {
    const [count] = await db
      .select({ unseen: sql<number>`count(*)::int` })
      .from(r)
      .where(and(ownedSupport(user), unseen));
    return { ...count, requests: [] };
  }
  const rows = await db
    .select({ ...fields, unseen })
    .from(r)
    .where(ownedSupport(user))
    .orderBy(desc(r.updatedAt));
  const messages = await db
    .select({ ...post, requestId: m.requestId })
    .from(m)
    .innerJoin(r, eq(m.requestId, r.id))
    .where(and(ownedSupport(user), eq(m.internal, false)))
    .orderBy(asc(m.createdAt));
  const threads = new Map<string, typeof messages>();
  for (const post of messages) {
    const posts = threads.get(post.requestId) ?? [];
    posts.push(post);
    threads.set(post.requestId, posts);
  }
  return {
    unseen: rows.filter((t) => t.unseen).length,
    requests: rows.map((t) => ({
      ...t,
      messages: threads.get(t.id) ?? [],
    })),
  };
}
type Event = "seen" | "note" | "reply" | "solve" | "back";
export function change(id: string, user: string, event: Event, body?: string) {
  return db.transaction(async (tx) => {
    const customer = event === "seen" || event === "back";
    const [t] = await tx
      .select()
      .from(r)
      .where(and(eq(r.id, id), customer ? ownedSupport(user) : undefined))
      .for("update");
    if (!t) throw missing();
    if (event === "seen") {
      await tx.update(r).set({ customerSeenAt: clock }).where(eq(r.id, id));
      return { id };
    }
    if (event === "reply" && !canReplyToSupport(t))
      throw new SupportError(400, "An in-app reply can't reach this person.");
    if (event === "solve" && t.status === "solved") return { id };
    if (body)
      await tx.insert(m).values({
        requestId: id,
        authorUserId: user,
        fromStaff: !customer,
        internal: event === "note" || event === "solve",
        body,
        createdAt: clock,
      });
    const status =
      event === "back"
        ? "new"
        : event === "solve"
          ? "solved"
          : event === "reply"
            ? "waiting"
            : t.status === "new"
              ? "working"
              : t.status;
    const solved =
      event === "note"
        ? {}
        : event === "solve"
          ? { solvedAt: clock, solvedBy: user }
          : { solvedAt: null, solvedBy: null };
    await tx
      .update(r)
      .set({ status, updatedAt: clock, ...solved })
      .where(eq(r.id, id));
    if (event !== "note")
      await alert(
        tx,
        t,
        event === "back" ? "new" : event === "solve" ? "solved" : "reply",
      );
    return { id };
  });
}
const staffFields = {
  ...fields,
  source: r.source,
  updatedAt: r.updatedAt,
  person: sql<string | null>`coalesce(${users.displayName},${r.contactName})`,
  role: users.role,
  community: sql<
    string | null
  >`coalesce(${communities.name},${r.contactCommunity})`,
};
export async function queue({
  communityId,
  q,
  status,
  countsOnly,
}: SupportListParams) {
  const where = and(
    communityId ? eq(r.communityId, communityId) : undefined,
    q
      ? sql`strpos(lower(concat_ws(' ',${r.subject},${users.displayName},${users.username},${r.contactName},${r.contactUsername},${r.contactCommunity},${communities.name},'#'||${r.number})),lower(${q}))>0`
      : undefined,
  );
  const [counts] = await db
    .select({
      open: sql<number>`count(*) filter(where status!='solved')::int`,
      solved: sql<number>`count(*) filter(where status='solved')::int`,
      waitingOnUs: sql<number>`count(*) filter(where status in ('new','working'))::int`,
    })
    .from(r)
    .leftJoin(users, eq(users.id, r.userId))
    .leftJoin(communities, eq(communities.id, r.communityId))
    .where(where);
  const requests = countsOnly
    ? []
    : await db
        .select(staffFields)
        .from(r)
        .leftJoin(users, eq(users.id, r.userId))
        .leftJoin(communities, eq(communities.id, r.communityId))
        .where(
          and(
            where,
            status === "solved"
              ? eq(r.status, "solved")
              : inArray(r.status, ["new", "working", "waiting"]),
          ),
        )
        .orderBy(
          sql`case when status='new' then 1 when status='working' then 2 else 3 end`,
          asc(r.createdAt),
          asc(r.number),
        );
  return { counts, requests };
}
export async function detail(id: string) {
  const [ticket] = await db
    .select({
      ...staffFields,
      userId: r.userId,
      contactName: r.contactName,
      contactUsername: r.contactUsername,
      contactReach: r.contactReach,
      contactCommunity: r.contactCommunity,
    })
    .from(r)
    .leftJoin(users, eq(users.id, r.userId))
    .leftJoin(communities, eq(communities.id, r.communityId))
    .where(eq(r.id, id));
  if (!ticket) throw missing();
  const name = ticket.contactUsername;
  const matches = name
    ? await db
        .select({ id: users.id, name: users.displayName })
        .from(users)
        .where(
          name.includes("@")
            ? sql`lower(${users.username})=lower(${name})`
            : eq(users.username, name),
        )
        .limit(2)
    : [];
  const match = matches.length === 1 ? matches[0] : null;
  const messages = await db
    .select({ ...post, internal: m.internal, author: users.displayName })
    .from(m)
    .leftJoin(users, eq(users.id, m.authorUserId))
    .where(eq(m.requestId, id))
    .orderBy(asc(m.createdAt));
  return {
    ...ticket,
    matchId: match?.id ?? null,
    matchName: match?.name ?? null,
    messages,
  };
}
