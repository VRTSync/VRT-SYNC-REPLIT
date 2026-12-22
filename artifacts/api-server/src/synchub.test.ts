import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import pg from "pg";

const migration = readFileSync(new URL("../../../lib/db/migrations/0031_synchub.sql", import.meta.url), "utf8");

describe("SyncHub migration 0031", () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  let client: pg.PoolClient;
  const query = (sql: string, params?: string[]) => client.query(sql, params);
  before(async () => {
    client = await pool.connect();
    // DDL and fixtures roll back together. Never advance the application's sequence.
    const schema = `hub_test_${randomUUID().replaceAll("-", "")}`;
    await query(`BEGIN; CREATE SCHEMA ${schema}; SET LOCAL search_path TO ${schema};
      CREATE TABLE communities (id varchar PRIMARY KEY);
      CREATE TABLE companies (id varchar PRIMARY KEY);
      CREATE TABLE contracts (id varchar PRIMARY KEY);
      CREATE TABLE users (id varchar PRIMARY KEY);
      CREATE TABLE notifications (id varchar PRIMARY KEY);
      CREATE TYPE service_category AS ENUM ('landscape','irrigation','tree','snow');
      INSERT INTO communities VALUES ('property'); INSERT INTO users VALUES ('author');
      INSERT INTO companies VALUES ('company');`);
    await query(migration);
    await query(migration);
  });
  after(async () => {
    if (client) {
      await query("ROLLBACK");
      client.release();
    }
    await pool.end();
  });
  async function refused(sql: string, code: string, params?: string[]) {
    await query("SAVEPOINT invalid");
    try {
      await assert.rejects(query(sql, params), { code });
    } finally {
      await query("ROLLBACK TO invalid; RELEASE invalid");
    }
  }
  const insert = `INSERT INTO hub_items (community_id, type, category, title, created_side, created_by, status)
    VALUES ('property', $1, 'tree', 'Prune', 'hoa', 'author', $2) RETURNING *`;
  const newItem = async () => (await query(insert, ["service_request", "needs_routing"])).rows[0];
  it("runs twice and installs nine tables and seven new enums", async () => {
    assert.equal(
      (await query(`SELECT * FROM pg_tables WHERE schemaname=current_schema() AND tablename LIKE 'hub_%'`))
        .rowCount,
      9,
    );
    assert.equal(
      (
        await query(
          `SELECT * FROM pg_type WHERE typnamespace=current_schema()::regnamespace AND typtype='e' AND typname LIKE 'hub_%'`,
        )
      ).rowCount,
      7,
    );
  });
  it("defaults existing rows and prevents a negative approval limit", async () => {
    assert.deepEqual(
      (await query("SELECT approval_limit_cents, crew_features FROM communities CROSS JOIN companies")).rows,
      [{ approval_limit_cents: 50000, crew_features: false }],
    );
    await refused("UPDATE communities SET approval_limit_cents=-1", "23514");
  });
  it("numbers unrouted items from 1001 and keeps numbering on replay", async () => {
    const first = await newItem();
    assert.equal(first.number, 1001);
    assert.equal(first.require_completion_photo, true);
    await query(migration);
    assert.equal((await newItem()).number, 1002);
  });
  it("requires a routed contractor, rejects projects and negative prices", async () => {
    await refused(insert, "23514", ["service_request", "submitted"]);
    await refused(insert, "23514", ["project", "needs_routing"]);
    const { id } = await newItem();
    await refused("UPDATE hub_items SET price_cents=-1 WHERE id=$1", "23514", [id]);
    await query("UPDATE hub_items SET contractor_company_id='company',status='submitted' WHERE id=$1", [id]);
  });
  const message = `INSERT INTO hub_messages (item_id,author_user_id,body,lane,lane_company_id,client_key)
    VALUES ($1,'author','hello',$2,NULLIF($3,''),'retry') RETURNING id`;
  it("enforces lane scope and message retry uniqueness", async () => {
    const { id } = await newItem();
    await refused(message, "23514", [id, "company", ""]);
    await refused(message, "23514", [id, "everyone", "company"]);
    await query(message, [id, "company", "company"]);
    await refused(message, "23505", [id, "company", "company"]);
  });
  it("refuses direct edits and deletes of history", async () => {
    const { id } = await newItem();
    await query("INSERT INTO hub_events (item_id,kind) VALUES ($1,'sent')", [id]);
    await refused("UPDATE hub_events SET kind='other' WHERE item_id=$1", "P0001", [id]);
    await refused("DELETE FROM hub_events WHERE item_id=$1", "P0001", [id]);
    assert.deepEqual((await query("SELECT kind FROM hub_events WHERE item_id=$1", [id])).rows, [{ kind: "sent" }]);
  });
  it("cascades item deletion to history, files, messages and reads", async () => {
    const { id } = await newItem();
    await query("INSERT INTO hub_events (item_id,kind) VALUES ($1,'sent')", [id]);
    const msg = (await query(message, [id, "everyone", ""])).rows[0];
    const file = `INSERT INTO hub_files (item_id,message_id,kind,object_path,content_type,uploaded_by,idempotency_key)
      VALUES ($1,$2,'message_photo','photo','image/jpeg','author','retry')`;
    await query(file, [id, msg.id]);
    await refused(file, "23505", [id, msg.id]);
    await query("INSERT INTO hub_reads VALUES ('author',$1,'everyone',now())", [id]);
    await query("DELETE FROM hub_items WHERE id=$1", [id]);
    for (const table of ["hub_events", "hub_messages", "hub_files", "hub_reads"]) {
      assert.equal((await query(`SELECT 1 FROM ${table} WHERE item_id=$1`, [id])).rowCount, 0, table);
    }
  });
});

import { beforeEach, afterEach } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Server } from "node:http";
import express from "express";
import { build } from "esbuild";
import { drizzle } from "drizzle-orm/node-postgres";

describe("SyncHub property reads", () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  let client: pg.PoolClient, server: Server, base: string, bundle: string;
  let queries: { sql: string; params: unknown[] }[];
  const run = (sql: string, params: unknown[] = []) => client.query(sql, params);
  const list = "/communities/home/items",
    item = "/items/a";
  async function api(user: string, path = item, status = 200, body?: object) {
    const res = await fetch(base + path, {
      headers: { "x-user": user, "content-type": "application/json" },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as any;
    assert.equal(res.status, status, `${user} ${path} ${JSON.stringify(json).slice(0, 150)}`);
    return json;
  }
  before(async () => {
    const built = await build({
      stdin: {
        contents: `import {registerSyncHubRoutes} from './routes/synchub';
 import {loadCurrentUser,enforceOrgScoping,enforceHoaScoping} from './auth';
 export function setup(app){app.use(loadCurrentUser,enforceHoaScoping,enforceOrgScoping);registerSyncHubRoutes(app)}`,
        resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        loader: "ts",
      },
      bundle: true,
      write: false,
      platform: "node",
      format: "cjs",
      packages: "external",
      plugins: [
        {
          name: "hub-fixtures",
          setup(b) {
            b.onResolve({ filter: /^@workspace\/db$/ }, () => ({
              path: fileURLToPath(new URL("../../../lib/db/src/schema/schema.ts", import.meta.url)),
            }));
            b.onResolve({ filter: /^\.\.?\/db$/ }, () => ({ path: "db", namespace: "fixture" }));
            b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
              contents: "export const db=__db; export const pool=__pool;",
            }));
          },
        },
      ],
    });
    bundle = built.outputFiles[0].text;
  });
  beforeEach(async () => {
    client = await pool.connect();
    queries = [];
    await run("BEGIN");
    // Temporary copies preserve indexes, without touching real rows or sequence numbers.
    for (const table of [
      "communities",
      "users",
      "companies",
      "community_members",
      "organizations",
      "hub_items",
      "hub_item_companies",
      "hub_messages",
      "hub_reads",
      "hub_events",
      "hub_overrides",
      "hub_files",
      "hub_banner_seen",
    ])
      await run(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL) ON COMMIT DROP`);
    await run(`INSERT INTO communities(id,name) VALUES ('home','Villas'),('away','Other');
 INSERT INTO companies(id,name,normalized_name,kind,crew_features) VALUES ('hp','High Plains','hp','contractor',true),('other','Other','other','contractor',true),('west','Westwind','west','management_company',false);
 INSERT INTO users(id,username,password,display_name,role,company_id,hoa_community_id,organization_id)
 SELECT id,id,'-',id,role::user_role,company,hoa,org FROM (VALUES
 ('staff','admin',null,null,null),('pm','property_manager','west',null,null),('hoa','hoa_admin',null,'home',null),('board','hoa_member',null,'home',null),('am','contractor_manager','hp',null,null),('outsider','contractor_manager','hp',null,null),('crew','contractor','hp',null,null),('othercrew','contractor','hp',null,null),('map','map_creator',null,null,null),('commercial','client_admin',null,null,'org'),('viewer','commercial_viewer',null,null,'org')) AS f(id,role,company,hoa,org);
 INSERT INTO community_members(user_id,community_id) SELECT id,'home' FROM users WHERE id IN ('pm','crew','am','othercrew');
 INSERT INTO hub_items(id,number,community_id,type,category,title,description,location_text,created_side,created_by,status,contractor_company_id,crew_user_id,price_cents)
 VALUES ('a',1052,'home','extra_work','tree','Limb','Dangerous branch','East Gate','hoa','hoa','approved','hp','crew',48000),('b',1053,'home','service_request','snow','Shovel',null,null,'hoa','hoa','submitted','other',null,null),('c',1054,'home','service_request','landscape','Water',null,null,'hoa','hoa','needs_routing',null,null,null),('d',1055,'away','service_request','snow','Other property',null,null,'hoa','hoa','submitted','hp',null,null);
 INSERT INTO hub_item_companies(item_id,company_id) VALUES ('a','hp'),('b','other'),('d','hp');`);
    const database = drizzle(client, {
      logger: {
        logQuery(sql, params) {
          queries.push({ sql, params });
        },
      },
    });
    // Keep nested route transactions inside this test's rollback boundary.
    database.transaction = (async (fn: any) => {
      await run("SAVEPOINT hub");
      try {
        return await fn(database);
      } catch (e) {
        await run("ROLLBACK TO hub");
        throw e;
      } finally {
        await run("RELEASE hub");
      }
    }) as typeof database.transaction;
    const mod = { exports: {} as any };
    new Function("require", "module", "exports", "__db", "__pool", bundle)(
      createRequire(import.meta.url),
      mod,
      mod.exports,
      database,
      client,
    );
    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.session = { userId: req.headers["x-user"] };
      req.log = {
        error: ({ err }: any) => process.stderr.write(String(err?.stack) + " " + String(err?.cause) + "\n"),
      };
      next();
    });
    mod.exports.setup(app);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.on("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}/api/synchub`;
  });
  afterEach(async () => {
    server?.close();
    await run("ROLLBACK");
    client.release();
  });
  after(async () => {
    await pool.end();
  });
  it("scopes all list roles and hides inaccessible items even with a supplied property", async () => {
    for (const user of ["staff", "pm", "hoa", "board", "am", "crew", "othercrew"]) {
      const data = await api(user, list + "?filter=open");
      assert.deepEqual(
        data.items.map((x: any) => x.id).sort(),
        user === "othercrew" ? [] : ["am", "crew"].includes(user) ? ["a"] : ["a", "b", "c"],
      );
      assert.equal(data.viewer.canCreate, ["staff", "pm", "hoa", "am"].includes(user));
    }
    for (const u of ["commercial", "viewer", "map", "outsider"]) await api(u, list, 403);
    await api("", list, 401);
    await api("am", "/items/b", 404);
    await api("pm", "/items/d?communityId=home", 404);
    await api("hoa", "/items/d/history", 404);
    await api("staff", "/items/missing", 404);
  });
  it("shows crews only their tagged instructions and no finances or history", async () => {
    await run(`INSERT INTO hub_messages(item_id,lane,lane_company_id,author_user_id,body,crew_visible,deleted_at,client_key) VALUES
 ('a','company','hp','am','go',true,null,'1'),('a','company','hp','am','private',false,null,'2'),('a','company','hp','am','deleted',true,now(),'3'),('a','company','other','am','other',true,null,'4')`);
    const x = await api("crew");
    for (const k of ["price", "screening", "approval", "override", "lanes"]) assert(!(k in x));
    assert.equal(x.crew.isYou, true);
    assert.deepEqual(
      x.instructions.map((m: any) => m.body),
      ["go"],
    );
    assert(!JSON.stringify(x).includes("$480"));
    await api("crew", item + "/history", 403);
    await api("crew", item + "/read", 403, { laneKey: "everyone" });
    await api("othercrew", item, 404);
    await run("UPDATE companies SET crew_features=false WHERE id='hp'");
    const empty = await api("crew", list);
    assert(empty.crewFeaturesOff);
    assert.deepEqual(empty.items, []);
    await api("crew", item, 404);
  });
  it("limits a former contractor to the move and cuts off removed members", async () => {
    await run(`UPDATE hub_items SET contractor_company_id='other',crew_user_id=null,price_cents=99999 WHERE id='a';
 UPDATE hub_item_companies SET removed_at=now() WHERE item_id='a';
 INSERT INTO hub_events(id,item_id,kind,data,at) VALUES('first','a','sent','{}',now()-interval '1 day'),('move','a','rerouted','{"fromCompanyId":"hp","toCompanyId":"other","afterAcceptance":true,"reason":"change"}',now()+interval '1 ms'),('later','a','price_sent','{"cents":99999}',now()+interval '1 day');
 INSERT INTO hub_messages(item_id,lane,lane_company_id,author_user_id,body,client_key,created_at) VALUES ('a','company','hp','staff','later','1',now()+interval '1 day')`);
    const x = await api("am");
    assert.equal(x.former.toCompany, "Other");
    assert.equal(x.price, null);
    assert.equal(x.needsMe.needs, false);
    assert.equal(x.waitingOn.label, "—");
    assert.equal(x.status.label, "Moved to another contractor");
    const formerList = await api("am", list);
    assert.equal(formerList.items[0].status.label, x.status.label);
    assert.equal(formerList.items[0].unread, 0);
    assert.deepEqual(x.lanes, [{ key: "company:hp", label: "High Plains only", canWrite: false, unread: 0 }]);
    const history = await api("am", item + "/history");
    assert.equal(history.events.length, 2);
    assert.match(history.events[1].text, /moved it/);
    assert.equal(x.rerouteBanner.eventId, "move");
    for (let n = 0; n < 2; n++) await api("am", item + "/banner-seen", 200, { eventId: "move" });
    assert.equal((await api("am")).rerouteBanner, null);
    assert.equal((await api("pm")).rerouteBanner.eventId, "move");
    await run("UPDATE community_members SET joined_at=now()+interval '1 hour' WHERE user_id='pm'");
    assert.equal((await api("pm")).rerouteBanner, null);
    await api("pm", item + "/banner-seen", 400, { eventId: "first" });
    await api("pm", "/items/b/banner-seen", 400, { eventId: "move" });
    await run("DELETE FROM community_members WHERE user_id='am'");
    await api("am", item, 404);
  });
  it("scopes lane reads and writes and counts only visible unread messages", async () => {
    await run(
      `INSERT INTO hub_messages(item_id,lane,lane_company_id,author_user_id,body,deleted_at,client_key) VALUES ('a','company','other','am','private',null,'1'),('a','board',null,'hoa','board',null,'2'),('a','everyone',null,'pm','mine',null,'3'),('a','everyone',null,'hoa','gone',now(),'4'),('a','everyone',null,'am','new',null,'5')`,
    );
    for (const [u, keys] of Object.entries({
      pm: ["everyone", "company:west"],
      am: ["everyone", "company:hp"],
      hoa: ["everyone", "board"],
      board: ["everyone", "board"],
      staff: ["everyone", "board", "company:hp", "company:west", "company:other"],
    })) {
      const x = await api(u);
      assert.deepEqual(
        x.lanes.map((l: any) => l.key),
        keys,
      );
      assert.deepEqual(
        x.lanes.filter((l: any) => l.canWrite).map((l: any) => l.key),
        u === "board" ? ["board"] : u === "staff" ? ["everyone"] : keys,
      );
    }
    const unread = async () => api("pm", list + "?filter=unread");
    assert.equal((await unread()).items[0].unread, 1);
    await api("pm", item + "/read", 403, { laneKey: "board" });
    for (let i = 0; i < 2; i++) await api("pm", item + "/read", 200, { laneKey: "everyone" });
    assert.equal((await unread()).counts.unread, 0);
  });
  it("assigns routing and approval needs and viewer-relative waiting labels", async () => {
    for (const role of ["pm", "hoa"]) assert.equal((await api(role, "/items/c")).needsMe.reason, "Route it");
    assert.equal((await api("board", "/items/c")).needsMe.needs, false);
    assert.equal((await api("am")).waitingOn.label, "Your crew");
    assert.equal((await api("crew")).waitingOn.label, "You");
    await run("UPDATE hub_items SET status='price_sent',crew_user_id=null WHERE id='a'");
    const pm = await api("pm");
    assert.equal(pm.needsMe.reason, "Approve or decline");
    assert.deepEqual(pm.waitingOn, { label: "You", tone: "red" });
    assert.equal(pm.status.detail, "$480 · at or under the $500 limit");
    assert.deepEqual((await api("am")).waitingOn, { label: "Westwind", tone: "grey" });
    await run("UPDATE hub_items SET price_cents=126000 WHERE id='a'");
    assert.equal((await api("pm")).needsMe.reason, "Screen it for the HOA Admin");
    const hoa = await api("hoa");
    assert.equal(hoa.needsMe.reason, "Approve or decline");
    assert.equal(hoa.waitingOn.label, "You");
    for (const u of ["staff", "pm", "board", "am"])
      assert.deepEqual((await api(u)).waitingOn, { label: "HOA Admin", tone: "purple" });
    await run("UPDATE hub_items SET screened_at=now() WHERE id='a'");
    assert.equal((await api("pm")).needsMe.needs, false);
    await run(
      `INSERT INTO hub_overrides(item_id,staff_user_id,action,price_round,authorized_by_user_id,authorized_via,authorized_at,reason) VALUES('a','staff','approve',1,'hoa','phone',now(),'requested')`,
    );
    assert.equal((await api("hoa")).needsMe.reason, "Confirm a staff approval");
    assert.equal((await api("hoa")).override.confirmForYou, true);
    assert.equal((await api("pm")).override.confirmForYou, false);
  });
  it("routes each assigned crew and manager next step", async () => {
    assert.equal((await api("crew")).needsMe.reason, "Mark it done");
    assert.equal((await api("am")).needsMe.needs, false);
    for (const [patch, reason] of [
      ["crew_user_id=null", "Mark it completed"],
      ["status='submitted'", "Acknowledge"],
      ["revision_requested_at=now(),price_sent_at=now()-interval '1 day'", "Send a new price"],
      ["revision_requested_at=null,reopened_at=now()", "Reopened: acknowledge"],
      ["status='acknowledged',price_cents=null", "Send a price"],
      ["type='service_request'", "Mark it completed"],
      ["type='extra_work',status='work_done'", "Add the invoice"],
    ]) {
      await run(`UPDATE hub_items SET ${patch} WHERE id='a'`);
      assert.equal((await api("am")).needsMe.reason, reason);
    }
  });
  it("searches all supported fields, sorts and prioritizes safety within Needs me", async () => {
    const page = async (q: string) => (await api("pm", list + "?" + q)).items.map((x: any) => x.number);
    for (const q of ["%231052", "DANGEROUS", "gate", "limb"])
      assert.deepEqual(await page("filter=open&q=" + q), [1052]);
    assert.deepEqual(await page("filter=open&category=tree"), [1052]);
    assert.deepEqual(await page("filter=open&sort=oldest"), (await page("filter=open&sort=newest")).reverse());
    await run(
      "UPDATE hub_items SET status='price_sent',safety=true,updated_at=now()-interval '2 days' WHERE id='a'",
    );
    assert.deepEqual(await page(""), [1052, 1054]);
    assert.deepEqual(await page("filter=open&sort=needs_me"), [1052, 1054, 1053]);
    assert.deepEqual(await page("filter=open&sort=recent"), [1054, 1053, 1052]);
    await api("pm", list + "?cursor=invalid", 400);
  });
  it("includes completed immediately and after closure, and narrows every finished filter", async () => {
    await run(`INSERT INTO hub_items(number,community_id,type,category,title,created_side,created_by,status,contractor_company_id,completed_at)
 SELECT 2000+n,'home','extra_work','tree','Job','hoa','hoa',s::hub_status,'hp',case when s='completed' then now()-(n-1)*interval '30 days' end FROM unnest(array['completed','completed','handled_outside','declined','cancelled']) WITH ORDINALITY t(s,n)`);
    for (const [filter, count] of Object.entries({
      all: 5,
      completed: 2,
      outside: 1,
      declined: 1,
      cancelled: 1,
    })) {
      const page = await api("pm", list + "?filter=done&finished=" + filter);
      assert.equal(page.items.length, count);
      assert.equal(page.counts.done, 5);
      if (filter === "completed")
        assert.deepEqual(page.items.map((i: any) => i.status.key).sort(), ["closed", "completed"]);
    }
  });
  it("keeps query count constant and pages using the indexed message lookup", async (t) => {
    const add = (from: number, to: number) =>
      run(
        `INSERT INTO hub_items(number,community_id,type,category,title,created_side,created_by,status,contractor_company_id) SELECT 3000+n,'home','extra_work','tree','Job','hoa','hoa','approved','hp' FROM generate_series($1::integer,$2::integer) n`,
        [from, to],
      );
    await add(4, 5);
    queries = [];
    const first = await api("pm", list + "?filter=open");
    assert.equal(first.items.length, 5);
    const count = queries.length;
    await add(6, 60);
    await run(
      `INSERT INTO hub_messages(item_id,lane,author_user_id,body,client_key) SELECT id,'everyone','hoa','hi',n::text FROM (SELECT id FROM hub_items WHERE community_id='home' ORDER BY number LIMIT 50) i CROSS JOIN generate_series(1,20) n; ANALYZE hub_messages`,
    );
    queries = [];
    const full = await api("pm", list + "?filter=open");
    assert.equal(queries.length, count);
    assert.equal(full.items.length, 50);
    assert(full.nextCursor);
    const activity = queries.find((q) => q.sql.includes("FROM hub_messages m"))!;
    const plan = (await run("EXPLAIN " + activity.sql, activity.params)).rows
      .map((r) => r["QUERY PLAN"])
      .join("\n");
    t.diagnostic(
      `${count} queries for 5 and 60 items. ${plan
        .split("\n")
        .filter((s) => s.includes("hub_messages"))
        .join(" ")}`,
    );
    assert.doesNotMatch(plan, /Seq Scan on hub_messages/);
    const tail = await api("pm", list + "?filter=open&cursor=" + full.nextCursor);
    assert.equal(tail.items.length, 10);
    assert.equal(tail.nextCursor, null);
    assert.equal(new Set([...full.items, ...tail.items].map((i) => i.id)).size, 60);
  });
  it("projects only authorized file metadata, current quotes and visible follow-ups", async () => {
    await run(`UPDATE hub_items SET price_round=2,follow_up_of_item_id='b' WHERE id='a';
    INSERT INTO hub_files(item_id,kind,object_path,content_type,file_name,price_round,uploaded_by,idempotency_key)
    SELECT 'a',kind::hub_file_kind,'private-object-path',mime,filename,round,'crew',filename FROM (VALUES
      ('item_photo','image/jpeg','before',null),('completion_photo','image/jpeg','after',null),
      ('quote_pdf','application/pdf','old quote',1),('quote_pdf','application/pdf','new quote',2),
      ('invoice_pdf','application/pdf','invoice',2)) f(kind,mime,filename,round)`);
    const open = await api("am");
    assert.equal(open.followUpOf, null);
    assert.equal(open.price.quotePdf.name, "new quote");
    assert.deepEqual(
      open.photos.map((f: any) => f.kind),
      ["item_photo"],
    );
    assert.equal(open.photos[0].by, "High Plains crew");
    assert(!JSON.stringify(open).includes("private-object-path"));
    await run(`UPDATE hub_items SET status='completed',completed_at=now(),completed_by='crew' WHERE id='a'`);
    const done = await api("hoa");
    assert.deepEqual(done.followUpOf, { id: "b", number: 1053 });
    assert.equal(done.completion.invoicePdf.name, "invoice");
    assert.equal(done.completion.photoCount, 1);
    assert.equal(done.completion.by, "High Plains crew");
    assert.match(done.status.detail, /can reopen until/);
    const crew = await api("crew");
    assert(!("invoicePdf" in crew.completion));
    assert(!JSON.stringify(crew).includes("quote"));
  });
  it("formats every history kind in order without leaking deleted text or accepting markup", async () => {
    const kinds = {
      sent: "sent it to",
      routed: "routed it",
      rerouted: "moved it",
      not_ours: "sent it back",
      acknowledged: "acknowledged it",
      planned: "planned it",
      crew_assigned: "assigned",
      price_sent: "sent a price: $480",
      screened: "recommends approving",
      approved: "approved $480",
      declined: "declined it",
      revision_asked: "revised price",
      alerted: "was told",
      crew_done: "invoice to come",
      completed: "and the invoice",
      reopened: "reopened it",
      cancelled: "cancelled it",
      handled_outside: "handled outside",
      override_confirmed: "confirmed the staff approval",
      override_disputed: "wasn't right",
      override_taken_back: "taken back",
      message_deleted: "deleted a message in Everyone",
      follow_up: "follow-up #1053",
    };
    let n = 0;
    for (const kind of Object.keys(kinds))
      await run(
        `INSERT INTO hub_events(item_id,actor_user_id,kind,at,data) VALUES ('a','hoa',$1,now()+$2::integer*interval '1 second',$3)`,
        [
          kind,
          n++,
          {
            toCompanyId: "hp",
            fromCompanyId: "other",
            reason: "other",
            note: "<img>",
            plannedDate: "2026-12-21",
            crewUserId: "crew",
            cents: 48000,
            photoCount: 2,
            invoice: true,
            number: 1053,
            laneKey: "everyone",
            body: "DELETED TEXT",
            rec: "approve",
          },
        ],
      );
    const { events } = await api("pm", item + "/history");
    assert.equal(events.length, n);
    assert.match(events[0].text, /<b>hoa<\/b> \(HOA Admin\)/);
    assert(!events[1].text.includes("(HOA Admin)"));
    Object.values(kinds).forEach((line, index) => {
      const e = events[index];
      assert(e.text.includes(line), e.text);
      assert(["step", "money", "people", "alert"].includes(e.group));
      assert(["k", "p", "r", ""].includes(e.tone));
    });
    assert(!JSON.stringify(events).includes("DELETED TEXT"));
    assert(!JSON.stringify(events).includes("<img>"));
  });
});
