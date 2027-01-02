import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { it, before, after, mock } from "node:test";
import type { Server } from "node:http";
import type pg from "pg";
import express from "express";
import { db, pool } from "./db";
import { fixtureDb } from "./testUtils/fixtureDb";
import { loadCurrentUser, requirePasswordChosen } from "./auth";
import { registerRoutes } from "./routes/routes";
let client: pg.PoolClient,
  server: Server,
  base: string,
  staff: string,
  owner: string,
  other: string,
  community: string,
  pm: string,
  disabled: string;
const a = "/api/support",
  s = "/api/staff/support",
  mine = a + "/mine";
const ask = {
  subject: "My question",
  message: "<img onerror> private",
  page: "Schedule /app/schedule?token=never",
};
async function call(
  path: string,
  user = "",
  body?: object,
  status = 200,
  ip = "192.0.2.1",
) {
  const response = await fetch(base + path, {
    method: path.endsWith("/seen") ? "PUT" : body ? "POST" : "GET",
    headers: {
      "x-user": user,
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  assert.equal(response.status, status, `${path} ${raw.slice(0, 120)}`);
  if (path.startsWith(a) || path.startsWith("/api/notifications"))
    assert.doesNotMatch(
      raw,
      /STAFFONLY|never|contactUsername|internal|solvedBy/,
    );
  return JSON.parse(raw);
}
async function user(role: string, c: string | null = null) {
  return (
    await client.query(
      `insert into users(username,password,display_name,role,hoa_community_id) values($1,'fixture','Test',$2,$3) returning id`,
      [randomUUID(), role, c],
    )
  ).rows[0].id;
}
before(async () => {
  assert.notEqual(process.env.NODE_ENV, "production");
  client = await pool.connect();
  await client.query("begin");
  const migration = readFileSync(
    new URL("../../../lib/db/migrations/0035_support.sql", import.meta.url),
    "utf8",
  );
  await client.query("savepoint rerun");
  await client.query(migration);
  await client.query(migration);
  await client.query("rollback to rerun");
  // Isolate global quota, sequence and notification fanout from existing dev data.
  await client.query(
    `create temp table support_requests(like public.support_requests including defaults);create temp sequence test_numbers;alter table support_requests alter column number set default nextval('test_numbers');create temp table support_messages(like public.support_messages including defaults);create temp table notifications(like public.notifications including defaults)`,
  );
  mock.method(db, "transaction", fixtureDb(client).transaction);
  mock.method(pool, "query", client.query.bind(client));
  community = (
    await client.query(
      "insert into communities(name) values('Example') returning id",
    )
  ).rows[0].id;
  staff = await user("admin");
  owner = await user("hoa_admin", community);
  other = await user("hoa_member", community);
  pm = await user("property_manager");
  disabled = await user("admin");
  await client.query("update users set is_active=false where id=$1", [
    disabled,
  ]);
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = { userId: req.header("x-user") } as typeof req.session;
    next();
  });
  app.use(loadCurrentUser);
  app.use(requirePasswordChosen);
  server = await registerRoutes(app);
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
});
after(async () => {
  server?.close();
  mock.restoreAll();
  await client?.query("rollback");
  client?.release();
  await pool.end();
});
it("private lifecycle, ownership, notes, badges and in-app alerts", async () => {
  const { id } = await call(a, owner, ask);
  const thread = s + "/" + id,
    back = a + "/" + id + "/messages";
  const check = async (status: string) => {
    const r = (await call(mine, owner)).requests[0];
    assert.equal(r.status, status);
    assert.equal(r.communityId, community);
    assert.equal(r.page, "Schedule /app/schedule");
    return r;
  };
  assert.equal((await check("new")).messages[0].body, ask.message);
  assert.equal(
    (await call(s + "?communityId=" + community, staff)).counts.waitingOnUs,
    1,
  );
  assert.equal((await call(mine, other)).requests.length, 0);
  await call(back, other, { body: "no" }, 404);
  await call(a + "/" + id + "/seen", other, {}, 404);
  await call(thread, other, undefined, 403);
  const note = () =>
    call(thread + "/messages", staff, { body: "STAFFONLY", internal: true });
  await note();
  assert.equal((await check("working")).messages.length, 1);
  assert.equal((await call(thread, staff)).messages[1].internal, true);
  await call(thread + "/messages", staff, { body: "answer", internal: false });
  await note();
  assert.equal((await check("waiting")).unseen, true);
  assert.equal((await call(mine + "?countsOnly=1", owner)).unseen, 1);
  await call(a + "/" + id + "/seen", owner, {});
  assert.equal((await check("waiting")).unseen, false);
  await call(back, owner, { body: "again", internal: true });
  await check("new");
  await call(thread + "/solve", staff, { note: "STAFFONLY" });
  await note();
  await check("solved");
  assert.equal(
    (await call(s + "?status=solved&q=question", staff)).requests[0].id,
    id,
  );
  await call(back, owner, { body: "reopen" });
  await check("new");
  assert.equal(
    (
      await client.query(
        "select solved_at,solved_by from support_requests where id=$1",
        [id],
      )
    ).rows[0].solved_at,
    null,
  );
  const alerts = await call("/api/notifications", owner);
  assert.deepEqual(alerts.map((x: any) => x.type).sort(), [
    "support.reply",
    "support.solved",
  ]);
  const list = await call("/api/notifications", staff);
  assert.equal(list.length, 3);
  assert.ok(
    list.every(
      (x: any) =>
        x.type === "support.new" &&
        x.supportRequestId === id &&
        !x.relatedTaskId,
    ),
  );
  assert.doesNotMatch(JSON.stringify(list), /private|question/);
  assert.equal(
    (
      await client.query(
        "select count(*)::int n from notifications where recipient_user_id=$1",
        [disabled],
      )
    ).rows[0].n,
    0,
  );
  const home = await call("/api/staff/home", staff);
  assert.ok(
    home.attention
      .find((t: any) => t.community.id === community)
      .problems.some(
        (p: any) => p.color === "blue" && p.text === "1 support request",
      ),
  );
});
it("role gates, property scope, password gate, no-property badge and 10/hour", async () => {
  await call(mine, "", undefined, 401);
  await call(a, owner, { ...ask, communityId: "not-mine" }, 403);
  await call(a, pm, { ...ask, communityId: community }, 403);
  for (const role of [
    "admin",
    "map_creator",
    "client_admin",
    "commercial_viewer",
  ])
    await call(a, await user(role), ask, 403);
  for (const role of [
    "contractor",
    "contractor_manager",
    "property_manager",
    "hoa_member",
    "hoa_admin",
  ]) {
    const u = await user(role, community);
    await call(mine, u);
    await call(s, u, undefined, 403);
  }
  const forced = await user("hoa_admin", community);
  await client.query("update users set must_change_password=true where id=$1", [
    forced,
  ]);
  await call(mine, forced, undefined, 403);
  await call(a, pm, { ...ask, subject: "x".repeat(121) }, 400);
  await call(a, pm, { ...ask, message: " " }, 400);
  const { id } = await call(a, pm, ask);
  await call(s + "/" + id + "/messages", staff, {
    body: "ok",
    internal: false,
  });
  assert.equal((await call(mine, pm)).unseen, 1);
  assert.equal((await call("/api/notifications", pm)).length, 0);
  for (let i = 1; i < 10; i++) await call(a, pm, ask);
  await call(a, pm, ask, 429);
});
it("public responses do not reveal matches, traps or quotas; no sign-in replies", async () => {
  const name = async (id: string) =>
    (await client.query("select username from users where id=$1", [id])).rows[0]
      .username;
  const contact = {
    name: "Test",
    username: await name(owner),
    community: "Example",
    reach: "unverified",
    message: "Help",
  };
  const send = async (extra: object = {}, ip?: string) =>
    assert.deepEqual(
      await call(a + "/locked-out", "", { ...contact, ...extra }, 200, ip),
      {
        message:
          "Thanks. We'll call or email you using the details we already have on file.",
      },
    );
  await send();
  await send({ username: "unknown-xyz" });
  await send({ username: await name(disabled) });
  await send({ website: "spam" });
  await send({ name: "x".repeat(121) });
  await send();
  const tickets = async () =>
    (
      await client.query(
        "select id from support_requests where source='sign_in' order by number",
      )
    ).rows;
  const rows = await tickets();
  assert.equal(rows.length, 3);
  const url = s + "/" + rows[0].id;
  assert.equal((await call(url, staff)).matchId, owner);
  assert.equal((await call(s + "/" + rows[1].id, staff)).matchId, null);
  assert.equal((await call(s + "/" + rows[2].id, staff)).matchId, disabled);
  await call(url + "/messages", staff, { body: "no", internal: false }, 400);
  await call(url + "/messages", staff, { body: "STAFFONLY", internal: true });
  await call(url + "/solve", staff, {});
  await client.query(
    "insert into support_requests(subject,source) select 'Limit','sign_in' from generate_series(1,96)",
  );
  await send({}, "192.0.2.2");
  await send({}, "192.0.2.3");
  assert.equal((await tickets()).length, 100);
});

it("locked-out attempts do not consume or reset the login quota", async () => {
  const ip = "192.0.2.25";
  for (let i = 0; i < 10; i++) await call("/api/auth/login", "", {}, 400, ip);
  await call(a + "/locked-out", "", { website: "bot" }, 200, ip);
  const limit = await call("/api/auth/login", "", {}, 429, ip);
  assert.equal(limit.message, "Too many tries. Wait 15 minutes and try again.");
});
it("members may choose an accessible property but not another, and only see their own thread", async () => {
  const u = await user("contractor_manager");
  await client.query(
    "insert into community_members(community_id,user_id) values ($1,$2)",
    [community, u],
  );
  const { id } = await call(a, u, { ...ask, communityId: community });
  const list = await call(mine, u);
  assert.equal(list.requests.length, 1);
  assert.equal(list.requests[0].id, id);
  await call(a, u, { ...ask, communityId: "outside" }, 403);
  await call(s + "/" + id + "/messages", staff, { body: "STAFFONLY" }, 400);
  assert.equal(
    (await call(s + "?communityId=outside", staff)).requests.length,
    0,
  );
  await client.query(
    `insert into community_profiles(community_id,stage) values ($1,'paused') on conflict(community_id) do update set stage='paused'`,
    [community],
  );
  assert.equal(
    (await call("/api/staff/communities/" + community, staff)).problems.length,
    0,
  );
});
