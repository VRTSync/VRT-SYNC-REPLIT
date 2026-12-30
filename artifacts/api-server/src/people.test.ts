import assert from "node:assert/strict";
import { before, after, it, mock } from "node:test";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import express from "express";
import type pg from "pg";
import { db, pool } from "./db";
import { fixtureDb } from "./testUtils/fixtureDb";
import { loadCurrentUser } from "./auth";
import { registerRoutes } from "./routes/routes";

let client: pg.PoolClient, server: Server, base: string;
const home = randomUUID(), other = randomUUID(), company = randomUUID(), third = randomUUID();
const people: Record<string, string> = {};
const root = "/api/app/people", pw = "granite-cedar-elm-412";
const sql = (text: string, values: unknown[] = []) => client.query(text, values);
async function call(path: string, role: string, body?: object, status = 200, method = body ? "POST" : "GET") {
  const r = await fetch(base + path, { method, headers: { "x-user": people[role] ?? "", "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const text = await r.text();
  assert.equal(r.status, status, `${method} ${path} ${role} ${text.slice(0, 200)}`);
  return text && status !== 404 ? JSON.parse(text) : null;
}
const patch = (id: string, role: string, body: object, status = 200) => call(`${root}/${id}`, role, body, status, "PATCH");
const entry = (o: object = {}) => ({ communityId: home, role: "hoa_member", name: "Nora Quinn", email: randomUUID() + "@test.local", password: pw, ...o });
const row = async (id: string) => (await sql("select * from users where id=$1", [id])).rows[0];
const sessions = async (id: string) => Number((await sql("select count(*) n from user_sessions where sess->>'userId'=$1", [id])).rows[0].n);
const signIn = (id: string) => sql("insert into user_sessions(sid,sess,expire) values($1,$2,now()+interval '1 day')", [randomUUID(), JSON.stringify({ userId: id })]);

before(async () => {
  assert.notEqual(process.env.NODE_ENV, "production");
  client = await pool.connect();
  await sql("begin");
  await sql("create temp table user_sessions(sid text, sess json, expire timestamptz)");
  mock.method(db, "transaction", fixtureDb(client).transaction);
  mock.method(pool, "query", client.query.bind(client));
  await sql("insert into communities(id,name) values($1,'Home'),($2,'Other'),($3,'Third')", [home, other, third]);
  await sql("insert into companies(id,name,normalized_name,kind) values($1::varchar,'Grounds',$1::varchar,'contractor')", [company]);
  for (const [name, role, where] of [["admin", "admin"], ["pm", "property_manager", home], ["hoa", "hoa_admin", home], ["board", "hoa_member", home], ["crew", "contractor", home], ["am", "contractor_manager", home], ["outsider", "property_manager"], ["client", "client_admin"], ["away", "hoa_member", other], ["loose", "hoa_admin"]]) {
    const uid = (people[name!] = randomUUID());
    await sql("insert into users(id,username,password,display_name,role,hoa_community_id,company_id) values($1::varchar,$1::varchar,'test',$2,$3,$4,$5)", [uid, name, role, role!.startsWith("hoa") ? where ?? null : null, /^contractor/.test(role!) ? company : null]);
    if (where) await sql("insert into community_members(user_id,community_id) values($1,$2)", [uid, where]);
  }
  await sql("insert into community_members(user_id,community_id) values($1,$2)", [people.pm, third]);
  await sql("insert into user_activity(user_id,last_active_at) values($1,now())", [people.board]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: req.header("x-user") } as typeof req.session; next(); });
  app.use(loadCurrentUser);
  server = await registerRoutes(app);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
});
after(async () => {
  server?.close();
  mock.restoreAll();
  await client?.query("rollback");
  client?.release();
  await pool.end();
});

it("1. Property Managers and HOA Admins see their own people. Nobody else has the list", async () => {
  const p = await call(root, "pm");
  assert.deepEqual(p.people.map((x: { name: string; canManage: boolean }) => [x.name, x.canManage]), [["board", true], ["hoa", true]]);
  assert.deepEqual(p.canAdd, ["hoa_admin", "hoa_member"]);
  assert.deepEqual(p.boardLimits, { [home]: 4, [third]: 4 });
  assert.ok(p.people.find((x: { name: string }) => x.name === "board").lastActiveAt);
  assert.deepEqual(p.others.filter((o: { communityId: string }) => o.communityId === home).map((o: { name: string; company: string | null }) => [o.name, o.company]).sort(), [["am", "Grounds"], ["crew", "Grounds"], ["pm", null]]);
  const h = await call(root, "hoa");
  assert.deepEqual(h.people.map((x: { name: string; canManage: boolean; you: boolean }) => [x.name, x.canManage, x.you]), [["board", true, false], ["hoa", false, true]]);
  assert.deepEqual(h.canAdd, ["hoa_member"]);
  assert.ok(h.others.every((o: { company: null }) => o.company === null), "HOA Admins don't see which company someone is with");
  assert.doesNotMatch(JSON.stringify(p), /password"|\$2[aby]\$/);
  for (const role of ["admin", "board", "crew", "am", "client", "loose"]) {
    await call(`${root}?communityId=${home}`, role, undefined, 403);
    await call(root, role, entry(), 403);
    await patch(people.away, role, { name: "No" }, 403);
  }
  for (const role of ["pm", "hoa", "outsider"]) await call(`${root}?communityId=${role === "outsider" ? home : other}`, role, undefined, 403);
  await call(root, "", undefined, 401);
  assert.deepEqual((await call(root, "outsider")).people, []);
});

it("2. Adding someone: their own sign-in, a temporary password, and only the right roles", async () => {
  const email = "Nora." + randomUUID().slice(0, 8) + "@Test.Local";
  const { id } = await call(root, "hoa", entry({ email, name: "  Nora\nQuinn " }), 201);
  const u = await row(id);
  assert.deepEqual([u.username, u.display_name, u.role, u.hoa_community_id, u.must_change_password, u.is_active], [email.toLowerCase(), "Nora Quinn", "hoa_member", home, true, true]);
  assert.ok(await bcrypt.compare(pw, u.password));
  assert.equal((await sql("select 1 from community_members where user_id=$1 and community_id=$2", [id, home])).rowCount, 1);
  assert.match((await call(root, "pm", entry({ email: email.toUpperCase() }), 409)).error, /already signs in/);
  await call(root, "hoa", entry({ role: "hoa_admin" }), 403);
  await call(root, "hoa", entry({ communityId: other }), 403);
  await call(root, "pm", entry({ communityId: other }), 403);
  for (const role of ["admin", "property_manager", "contractor"]) await call(root, "pm", entry({ role }), 400);
  assert.match((await call(root, "pm", entry({ email: "nope" }), 400)).error, /email/);
  assert.match((await call(root, "pm", entry({ password: "short" }), 400)).error, /12 characters/);
  await patch(id, "hoa", { isActive: false });
});

it("3. One HOA Admin and four Board Members, and turned off people don't use a place", async () => {
  assert.match((await call(root, "pm", entry({ role: "hoa_admin" }), 409)).error, /already has an HOA Admin/);
  const added: string[] = [];
  for (let n = 0; n < 3; n++) added.push((await call(root, "pm", entry(), 201)).id);
  assert.match((await call(root, "hoa", entry(), 409)).error, /already has 4 Board Members/);
  await patch(added[0], "hoa", { isActive: false });
  const { id } = await call(root, "hoa", entry(), 201);
  assert.match((await patch(added[0], "hoa", { isActive: true }, 409)).error, /4 Board Members/);
  // The same rule on the route the staff page uses.
  assert.match((await call(`/api/users/${added[0]}/status`, "pm", { isActive: true }, 400, "PUT")).error, /limit: 4/);
  assert.match((await call(`/api/users/${added[0]}/status`, "admin", { isActive: true }, 400, "PUT")).error, /limit: 4/);
  await sql("insert into community_profiles(community_id,stage) values($1,'live') on conflict do nothing", [home]);
  await call(`/api/staff/communities/${home}`, "pm", { boardMemberLimit: 9 }, 403, "PATCH");
  for (const bad of [0, 51, 2.5]) await call(`/api/staff/communities/${home}`, "admin", { boardMemberLimit: bad }, 400, "PATCH");
  await call(`/api/staff/communities/${home}`, "admin", { boardMemberLimit: 5 }, 200, "PATCH");
  assert.equal((await call(root, "hoa")).boardLimits[home], 5);
  await patch(added[0], "hoa", { isActive: true });
  await call(root, "hoa", entry(), 409);
  await call(`/api/staff/communities/${home}`, "admin", { boardMemberLimit: 4 }, 200, "PATCH");
  assert.equal((await call(root, "hoa")).people.filter((p: { role: string; isActive: boolean }) => p.role === "hoa_member" && p.isActive).length, 5, "lowering it turns nobody off");
  for (const x of [...added, id]) await patch(x, "pm", { isActive: false });
});

it("4. Handing over the HOA Admin is one step, and only a Property Manager can do it", async () => {
  await patch(people.board, "hoa", { role: "hoa_admin" }, 403);
  await signIn(people.hoa), await signIn(people.board);
  await patch(people.board, "pm", { role: "hoa_admin" });
  assert.deepEqual([(await row(people.board)).role, (await row(people.hoa)).role], ["hoa_admin", "hoa_member"]);
  assert.deepEqual([await sessions(people.board), await sessions(people.hoa)], [0, 0]);
  await call(root, "hoa", undefined, 403);
  await patch(people.hoa, "pm", { role: "hoa_member" }, 400);
  await patch(people.hoa, "pm", { role: "hoa_admin" });
  assert.equal((await sql("select count(*)::int n from users where hoa_community_id=$1 and role='hoa_admin' and is_active", [home])).rows[0].n, 1);
  // Someone who left can't come back as a second HOA Admin.
  await patch(people.hoa, "pm", { isActive: false });
  await patch(people.board, "pm", { role: "hoa_admin" });
  assert.match((await patch(people.hoa, "pm", { isActive: true }, 409)).error, /already has an HOA Admin/);
  await patch(people.hoa, "pm", { role: "hoa_admin", isActive: true }, 409);
  await patch(people.board, "pm", { isActive: false });
  await patch(people.hoa, "pm", { isActive: true });
  await sql("update users set role='hoa_member', is_active=true where id=$1", [people.board]);
});

it("5. A new temporary password and a new email", async () => {
  await signIn(people.board);
  await patch(people.board, "hoa", { password: "short" }, 400);
  assert.equal(await sessions(people.board), 1);
  await patch(people.board, "hoa", { password: pw });
  const u = await row(people.board);
  assert.ok(u.must_change_password && (await bcrypt.compare(pw, u.password)));
  assert.equal(await sessions(people.board), 0);
  await signIn(people.board);
  const email = randomUUID() + "@test.local";
  await patch(people.board, "hoa", { name: "Board Two", email: email.toUpperCase() });
  assert.deepEqual([(await row(people.board)).username, (await row(people.board)).display_name], [email, "Board Two"]);
  assert.equal(await sessions(people.board), 1, "a new email signs nobody out");
  await patch(people.hoa, "pm", { email }, 409);
  await patch(people.hoa, "pm", { password: pw });
  await patch(people.hoa, "hoa", { name: "Me" }, 400);
  await patch(people.hoa, "board", { name: "No" }, 403);
  for (const id of [people.away, people.crew, people.pm, people.admin]) await patch(id, "hoa", { password: pw }, 403);
  for (const id of [people.away, people.crew, people.am, people.admin]) await patch(id, "pm", { password: pw }, 403);
  await patch(randomUUID(), "pm", { name: "No" }, 404);
  await patch(people.board, "pm", {}, 400);
  await patch(people.board, "pm", { hoaCommunityId: other }, 400);
});

it("6. Turning access off signs them out and drops their phone alerts. The old API is gone", async () => {
  await signIn(people.board);
  await sql("insert into push_tokens(user_id,token,platform) values($1,$2,'ios')", [people.board, randomUUID()]);
  await patch(people.board, "hoa", { isActive: false });
  assert.equal(await sessions(people.board), 0);
  assert.equal((await sql("select 1 from push_tokens where user_id=$1", [people.board])).rowCount, 0);
  assert.equal((await row(people.board)).hoa_community_id, home, "they can be turned back on");
  await patch(people.board, "hoa", { isActive: true });
  await call("/api/portal/users", "pm", entry(), 404);
  await call(`/api/portal/users/${people.board}`, "pm", undefined, 404, "DELETE");
});
