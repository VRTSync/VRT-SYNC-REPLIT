import { containsPrice } from "./synchub/priceGuard";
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
  it("allows only the two additional unrouted terminal statuses on replay", async () => {
    const change = readFileSync(
      new URL("../../../lib/db/migrations/0032_synchub_unrouted_closure.sql", import.meta.url),
      "utf8",
    );
    await query(change);
    await query(change);
    for (const state of ["handled_outside", "cancelled"]) await query(insert, ["service_request", state]);
    await refused(insert, "23514", ["service_request", "submitted"]);
  });
  it("links notifications to items on replay and leaves existing rows alone", async () => {
    const change = readFileSync(
      new URL("../../../lib/db/migrations/0033_notifications_hub_item.sql", import.meta.url),
      "utf8",
    );
    await query("INSERT INTO notifications VALUES ('old')");
    await query(change);
    await query(change);
    const link = async (id: string) =>
      (await query("SELECT hub_item_id FROM notifications WHERE id=$1", [id])).rows[0].hub_item_id;
    assert.equal(await link("old"), null);
    const { id } = await newItem();
    await query("INSERT INTO notifications VALUES ('new',$1)", [id]);
    assert.equal(await link("new"), id);
    await query("DELETE FROM hub_items WHERE id=$1", [id]);
    assert.equal(await link("new"), null);
    assert.equal(
      (await query("SELECT FROM pg_indexes WHERE schemaname=current_schema() AND indexname='notifications_hub_item_id_idx'"))
        .rowCount,
      1,
    );
  });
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
import { parse } from "csv-parse/sync";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";

describe("SyncHub property reads and actions", () => {
  const claims: unknown[] = [];
  // Real pushes never leave the test: the sender is replaced for every request.
  const pushes: { user: string; title: string; body: string; data: any }[] = [];
  const pushFails = new Set<string>();
  const sendPush = async (user: string, payload: any) => {
    pushes.push({ user, ...payload });
    if (pushFails.has(user)) throw new Error("push down for " + user);
  };
  const tables = [
    "contracts",
    "contract_services",
    "communities",
    "users",
    "user_activity",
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
    "hub_alert_bundles",
    "notifications",
  ];
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  let client: pg.PoolClient, server: Server, base: string, bundle: string, hub: any;
  let queries: { sql: string; params: unknown[] }[];
  const run = (sql: string, params: unknown[] = []) => client.query(sql, params);
  const list = "/communities/home/items",
    item = "/items/a";
  async function api(user: string, path = item, status = 200, body?: object, method?: string) {
    const res = await fetch((path.startsWith("/api/") ? base.replace("/api/synchub", "") : base) + path, {
      headers: { "x-user": user, "content-type": "application/json" },
      method: method ?? (body ? "POST" : "GET"),
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = res.status === 204 ? null : (await res.json()) as any;
    assert.equal(res.status, status, `${user} ${path} ${JSON.stringify(json).slice(0, 150)}`);
    return json;
  }
  before(async () => {
    const built = await build({
      stdin: {
        contents: `import {registerSyncHubRoutes} from './routes/synchub';
 import {registerNotificationRoutes} from './routes/notifications'; import {registerCompanyRoutes} from './routes/companies';
 export {dashboardWork,searchWorkOrders} from "./synchub/storage"; export {onEvents,onMessage} from './synchub/alerts'; export {createNotification} from './storage'; export {sendReminders} from './synchub/reminders';
 import {loadCurrentUser,enforceOrgScoping,enforceHoaScoping} from './auth';
 export function setup(app){app.use(loadCurrentUser,enforceHoaScoping,enforceOrgScoping);registerSyncHubRoutes(app);registerNotificationRoutes(app);registerCompanyRoutes(app)}`,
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
            b.onResolve({ filter: /\/objectStorage$/ }, () => ({ path: "storage", namespace: "mock-storage" }));
            b.onLoad({ filter: /.*/, namespace: "mock-storage" }, () => ({
              contents: `
            export const parseUploadURL=url=>({valid:url.startsWith('mock:')});
            export class ObjectForbiddenError extends Error{} export class ObjectNotFoundError extends Error{}
            export class ObjectStorageService{
              async claimObjectForCaller(url,id,acl){__claims.push(acl);return url}
              async downloadObject(file,res,ttl){res.set({'Cache-Control':'private, max-age='+ttl});res.end('bytes')}
              async getObjectEntityFile(url){if(url==='gone')throw new ObjectNotFoundError();return {getMetadata:async()=>[{contentType:url.includes('pdf')?'application/pdf':'image/jpeg',size:url.includes('big')?22000000:1234}]}}
            }`,
            }));
            b.onResolve({ filter: /\/pushNotifications$/ }, () => ({ path: "push", namespace: "mock-push" }));
            b.onLoad({ filter: /.*/, namespace: "mock-push" }, () => ({
              contents: "export const sendPushToUser=__sendPush",
            }));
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
    claims.length = 0;
    pushes.length = 0;
    pushFails.clear();
    for (const table of tables)
      await run(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL) ON COMMIT DROP`);
    await run(
      `CREATE TEMP SEQUENCE test_hub_seq START 6000; ALTER TABLE hub_items ALTER COLUMN number SET DEFAULT nextval('test_hub_seq')`,
    );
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
    await start(database);
  });
  async function start(database: NodePgDatabase) {
    const mod = { exports: {} as any };
    new Function("require", "module", "exports", "__db", "__pool", "__claims", "__sendPush", bundle)(
      createRequire(import.meta.url),
      mod,
      mod.exports,
      database,
      client,
      claims,
      sendPush,
    );
    hub = mod.exports;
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
  }
  afterEach(async () => {
    server?.close();
    await run("ROLLBACK");
    client.release();
  });
  after(async () => {
    await pool.end();
  });
  it("reminds in one alert per person and property, records it, and never twice", async () => {
    const day = 86_400_000, now = new Date();
    // A weekday, so the resting weekend rule can't change the result.
    while (["Sat", "Sun"].includes(now.toLocaleDateString("en-US", { timeZone: "America/Denver", weekday: "short" }))) now.setTime(now.getTime() + day);
    const ago = new Date(now.getTime() - 9 * day);
    await run(`UPDATE hub_items SET created_at=$1`, [ago]);
    await run(`UPDATE hub_items SET planned_date=$1 WHERE id='a'`, [new Date(now.getTime() - 7 * day).toLocaleDateString("en-CA", { timeZone: "America/Denver" })]);
    await run(`UPDATE hub_items SET contractor_company_id='hp' WHERE id='b'`);
    await run(`UPDATE hub_item_companies SET company_id='hp' WHERE item_id='b'`);
    const alerts = await hub.sendReminders(now);
    const am = alerts.filter((x: any) => x.recipientUserId === "am"), pm = alerts.filter((x: any) => x.recipientUserId === "pm");
    assert.deepEqual(alerts.map((x: any) => x.recipientUserId).sort(), ["am", "pm"], "no crew, no board, nobody off the property");
    assert.equal(am[0].title, "2 work orders need attention");
    assert.equal(am[0].body, "Villas · 1 late, 1 waiting: #1052, #1053");
    assert.equal(am[0].hubItemId, null);
    assert.equal(pm[0].body, "Villas · 1 late, 1 waiting: #1052, #1054");
    assert.equal((await run(`SELECT count(*)::int n FROM notifications WHERE type='synchub.reminder'`)).rows[0].n, 2);
    assert.equal(pushes.length, 2);
    assert.deepEqual(await hub.sendReminders(now), [], "running again the same morning sends nothing");
    const mine = await api("pm");
    assert.equal(mine.daysLate, 7 - (now.getTime() > Date.now() + 1000 ? Math.round((now.getTime() - Date.now()) / day) : 0));
    assert.match(JSON.stringify((await api("pm", item + "/history")).events), /VRTSync reminded the Property Manager/);
    const theirs = JSON.stringify((await api("am", item + "/history")).events);
    assert.match(theirs, /VRTSync reminded <b>High Plains/);
    assert.doesNotMatch(theirs, /reminded the Property Manager/, "a contractor never sees reminders to the other side");
  });
  it("a new date on a late job is one alert, with the reason, and the job leaves Needs me until then", async () => {
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Denver" });
    await run(`UPDATE hub_items SET planned_date=$1 WHERE id='a'`, [day(-4)]);
    const before = await api("am");
    assert.equal(before.daysLate, 4);
    assert.match(before.status.label, /^Late/);
    assert.deepEqual(before.needsMe, { needs: true, reason: "Finish it or set a new date", todo: "Finish it or set a new date" });
    assert.equal((await api("pm", list + "?filter=late")).items.length, 1);
    await api("am", "/items/a/plan", 200, { version: before.version, plannedDate: day(3), note: "Crew was short" });
    const told = (await run(`SELECT recipient_user_id u, body FROM notifications ORDER BY 1`)).rows;
    assert.deepEqual(told.map((t: any) => t.u), ["hoa", "pm"]);
    assert.match(told[1].body, /New date: .+ \(was .+\)\. .Crew was short/);
    const after = await api("am");
    assert.equal(after.daysLate, 0);
    assert.equal(after.needsMe.needs, false);
    assert.match(JSON.stringify((await api("am", item + "/history")).events), /moved the date from/);
  });
  it("batches active work and finished pending approvals; omits former contractors from counts and search", async () => {
    const actor = { id: "am", role: "contractor_manager", companyId: "hp", hoaCommunityId: null };
    queries = [];
    assert.equal((await hub.dashboardWork(actor, [])).needed.length, 0);
    assert.equal(queries.length, 0);
    assert.equal((await hub.dashboardWork(actor, ["home", "away"])).byCommunity.home.open, 1);
    assert.equal(queries.length, 1);
    const supervisor = { ...actor, id: "crew", role: "contractor" };
    await run("UPDATE hub_items SET status='work_done',work_done_by='crew',work_done_at=now() WHERE id='a'");
    const done = await hub.dashboardWork(supervisor, ["home"]);
    assert.equal(done.crew.doneThisWeek, 1);
    assert.deepEqual(done.crew.items, []);
    await run("UPDATE hub_items SET status='completed',completed_by='am',completed_at=now() WHERE id='a'");
    assert.equal((await hub.dashboardWork(supervisor, ["home"])).crew.doneThisWeek, 1);
    await run(`UPDATE hub_item_companies SET removed_at=now() WHERE item_id='a';
      UPDATE hub_items SET contractor_company_id='other',status='approved',completed_at=null WHERE id='a'`);
    assert.equal((await hub.dashboardWork(actor, ["home"])).byCommunity.home.open, 0);
    assert.deepEqual(await hub.searchWorkOrders(actor, ["home"], "Limb"), []);
    await run(`UPDATE hub_items SET status='completed',completed_at=now() WHERE id='a';
      INSERT INTO hub_overrides(item_id,staff_user_id,action,price_round,authorized_by_user_id,authorized_via,authorized_at,reason)
      VALUES('a','staff','approve',1,'hoa','phone',now(),'requested')`);
    const result = await hub.dashboardWork({ id: "hoa", role: "hoa_admin", companyId: null, hoaCommunityId: "home" }, ["home"]);
    assert.equal(result.byCommunity.home.open, 2);
    assert.equal(result.needed.find((n: any) => n.item.id === "a").reason, "Confirm a staff approval");
    assert.equal(result.needed.length, (await api("hoa", "/needs-you")).total);
  });
  it("groups the list across properties, three each, with only the properties this person has", async () => {
    for (const user of ["staff", "pm", "hoa", "board", "am"]) {
      const data = await api(user, "/items?filter=open");
      const names = data.properties.map((p: any) => p.id);
      assert.equal(new Set(names).size, names.length, user);
      assert.equal(data.properties.reduce((n: number, p: any) => n + p.total, 0), data.counts.open, user);
      for (const p of data.properties) {
        assert.equal(p.items.length, Math.min(3, p.total), user);
        const one = await api(user, `/communities/${p.id}/items?filter=open`);
        assert.equal(one.counts.open, p.total, user);
        assert.equal(one.counts.needs_me, p.needsMe, user);
        assert.deepEqual(p.items.map((x: any) => x.id), one.items.slice(0, 3).map((x: any) => x.id), user);
      }
      if (["hoa", "board"].includes(user)) assert.deepEqual(names.filter((n: string) => n !== "home"), [], user);
    }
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
  it("reads all visible lanes and marks only other people's live messages unread", async () => {
    await api("crew", item + "/read", 204, { laneKey: "all" });
    await api("crew", item + "/unread", 403, {});
    await run(`INSERT INTO hub_messages(item_id,lane,author_user_id,body,deleted_at,client_key) VALUES
      ('a','everyone','pm','mine',null,'1'),('a','everyone','hoa','gone',now(),'2'),('a','board','hoa','board',null,'3')`);
    assert.deepEqual(await api("pm", item + "/unread", 409, {}), { error: "There's nothing to mark unread yet." });
    await run(`INSERT INTO hub_messages(item_id,lane,lane_company_id,author_user_id,body,client_key,created_at) VALUES
      ('a','everyone',null,'am','old','4',now()-interval '1 hour'),('a','everyone',null,'am','latest','5',now()),
      ('a','company','west','hoa','office','6',now())`);
    const counts = async () => (await api("pm")).lanes.map((l: any) => l.unread);
    assert.deepEqual(await counts(), [2,1]);
    await api("pm", item + "/read", 200, { laneKey: "all" });
    assert.deepEqual(await counts(), [0,0]);
    await api("pm", item + "/unread", 200, {});
    assert.deepEqual(await counts(), [1,1]);
    assert.equal((await api("pm", list + "?filter=unread")).counts.unread, 1);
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
    for (const role of ["pm", "hoa"]) assert.equal((await api(role, "/items/c")).needsMe.reason, "Send it to a contractor");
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
    assert.equal((await api("pm")).needsMe.reason, "Review the price for the HOA Admin");
    const hoa = await api("hoa");
    assert.equal(hoa.needsMe.reason, "Approve or decline");
    assert.equal(hoa.waitingOn.label, "You");
    // The Property Manager reviews first, so the list and the page both say it is theirs.
    assert.equal((await api("pm")).waitingOn.label, "You");
    await run("UPDATE hub_items SET screened_at=now() WHERE id='a'");
    for (const u of ["staff", "pm", "board", "am"])
      assert.deepEqual((await api(u)).waitingOn, { label: "HOA Admin", tone: "purple" });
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
  it("narrows by kind before counting, and gives each row its location and visible photo count", async () => {
    await run(`INSERT INTO hub_items(id,number,community_id,type,category,title,created_side,created_by,status,contractor_company_id) VALUES
      ('k',3001,'home','service_request','tree','Job','hoa','hoa','submitted','other'),
      ('l',3002,'home','service_request','tree','Job','hoa','hoa','cancelled','other');
    UPDATE hub_items SET type='extra_work' WHERE id='a';
    INSERT INTO hub_files(item_id,kind,object_path,content_type,uploaded_by,idempotency_key,created_at) VALUES
      ('a','item_photo','p','image/jpeg','hoa','1',now()-interval '1 hour'),
      ('a','item_photo','p','image/jpeg','hoa','2',now()),
      ('a','completion_photo','p','image/jpeg','crew','3',now()-interval '1 hour')`);
    const all = await api("pm", list + "?filter=open");
    const types = (rows: any[]) => [...new Set(rows.map((r) => r.type))].sort();
    assert.deepEqual(types(all.items), ["extra_work", "service_request"]);
    let open = 0,
      done = 0;
    for (const kind of ["extra_work", "service_request"]) {
      const page = await api("pm", list + "?filter=open&kind=" + kind);
      assert.deepEqual(types(page.items), [kind]);
      assert.equal(page.counts.open, page.items.length);
      assert(page.counts.open < all.counts.open);
      open += page.counts.open;
      done += page.counts.done;
    }
    assert.deepEqual([open, done], [all.counts.open, all.counts.done]);
    assert.equal(done, 1);
    await api("pm", list + "?kind=project", 400);

    const row = async (user: string, id: string) =>
      (await api(user, list + "?filter=open")).items.find((r: any) => r.id === id);
    const { location_text } = (await run("SELECT location_text FROM hub_items WHERE id='a'")).rows[0];
    assert(location_text);
    for (const user of ["pm", "crew"]) {
      const a = await row(user, "a");
      assert.equal(a.locationText, location_text);
      assert.equal(a.photoCount, 2);
      assert.equal((await api(user)).photos.length, 2);
    }
    const k = await row("pm", "k");
    assert.deepEqual([k.locationText, k.photoCount], [null, 0]);
    // A former contractor's count stops at the move, like the item page.
    await run(`UPDATE hub_items SET contractor_company_id='other' WHERE id='a';
      UPDATE hub_item_companies SET removed_at=now()-interval '30 minutes' WHERE item_id='a'`);
    assert.equal((await row("am", "a")).photoCount, 1);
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
      routed: "sent it to",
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
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Denver" });
  const day = (offset: number) => new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10);
  const create = (u = "hoa", data: object = {}, code = 201) =>
    api(u, list, code, {
      type: "service_request",
      category: "irrigation",
      locationText: "North entrance",
      title: "Leak",
      clientKey: randomUUID(),
      unknown: "ignored",
      ...data,
    });
  const act = (u: string, x: any, path: string, data: object = {}, code = 200) =>
    api(u, `/items/${x.id}/${path}`, code, { version: x.version, ...data });
  const keys = (x: any) => x.actions.map((b: any) => b.key);
  const file = (idempotencyKey: string) => ({
    uploadURL: "mock:" + idempotencyKey,
    idempotencyKey,
    fileName: idempotencyKey,
  });
  const photo = file("jpg"),
    pdf = file("pdf"),
    reason = "Different contractor",
    note = "Please review",
    decision = { round: 1, note };
  const extra = (priceCents = 126000) => create("am", { type: "extra_work", priceCents });
  const second = () =>
    run(
      `INSERT INTO users(id,username,password,display_name,role,company_id) VALUES ('second','second','x','Second','contractor_manager','other');INSERT INTO community_members(user_id,community_id) VALUES('second','home')`,
    );
  const holder = (company: string) =>
    run(
      `INSERT INTO contracts(id,community_id,contractor_company_id,contract_type,start_date,end_date,extra_contractor_reason) VALUES ('${company}','home','${company}','Year',current_date-3,current_date+3,'split'); INSERT INTO contract_services(contract_id,name,category,kind) VALUES('${company}','Repair','irrigation','on_request')`,
    );
  async function history(x: any, expected: Record<string, object>) {
    const events = (await run("SELECT kind,data FROM hub_events WHERE item_id=$1 ORDER BY at", [x.id])).rows;
    for (const [kind, data] of Object.entries(expected))
      assert(
        events.some((e) => e.kind === kind && Object.entries(data).every(([k, v]) => e.data[k] === v)),
        JSON.stringify({ kind, events }),
      );
    const h = await api("staff", `/items/${x.id}/history`);
    assert.equal(h.events.length, events.length);
    for (const e of h.events) assert.doesNotMatch(e.text, /NaN|undefined|Item updated/);
  }
  it("selects only live category holders, requires a choice for two and deduplicates client retries", async () => {
    for (const u of ["board", "crew", "outsider"]) await create(u, {}, 403);
    const held = await create();
    assert.equal(held.status.key, "needs_routing");
    assert(held.requireCompletionPhoto);
    await holder("hp");
    const x = await create("hoa", { clientKey: "retry" });
    assert.equal(x.status.key, "submitted");
    assert.equal(x.contractor.companyId, "hp");
    assert.equal((await create("hoa", { clientKey: "retry" })).id, x.id);
    await second();
    await holder("other");
    assert.equal((await create("hoa", {}, 400)).options.length, 2);
    const opts = await api("pm", "/communities/home/route-options?category=irrigation");
    assert(opts.options.every((o: any) => o.holdsCategory && o.extraContractorReason === "split"));
    const y = await create("hoa", { routeTo: "other" });
    await history(y, { sent: { toCompanyId: "other" }, routed: { toCompanyId: "other" } });
    await run("UPDATE contract_services SET archived_at=now() WHERE contract_id='hp'");
    assert.equal((await create()).contractor.companyId, "other");
    await create("pm", { routeTo: "west" }, 400);
  });
  it("validates creation, links closed follow-ups and limits manager creation to their company", async () => {
    for (const k of ["title", "category", "locationText"]) await create("pm", { [k]: undefined }, 400);
    const x = await create("am", { routeTo: "hold" });
    assert.equal(x.status.key, "acknowledged");
    assert.equal(x.contractor.companyId, "hp");
    await create("am", { type: "extra_work" }, 400);
    const y = await extra();
    assert.equal(y.price.round, 1);
    assert.equal(y.status.key, "price_sent");
    await create("hoa", { followUpOfItemId: x.id }, 400);
    await run("UPDATE hub_items SET status='completed',completed_at=now()-interval '16 days' WHERE id=$1", [x.id]);
    const z = await create("pm", { followUpOfItemId: x.id });
    assert.equal(z.followUpOf.id, x.id);
    await history(x, { follow_up: { itemId: z.id, number: z.number } });
  });
  it("routes, changes contractors, confirms accepted work and freezes former access", async () => {
    await second();
    const x = await create();
    const y = await act("pm", x, "route", { companyId: "other", note });
    await act("pm", y, "route", { companyId: "hp" }, 409);
    const z = await act("staff", y, "reroute", { companyId: "hp", reason });
    assert.equal(z.status.key, "submitted");
    const ack = await act("am", z, "acknowledge", {
      plannedDate: today,
      crewUserId: "crew",
      crewInstructions: "Find valve",
      note,
    });
    assert.equal((await api("crew", "/items/" + x.id)).instructions[0].body, "Find valve");
    const move = { companyId: "other", reason };
    const needs = await act("hoa", ack, "reroute", move, 409);
    assert(needs.needsConfirm);
    assert.equal(needs.alreadyDone.length, 3);
    const moved = await act("hoa", ack, "reroute", { ...move, confirmAfterAcceptance: true });
    assert(!moved.crew && !moved.plannedDate && !moved.price);
    const former = await api("am", "/items/" + x.id);
    assert(former.former.removedAt);
    assert.deepEqual(keys(former), []);
    await api("crew", "/items/" + x.id, 404);
    await history(x, {
      routed: { toCompanyId: "other" },
      rerouted: { fromCompanyId: "hp", toCompanyId: "other", reason, afterAcceptance: true },
      acknowledged: { plannedDate: today },
      crew_assigned: { crewUserId: "crew" },
    });
  });
  it("sends back with a receipt only and closes unrouted items without inventing a contractor", async () => {
    const x = await create("hoa", { routeTo: "hp" });
    await act("am", x, "not-ours", { reason: "other" }, 400);
    const y = await act("am", x, "not-ours", { reason: "other", note });
    assert.deepEqual(y, { id: x.id, status: "needs_routing", version: 2 });
    await api("am", "/items/" + x.id, 404);
    const data = { reason: "urgent", vendor: "Shop" };
    await act("pm", y, "handled-outside", data, 400);
    const z = await act("pm", y, "handled-outside", { ...data, note, photos: [photo], pdf });
    assert.equal(z.finish.vendor, "Shop");
    await history(x, { not_ours: { reason: "other", note }, handled_outside: { ...data, note } });
    assert.equal(
      (await act("pm", await create(), "cancel", { reason: "duplicate", note })).status.key,
      "cancelled",
    );
  });
  it("keeps both acknowledgement messages without assigning a crew", async () => {
    const x = await create("pm", { routeTo: "hp" });
    await act("am", x, "acknowledge", { note, crewInstructions: "Look here" });
    assert.deepEqual((await run("SELECT lane,body FROM hub_messages ORDER BY lane::text")).rows, [
      { lane: "company", body: "Look here" },
      { lane: "everyone", body: note },
    ]);
  });
  it("allows a new contractor to send their first price in a later round", async () => {
    await second();
    const x = await extra();
    const y = await act("pm", x, "reroute", { reason, companyId: "other", confirmAfterAcceptance: true });
    assert.equal(y.price, null);
    const z = await act("second", y, "price", { priceCents: 44000 });
    assert.equal(z.price.round, 2);
    assert.match((await api("pm", `/items/${z.id}/history`)).events.at(-1).text, /sent a price: \$440/);
  });
  it("prevents scheduling and crew exposure until Extra Work is approved", async () => {
    const x = await create("pm", { routeTo: "hp", type: "extra_work" });
    for (const fields of [{ plannedDate: today }, { crewUserId: "crew" }, { crewInstructions: "Start now" }])
      await act("am", x, "acknowledge", fields, 409);
    const y = await act("am", x, "acknowledge");
    await act("am", y, "plan", { plannedDate: today }, 409);
    await act("am", y, "crew", { crewUserId: "crew" }, 409);
    await api("crew", "/items/" + x.id, 404);
  });
  it("keeps returned items hidden after routing elsewhere, cancellation or outside closure", async () => {
    await second();
    for (const [path, data] of [
      ["route", { companyId: "other" }],
      ["cancel", { reason: "mistake", note }],
      ["handled-outside", { reason: "urgent", vendor: "External", note }],
    ] as const) {
      const x = await create("pm", { routeTo: "hp" });
      const y = await act("am", x, "not-ours", { reason: "wrong_property", note });
      await act("pm", y, path, data);
      await api("am", "/items/" + x.id, 404);
      await api("am", "/items/" + x.id + "/history", 404);
      assert(!(await api("am", list + "?filter=open")).items.some((r: any) => r.id === x.id));
      assert(
        (await run("SELECT removed_at FROM hub_item_companies WHERE company_id='hp' AND item_id=$1", [x.id]))
          .rows[0].removed_at,
      );
    }
  });
  it("guards crew assignment, notes, planning and stale versions", async () => {
    const x = await create("pm", { routeTo: "hp" });
    const ack = { crewUserId: "crew" };
    await run("UPDATE companies SET crew_features=false WHERE id='hp'");
    await act("am", x, "acknowledge", ack, 403);
    await run(
      "UPDATE companies SET crew_features=true WHERE id='hp';UPDATE users SET company_id='other' WHERE id='othercrew'",
    );
    await act("am", x, "acknowledge", { crewUserId: "othercrew" }, 403);
    await act("am", x, "acknowledge", { ...ack, crewInstructions: "Pay $480" }, 400);
    const y = await act("am", x, "acknowledge");
    assert.equal((await act("am", x, "plan", { plannedDate: today }, 409)).version, y.version);
    await act("am", y, "plan", { plannedDate: day(366) }, 400);
    const z = await act("am", y, "plan", { plannedDate: day(1) });
    const w = await act("am", z, "crew", { ...ack, instructions: "Go now" });
    assert(w.crew);
    await act("am", w, "price", { priceCents: 1 }, 403);
    await history(w, { planned: { plannedDate: day(1) }, crew_assigned: ack });
  });
  it("keeps screening private and posts the new price scope to Everyone", async () => {
    const x = await act("pm", await extra(), "screen", { ...decision, note: "Private recommendation", rec: "approve" });
    assert.equal((await api("am", `/items/${x.id}`)).screening, null);
    for (const who of ["am", "hoa"]) {
      const h = await api(who, `/items/${x.id}/history`);
      assert.equal(JSON.stringify(h).includes("Private recommendation"), who === "hoa");
    }
    await act("am", x, "price", { priceCents: 110000, reason, included: "x".repeat(2001) }, 400);
    await act("am", x, "price", { priceCents: 110000, reason, included: "Tree removal" });
    const thread = await api("hoa", `/items/${x.id}/messages?lane=everyone`);
    assert(thread.messages.some((m: any) => m.body === "What's included: Tree removal"));
  });
  it("restarts screening on a changed quote and enforces the current approval limit and round", async () => {
    const x = await extra();
    await act("pm", x, "approve", decision, 403);
    const y = await act("pm", x, "screen", { ...decision, rec: "approve" });
    await act("pm", y, "screen", { ...decision, rec: "approve" }, 409);
    await act("am", y, "price", { priceCents: 48000 }, 400);
    const z = await act("am", y, "price", { priceCents: 48000, reason, quotePdf: pdf });
    assert.equal(z.price.round, 2);
    assert(!z.screening && !z.approval);
    await act("pm", z, "approve", decision, 409);
    await act("hoa", z, "approve", { round: 2, note }, 403);
    const approved = await act("pm", z, "approve", { round: 2, note });
    assert(approved.approval);
    await history(x, {
      price_sent: { round: 2, cents: 48000, reason },
      screened: { rec: "approve", note },
      approved: { cents: 48000, note },
      alerted: { who: "hoa_admin", why: "pm_approved_alone" },
    });
    const screened = await act("pm", await extra(), "screen", { ...decision, rec: "none" });
    await act("hoa", screened, "approve", decision);
    const low = await extra(48000);
    await run("UPDATE communities SET approval_limit_cents=40000 WHERE id='home'");
    await act("pm", low, "approve", decision, 403);
    await act("hoa", low, "approve", decision);
    await history(low, { alerted: { who: "pm", why: "hoa_decided_unscreened" } });
  });
  it("saves what one tap agrees to, word for word, with who said it", async () => {
    const words = (verb: string, x: any, price = "$480") =>
      `I ${verb} the price of ${price} from High Plains for work order #${x.number}, Leak, at Villas.`;
    const low = await extra(48000);
    assert.equal(low.price.statements.approve, words("approve", low));
    await act("pm", low, "approve", { round: 1, statement: "Something else" });
    await history(low, { approved: { cents: 48000, round: 1, statement: words("approve", low) } });
    const [event] = (await run("SELECT data FROM hub_events WHERE item_id=$1 AND kind='approved'", [low.id])).rows;
    assert.deepEqual(event.data.signer, { name: "pm", role: "Property Manager" });
    // A new name later doesn't rewrite it.
    await run("UPDATE users SET display_name='Renamed' WHERE id='pm'");
    const line = (await api("hoa", `/items/${low.id}/history`)).events.find((e: any) => /approved \$480/.test(e.text));
    assert(line.text.includes(words("approve", low)), line.text);
    const high = await extra();
    const seen = await act("pm", high, "screen", { round: 1, rec: "approve" });
    assert.equal(seen.screening.note, words("recommend approving", high, "$1,260"));
    const no = await act("hoa", seen, "decline", { round: 1, mode: "close" });
    assert.equal(no.finish.note, words("decline", high, "$1,260"));
    const quoted = await act("am", await extra(48000), "price", { priceCents: 48000, reason, quotePdf: pdf });
    assert.match(quoted.price.statements.approve, /from High Plains \(quote: pdf\) for/);
  });
  it("sends every price to the HOA Admin when the property has no Property Manager", async () => {
    const x = await extra(48000);
    assert.equal((await api("hoa", "/items/" + x.id)).needsMe.needs, false);
    await run("UPDATE users SET is_active=false WHERE role='property_manager'");
    const y = await api("hoa", "/items/" + x.id);
    assert.equal(y.needsMe.reason, "Approve or decline");
    assert.equal(y.price.limitCents, 0);
    assert.equal(y.waitingOn.label, "You");
    assert.deepEqual((await api("staff", "/items/" + x.id)).waitingOn, { label: "HOA Admin", tone: "purple" });
    assert.equal((await api("hoa", list)).items.find((i: any) => i.id === x.id).needsMe.needs, true);
    assert.equal((await api("hoa", list)).community.approvalLimitCents, 50000);
    pushes.length = 0;
    await extra(20000);
    assert.deepEqual(pushes.map((p) => p.user), ["hoa"]);
    assert.equal((await act("hoa", y, "approve", { round: 1 })).status.key, "approved");
  });
  it("shows the outside PDF to everyone who sees prices", async () => {
    const x = await create("pm", { routeTo: "hp" });
    const y = await act("pm", x, "handled-outside", { reason: "urgent", vendor: "Shop", note, pdf });
    assert.equal(y.finish.pdf.name, "pdf");
    for (const u of ["hoa", "am", "staff"]) assert((await api(u, "/items/" + x.id)).finish.pdf);
  });
  it("requests a revision or declines with a note", async () => {
    const x = await extra();
    await act("hoa", x, "decline", { round: 1, mode: "revise" }, 400);
    const y = await act("hoa", x, "decline", { ...decision, mode: "revise" });
    assert.equal(y.status.key, "submitted");
    assert.equal(y.price.cents, 126000);
    const z = await act("am", y, "price", { priceCents: 99000, reason });
    assert.equal((await act("hoa", z, "decline", { round: 2, note, mode: "close" })).status.key, "declined");
    await history(x, { revision_asked: { note }, declined: { note } });
  });
  it("records and answers staff decisions once, undoing only before work starts", async () => {
    const data = {
      round: 1,
      action: "approve",
      authorizedByUserId: "hoa",
      authorizedVia: "phone",
      authorizedAt: new Date().toISOString(),
      reason: "Owner explicitly authorized this",
      confirm: true,
      proof: pdf,
    };
    const pending = "/overrides/pending";
    const x = await extra();
    await act("staff", x, "override", { ...data, confirm: false }, 400);
    await act("staff", x, "override", { ...data, authorizedByUserId: "board" }, 400);
    const wrong = { answer: "wrong", note: "Did not authorize" };
    for (const mode of ["before", "started", "decline", "confirm"]) {
      const approved = await act("staff", mode === "before" ? x : await extra(), "override", {
        ...data,
        action: mode === "decline" ? "decline" : "approve",
      });
      if (mode !== "decline") assert(approved.approval.byOverride);
      const [o] = (await api("hoa", pending)).overrides;
      assert(o.proofFileId);
      assert.deepEqual((await api("pm", pending)).overrides, []);
      const answer = `/overrides/${o.overrideId}/answer`;
      await api("pm", answer, 403, wrong);
      if (mode === "started") await act("am", approved, "crew", { crewUserId: "crew" });
      const result = await api("hoa", answer, 200, mode === "confirm" ? { answer: "confirm" } : wrong);
      await api("hoa", answer, 409, wrong);
      const state = mode === "started" ? "disputed" : mode === "confirm" ? "confirmed" : "taken_back";
      assert.equal(result.override.state, state);
      assert.equal(result.status.key, state === "taken_back" ? "price_sent" : "approved");
      await history(result, {
        ["override_" + state]: { overrideId: o.overrideId },
        ...(mode === "before" ? { override_disputed: { overrideId: o.overrideId, note: wrong.note } } : {}),
      });
    }
  });
  it("validates completion evidence and preserves crew date when invoicing", async () => {
    const x = await create("am", { requireCompletionPhoto: false });
    for (const n of [-31, 1]) await act("am", x, "complete", { completedOn: day(n) }, 400);
    await act("am", x, "complete", { completedOn: day(-30) });
    const approved = await act("pm", await extra(48000), "approve", decision);
    const done = { completedOn: today, photos: [photo] };
    await act("am", approved, "complete", done, 400);
    await act("am", approved, "complete", { completedOn: today, invoicePdf: pdf }, 400);
    const crew = await act("am", approved, "crew", { crewUserId: "crew" });
    const marked = await act("crew", crew, "crew-done", done);
    assert.equal(marked.status.key, "work_done");
    const finished = await act("am", marked, "complete", { invoicePdf: pdf });
    assert.equal(finished.status.key, "completed");
    assert.equal(finished.completion.on, today);
    assert.equal(finished.completion.photoCount, 1);
    await history(crew, {
      crew_done: { photoCount: 1 },
      completed: { photoCount: 1, completedOn: today, invoice: true },
    });
  });
  it("reopens for fourteen days and requires reacknowledgement at the approved price", async () => {
    const data = { reason: "damage", note };
    await run(
      "UPDATE hub_items SET status='completed',approved_at=now()-interval '18 days',completed_at=now()-interval '15 days' WHERE id='a'",
    );
    const x = await api("pm");
    await act("pm", x, "reopen", data, 409);
    await run("UPDATE hub_items SET completed_at=now()-interval '13 days' WHERE id='a'");
    await act("am", x, "reopen", data, 403);
    const reopened = await act("hoa", x, "reopen", data);
    assert.equal(reopened.status.key, "reopened");
    assert.equal(reopened.waitingOn.label, "High Plains");
    assert(!reopened.crew);
    await act("am", reopened, "price", { priceCents: 10 }, 403);
    const y = await act("am", reopened, "acknowledge");
    assert.equal(y.status.key, "approved");
    const z = await act("am", y, "complete", { completedOn: today, invoicePdf: pdf, photos: [photo] });
    assert.equal(z.price.cents, 48000);
    await history(x, { reopened: data });
  });
  it("restricts cancellation to the sender side and checks acknowledgement", async () => {
    const data = { reason: "mistake", note };
    const x = await act("am", await create("pm", { routeTo: "hp" }), "acknowledge");
    await act("staff", x, "cancel", data, 403);
    assert((await act("pm", x, "cancel", data, 409)).needsConfirm);
    await act("pm", x, "cancel", { ...data, confirmAcknowledged: true });
    await history(x, { cancelled: data });
    await act("am", await extra(), "cancel", data);
    const y = await act("hoa", await extra(), "approve", decision);
    await act("am", y, "cancel", data, 403);
  });
  it("rolls back failed uploads, deduplicates photos and claims only owner-private ACLs", async () => {
    await create("am", { type: "extra_work", priceCents: 100, quotePdf: file("big.pdf") }, 400);
    await create("hoa", { photos: [photo, pdf] }, 400);
    assert.equal((await run("SELECT * FROM hub_files")).rowCount, 0);
    assert.equal((await run("SELECT * FROM hub_items")).rowCount, 4);
    const x = await create("hoa", { routeTo: "hp" });
    assert(x.canAddItemPhotos);
    await act("am", x, "photos", { photos: [photo] }, 403);
    await act("hoa", x, "photos", { photos: Array(11).fill(photo) }, 400);
    claims.length = 0;
    let y = await act("hoa", x, "photos", { photos: [photo, photo] });
    assert.deepEqual(claims, [{ owner: "hoa", visibility: "private" }]);
    assert.equal(y.photos.length, 1);
    for (const n of [0, 10, 20])
      y = await act("staff", y, "photos", {
        photos: Array.from({ length: n === 20 ? 9 : 10 }, (_, j) => file(String(n + j))),
      });
    assert.equal(y.photos.length, 30);
    await act("hoa", y, "photos", { photos: [file("overflow")] }, 400);
    assert.equal((await run("SELECT * FROM hub_events WHERE kind NOT IN ('sent','routed')")).rowCount, 0);
  });
  it("offers actions in display order across the button matrix", async () => {
    const check = async (u: string, expected: string[], id = "a") =>
      assert.deepEqual(keys(await api(u, "/items/" + id)), expected);
    const menus = ["reroute", "handled_outside", "cancel"];
    await check("pm", ["route", "handled_outside", "cancel"], "c");
    await check("hoa", menus);
    await check("staff", menus.slice(0, 2));
    await check("board", []);
    await check("am", ["complete", "plan", "assign_crew"]);
    await check("crew", ["crew_done"]);
    const set = (fields: string) => run(`UPDATE hub_items SET ${fields} WHERE id='a'`);
    await set("status='work_done'");
    await check("am", ["complete"]);
    await set("status='price_sent'");
    await check("pm", ["approve", "decline", ...menus]);
    await check("staff", ["override", ...menus.slice(0, 2)]);
    await set("price_cents=126000");
    await check("pm", ["screen", ...menus]);
    await check("hoa", ["approve", "decline", ...menus]);
    await set("created_side='contractor'");
    await check("am", ["send_price", "cancel"]);
    await set("created_side='hoa',status='submitted',price_cents=null");
    await check("am", ["send_price", "acknowledge", "not_ours"]);
    await set("status='acknowledged'");
    await check("am", ["send_price", "not_ours"]);
    await set("type='service_request'");
    await check("am", ["complete", "plan", "assign_crew", "not_ours"]);
    await check("crew", ["complete"]);
    await run("UPDATE companies SET crew_features=false WHERE id='hp'");
    await check("am", ["complete", "plan", "not_ours"]);
    await set("status='completed',completed_at=now()");
    await check("pm", ["reopen"]);
    await set("completed_at=now()-interval '15 days'");
    await check("hoa", ["follow_up"]);
  });
  it("serializes racing approvals and duplicate creates on independent PostgreSQL connections", async () => {
    // A connection-local temp table cannot exercise real lock contention. Clone the fixture into a disposable private schema.
    const schema = "race_" + randomUUID().replaceAll("-", "");
    const race = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      options: `-c search_path=${schema},public`,
    });
    await pool.query(`CREATE SCHEMA ${schema}`);
    try {
      assert.equal((await race.query("SELECT current_schema() AS s")).rows[0].s, schema);
      for (const t of tables) await race.query(`CREATE TABLE ${schema}.${t} (LIKE public.${t} INCLUDING ALL)`);
      await race.query(
        `CREATE SEQUENCE ${schema}.local_seq START 8000; ALTER TABLE ${schema}.hub_items ALTER COLUMN number SET DEFAULT nextval('${schema}.local_seq');INSERT INTO communities(id,name) VALUES('home','Home');INSERT INTO users(id,username,password,display_name,role,hoa_community_id) VALUES ('hoa','hoa','-','Admin','hoa_admin','home');INSERT INTO hub_items(id,community_id,type,category,title,created_side,created_by,status,contractor_company_id,price_cents,price_round) VALUES ('a','home','extra_work','tree','Work','hoa','hoa','price_sent','hp',126000,1)`,
      );
      server.close();
      await start(drizzle(race));
      const send = () =>
        fetch(base + item + "/approve", {
          method: "POST",
          headers: { "x-user": "hoa", "content-type": "application/json" },
          body: JSON.stringify({ version: 1, ...decision }),
        });
      const responses = await Promise.all([send(), send()]);
      assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
      assert.equal((await race.query("SELECT * FROM hub_events WHERE kind='approved'")).rowCount, 1);
      const [first, retry] = await Promise.all([
        create("hoa", { clientKey: "same" }),
        create("hoa", { clientKey: "same" }),
      ]);
      assert.equal(first.id, retry.id);
    } finally {
      await race.end();
      await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    }
  });
  const messages = item + "/messages",
    hp = "company:hp",
    west = "company:west";
  const send = (u: string, lane = "everyone", fields: object = {}, status = 201) =>
    api(u, messages, status, { lane, body: "hello", clientKey: randomUUID(), ...fields });
  const page = (u: string, lane = "everyone", status = 200, before = "") =>
    api(u, messages + "?lane=" + lane + (before ? "&before=" + encodeURIComponent(before) : ""), status);
  const edit = (u: string, m: any, body = "corrected", code = 200) =>
    api(u, "/messages/" + m.id, code, { body }, "PATCH");
  const del = (u: string, m: any, code = 200) =>
    api(u, "/messages/" + m.id, code, { reason: "private reason" }, "DELETE");
  const download = async (u: string, id: string, code = 200) => {
    const res = await fetch(base + "/files/" + id, { headers: { "x-user": u } });
    assert.equal(res.status, code, u + ":" + id);
    if (code === 200) {
      assert.equal(res.headers.get("cache-control"), "private, no-store");
      assert.match(res.headers.get("content-disposition")!, /^inline; filename=".+"$/);
      assert.equal(await res.text(), "bytes");
    }
    return res;
  };
  it("lists active mention candidates by lane, including support only after posting", async () => {
    const people = async (who: string, lane: string, status=200) => api(who, item + "/lanes/" + encodeURIComponent(lane) + "/people", status);
    const ids = (rows: {userId:string}[]) => rows.map(r => r.userId).sort();
    await people("am", "board", 403);
    await people("crew", "everyone", 403);
    assert.deepEqual(ids(await people("hoa", "board")), ["board", "hoa"]);
    assert.deepEqual(ids(await people("am", hp)), ["am"]);
    assert.deepEqual(ids(await people("pm", west)), ["pm"]);
    assert.deepEqual(ids(await people("pm", "everyone")), ["am", "hoa", "pm"]);
    await send("staff");
    assert.deepEqual(ids(await people("pm", "everyone")), ["am", "hoa", "pm", "staff"]);
    assert.deepEqual(ids(await people("staff", "board")), ["board", "hoa"]);
    assert.equal((await api("pm")).locked, false);
    await run("UPDATE hub_items SET status='completed',completed_at=now() WHERE id='a'");
    assert.equal((await api("pm")).locked, true);
  });
  it("enforces every lane role, including support alias and invalid company lanes", async () => {
    for (const [u, read, write] of [
      ["am", [0, 2], [0, 2]],
      ["pm", [0, 3], [0, 3]],
      ["staff", [0, 1, 2, 3], [0]],
      ["hoa", [0, 1], [0, 1]],
      ["board", [0, 1], [1]],
      ["crew", [], []],
    ] as [string, number[], number[]][]) {
      for (const [j, lane] of ["everyone", "board", hp, west].entries()) {
        await page(u, lane, read.includes(j) ? 200 : 403);
        const m = await send(u, lane, {}, write.includes(j) ? 201 : 403);
        if (u === "board" && !j) assert.equal(m.error, "Board Members write in Board only.");
        if (u === "staff" && !j) {
          assert.equal(m.author.name, "VRTSync Support");
          assert(m.author.asSupport);
          assert(!m.canEdit && !m.canDelete);
        }
      }
    }
    await page("staff", "company:other", 404);
    await api("am", "/items/b/messages?lane=everyone", 404);
  });
  it("paginates merged step lines without gaps, leaves unread receipts alone and batches reads", async () => {
    await run(
      `INSERT INTO hub_events(item_id,kind,at) VALUES('a','sent',now()-interval '32 min'),('a','screened',now());INSERT INTO hub_messages(item_id,lane,author_user_id,body,client_key,created_at) SELECT 'a','everyone','hoa','msg'||n,n::text,now()-n*interval '1 min' FROM generate_series(1,60) n`,
    );
    queries = [];
    const newest = await page("pm");
    const selects = queries.filter((q) => /from "hub_(messages|files|events)"/.test(q.sql));
    assert.equal(selects.length, 3);
    assert.equal(newest.messages.length, 50);
    assert(newest.nextCursor);
    const older = await page("pm", "everyone", 200, newest.nextCursor);
    assert.equal(older.nextCursor, null);
    const all = [...older.messages, ...newest.messages];
    assert.equal(all.length, 61);
    assert.equal(new Set(all.map((m) => m.id)).size, 61);
    assert.equal(all.at(-1).body, "msg1");
    assert.equal(all.filter((m) => m.kind === "step").length, 1);
    assert.equal((await run("SELECT * FROM hub_reads")).rowCount, 0);
    queries = [];
    assert.deepEqual((await page("hoa", "board")).messages, []);
    assert.equal(queries.filter((q) => /from "hub_(messages|files|events)"/.test(q.sql)).length, 2);
    assert.deepEqual((await page("am", hp)).messages, []);
  });
  it("keeps replies and mentions scoped, deduplicates retries, redacts deleted originals and records history", async () => {
    const target = await send("board", "board", {
      body: "original private text",
      mentions: ["pm", "am", "hoa", "outsider", "board", "crew"],
      clientKey: "one",
    });
    assert.deepEqual(
      target.mentions.map((x: any) => x.userId),
      ["hoa", "board"],
    );
    assert.equal((await send("board", "board", { clientKey: "one" }, 200)).id, target.id);
    const reply = { replyToMessageId: target.id };
    await send("hoa", "everyone", reply, 400);
    await api("hoa", "/items/b/messages", 400, { ...reply, lane: "board", body: "hi", clientKey: "cross" });
    const child = await send("hoa", "board", reply);
    assert.equal(child.replyTo.excerpt, "original private text");
    const gone = await del("hoa", target);
    assert.equal(gone.body, null);
    assert(gone.deleted.by);
    assert(!gone.original);
    await del("hoa", target, 409);
    const board = (await page("board", "board")).messages;
    assert.equal(board.length, 2);
    assert(board[1].replyTo.deleted);
    assert(!("excerpt" in board[1].replyTo));
    assert(!JSON.stringify(board).includes("private"));
    const original = (await page("staff", "board")).messages[0].original;
    assert.deepEqual(original, { body: "original private text", reason: "private reason" });
    await history({ id: "a" }, { message_deleted: { laneKey: "board" } });
    const h = await api("pm", item + "/history");
    assert.match(h.events[0].text, /hoa.*deleted/);
    assert(!JSON.stringify(h).includes("private"));
  });
  it("detects crew prices but permits durations and item numbers", () => {
    for (const t of ["$480", "$ 1,260", "480 dollars", "about 500 bucks", "1.50 UsD"]) assert(containsPrice(t), t);
    for (const t of ["4 hours", "#1052"]) assert(!containsPrice(t));
  });
  it("guards tagged posts, edits and action instructions and projects only tagged instructions", async () => {
    const tag = { crewVisible: true };
    await send("am", "everyone", tag, 403);
    await send("pm", west, tag, 403);
    assert.equal((await send("am", hp, { ...tag, body: "$480" }, 400)).code, "PRICE_IN_CREW_MESSAGE");
    await act("am", await api("am"), "crew", { crewUserId: "crew", instructions: "500 bucks" }, 400);
    const m = await send("am", hp, { ...tag, body: "4 hours" });
    await send("am", hp, { body: "not tagged" });
    await edit("am", m, "500 USD", 400);
    assert.deepEqual(
      (await api("crew")).instructions.map((x: any) => x.body),
      ["4 hours"],
    );
    await run("UPDATE companies SET crew_features=false WHERE id='hp'");
    await send("am", hp, tag, 403);
  });
  it("locks editing and deletion at completion but allows new replies, then unlocks on reopen", async () => {
    const m = await send("am");
    await run("UPDATE hub_messages SET created_at=now()-interval '9 minutes'");
    assert((await edit("am", m)).edited);
    await edit("pm", m, "bad", 403);
    await run("UPDATE hub_messages SET created_at=now()-interval '11 minutes'");
    await edit("am", m, "late", 403);
    await del("am", m, 403);
    await run("UPDATE hub_items SET status='completed',completed_at=now() WHERE id='a'");
    const fresh = await send("pm", "everyone", { replyToMessageId: m.id });
    await edit("pm", fresh, "late", 403);
    await del("pm", fresh, 403);
    await act("hoa", await api("hoa"), "reopen", { reason: "damage", note });
    assert((await edit("pm", fresh)).edited);
  });
  it("checks moderator and author permissions including support and aged messages", async () => {
    const staff = await send("staff");
    await del("staff", staff, 403);
    await edit("staff", staff, "staff", 403);
    await del("am", staff, 403);
    await del("board", staff, 403);
    await del("pm", staff);
    await del("hoa", await send("am"));
    await del("board", await send("board", "board"));
    await del("am", await send("am"));
    const company = await send("am", hp),
      managed = await send("pm", west),
      board = await send("board", "board");
    await run("UPDATE hub_messages SET created_at=now()-interval '1 hour'");
    await del("pm", company, 403);
    await del("am", company);
    await del("hoa", managed, 403);
    await del("pm", managed);
    await del("board", board, 403);
    await del("hoa", board);
  });
  it("protects private and deleted photos and disallows cross-company file reads", async () => {
    await second();
    const x = await act("hoa", await api("hoa"), "photos", { photos: [photo] });
    const id = x.photos[0].fileId;
    await download("second", id, 404);
    await download("crew", id);
    await send("am", hp, { body: "" }, 400);
    await send("am", hp, { photos: Array(11).fill(photo) }, 400);
    const ten = await send("am", hp, { photos: Array.from({length:10}, (_,n) => file(`ten-${n}`)) });
    assert.equal(ten.photos.length, 10);
    const m = await send("am", hp, { body: "", photos: [file("private")] });
    const privateId = m.photos[0].fileId;
    await download("crew", privateId, 403);
    await download("pm", privateId, 403);
    await download("am", privateId);
    const tagged = await send("am", hp, { crewVisible: true, photos: [file("tagged")] });
    const tid = tagged.photos[0].fileId;
    assert.deepEqual((await api("crew")).instructions[0].photos, [{ fileId: tid }]);
    await download("crew", tid);
    assert.deepEqual((await del("am", tagged)).photos, []);
    await download("crew", tid, 403);
    await download("am", tid, 403);
    await download("staff", tid);
    await run(
      `INSERT INTO hub_files(id,item_id,kind,object_path,content_type,uploaded_by,idempotency_key) SELECT k,'a',k::hub_file_kind,k,'application/pdf','staff',k FROM unnest(array['quote_pdf','invoice_pdf','override_proof','outside_pdf']) k`,
    );
    for (const kind of ["quote_pdf", "invoice_pdf", "outside_pdf", "override_proof"]) {
      await download("crew", kind, 403);
      await download("board", kind);
      await download("am", kind, kind === "override_proof" ? 403 : 200);
    }
    await run("UPDATE hub_files SET object_path='gone' WHERE id='quote_pdf'");
    assert.equal(((await (await download("hoa", "quote_pdf", 404)).json()) as any).error, "File not found");
  });
  it("freezes former company messages and files at reroute, and blocks further contributions", async () => {
    await second();
    await send("am", hp);
    const first = await act("hoa", await api("hoa"), "photos", { photos: [photo] });
    const moved = await act("pm", first, "reroute", { companyId: "other", reason, confirmAfterAcceptance: true });
    const later = await act("pm", moved, "photos", { photos: [file("later")] });
    await run(
      `INSERT INTO hub_messages(item_id,lane,lane_company_id,author_user_id,body,client_key,created_at) VALUES ('a','company','hp','am','later','later',now()+interval '1 hour')`,
    );
    const rows = (await page("am", hp)).messages;
    assert.equal(rows.length, 1);
    assert(!rows[0].canEdit && !rows[0].canReply);
    assert.equal((await send("am", hp, {}, 403)).error, "You were taken off this item.");
    await download("am", first.photos[0].fileId);
    await download("am", later.photos[1].fileId, 403);
  });

  // Alerts. Each check reads what was delivered since the last one.
  type Bell = { user: string; type: string; title: string; body: string; hub_item_id: string };
  const heard = async () => {
    const bells: Bell[] = (
      await run(`SELECT recipient_user_id AS "user",type,title,body,hub_item_id FROM notifications ORDER BY 1,2,4`)
    ).rows;
    const sent = pushes.splice(0);
    await run("DELETE FROM notifications; DELETE FROM hub_alert_bundles");
    // Every work order alert names its property first; the checks below read the rest.
    for (const b of bells.filter((b) => b.hub_item_id)) {
      assert(b.body.includes("Villas"), b.body);
      b.body = b.body.replace(/^Villas · /, "");
    }
    const who = (rows: { user: string }[]) => rows.map((r) => r.user).sort();
    return { bells, sent, belled: who(bells), pushed: who(sent), of: (u: string) => bells.filter((b) => b.user === u) };
  };
  const nobody = async () => {
    const { bells, sent } = await heard();
    assert.deepEqual([bells, sent], [[], []]);
  };
  const colleague = (id: string, role: string, company: string | null, hoa: string | null = null) =>
    run(
      `WITH u AS (INSERT INTO users(id,username,password,display_name,role,company_id,hoa_community_id) VALUES ($1::varchar,$1::varchar,'-',$1::varchar,$2::user_role,$3,$4) RETURNING id) INSERT INTO community_members(user_id,community_id) SELECT id,'home' FROM u`,
      [id, role, company, hoa],
    );
  it("alerts Everyone only when a date change includes a note", async () => {
    const x = await act("am", await create("hoa", { routeTo: "hp" }), "acknowledge");
    await heard();
    const messages = async () => (await api("hoa", `/items/${x.id}/messages?lane=everyone`)).messages.filter((m: any) => m.body);
    const y = await act("am", x, "plan", { plannedDate: day(1) });
    await nobody();
    assert.equal((await messages()).length, 0);
    await act("am", y, "plan", { plannedDate: day(2), note: "Weather delay" });
    assert((await heard()).belled.includes("hoa"));
    assert.equal((await messages())[0].body, "Weather delay");
  });
  it("alerts the contractor and the Property Manager once about an HOA Admin's request", async () => {
    await colleague("gone", "contractor_manager", "hp");
    await run("UPDATE users SET is_active=false WHERE id='gone'");
    const x = await create("hoa", { routeTo: "hp", safety: true, title: "L".repeat(80) });
    const h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["am", "pm"], ["am", "pm"]]);
    for (const b of h.bells) {
      assert.equal(b.type, "synchub.sent");
      assert.equal(b.hub_item_id, x.id);
      assert.equal(b.title.length, 60);
      assert(b.title.startsWith(`#${x.number} LL`));
      assert.equal(b.body, "Safety issue: new service request from hoa (HOA Admin)");
    }
    assert.deepEqual(h.sent[0].data, { type: "synchub", itemId: x.id, communityId: "home" });
    await create("pm", { routeTo: "hp" });
    assert.deepEqual((await heard()).belled, ["am"]);
    const held = await create("pm");
    const routing = await heard();
    assert.deepEqual(routing.pushed, ["hoa"]);
    assert.equal(routing.bells[0].body, "Choose a contractor: nobody here has Irrigation in their contract");
    await act("hoa", held, "route", { companyId: "hp" });
    const routed = await heard();
    assert.equal(routed.of("am")[0].body, "hoa sent you a work order");
    assert.equal(routed.of("pm")[0].body, "The HOA Admin sent it to High Plains");
  });
  it("alerts by approval limit, and only rings the bell when the Property Manager approves alone", async () => {
    const low = await extra(48000);
    let h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["pm"], ["pm"]]);
    assert.equal(h.bells[0].body, "High Plains sent a price: $480");
    const approved = await act("pm", low, "approve", decision);
    h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["am", "hoa"], ["am"]]);
    assert.equal(h.of("am")[0].body, "Approved: $480");
    assert.equal(h.of("hoa")[0].body, "The Property Manager approved $480 (at or under the $500 limit)");
    await act("am", approved, "complete", { completedOn: today, invoicePdf: pdf, photos: [photo] });
    h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["hoa", "pm"], []]);
    assert.match(h.bells[0].body, /^Completed by High Plains\. You can reopen it until \w+ \d+\.$/);
    const high = await extra(126000);
    assert.deepEqual((await heard()).pushed, ["hoa", "pm"]);
    const screened = await act("pm", high, "screen", { ...decision, rec: "approve" });
    h = await heard();
    assert.deepEqual(h.pushed, ["hoa"]);
    assert.equal(h.bells[0].body, "Westwind reviewed the price and recommends approving");
    const revise = await act("hoa", screened, "decline", { ...decision, mode: "revise" });
    h = await heard();
    assert.deepEqual(h.pushed, ["am"]);
    assert.equal(h.bells[0].body, `Asked for a revised price: “${note}”`);
    const again = await act("am", revise, "price", { priceCents: 99000, reason });
    assert.equal((await heard()).of("hoa")[0].body, "High Plains changed the price to $990");
    await act("hoa", again, "decline", { round: 2, note, mode: "close" });
    h = await heard();
    assert.equal(h.of("am")[0].body, `Declined: “${note}”`);
    assert.equal(h.of("pm")[0].body, "The HOA Admin decided before you reviewed the price");
    assert.deepEqual(h.pushed, ["am"]);
  });
  it("alerts both companies about a reroute, pushing everyone only after acceptance", async () => {
    await second();
    const x = await create("staff", { routeTo: "hp" });
    await heard();
    const y = await act("staff", x, "reroute", { companyId: "other", reason });
    let h = await heard();
    const all = ["am", "hoa", "pm", "second"];
    assert.deepEqual([h.belled, h.pushed], [all, ["second"]]);
    assert.equal(h.bells[0].body, `Moved from High Plains to Other: “${reason}”`);
    const z = await act("second", y, "acknowledge");
    await nobody();
    await act("staff", z, "reroute", { companyId: "hp", reason, confirmAfterAcceptance: true });
    h = await heard();
    assert.deepEqual([h.belled, h.pushed], [all, all]);
  });
  it("covers returns, outside work, cancellation, reopening and acknowledgement on the right sides", async () => {
    const x = await create("pm", { routeTo: "hp" });
    await heard();
    const y = await act("am", x, "not-ours", { reason: "wrong_property", note });
    let h = await heard();
    assert.deepEqual(h.pushed, ["hoa", "pm"]);
    assert.equal(h.bells[0].body, "High Plains sent it back: not on this property. Choose another contractor.");
    await act("pm", y, "handled-outside", { reason: "urgent", vendor: "Shop", note });
    h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["hoa"], []]);
    assert.equal(h.bells[0].body, "Marked handled outside VRTSync by Shop");
    const own = await create("hoa", { routeTo: "hp", requireCompletionPhoto: false });
    await heard();
    const planned = await act("am", own, "acknowledge", { plannedDate: today });
    h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["hoa"], []]);
    assert.match(h.bells[0].body, /^High Plains acknowledged it · planned for \w+ \d+$/);
    const moved = await act("am", planned, "plan", { plannedDate: day(1) });
    await nobody();
    const done = await act("am", moved, "complete", { completedOn: today });
    await heard();
    const reopened = await act("hoa", done, "reopen", { reason: "damage", note });
    h = await heard();
    assert.deepEqual(h.pushed, ["am", "pm"]);
    assert.equal(h.bells[0].body, `Reopened: something was damaged · “${note}”`);
    await act("pm", reopened, "cancel", { reason: "mistake", note });
    h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["am", "hoa"], ["am"]]);
    const theirs = await extra();
    await heard();
    await act("am", theirs, "cancel", { reason: "mistake", note });
    h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["hoa", "pm"], []]);
  });
  it("alerts crews only about assignments and tagged instructions, without prices or message text", async () => {
    await run("UPDATE hub_items SET crew_user_id=null,title='Limb for $480' WHERE id='a'");
    const x = await act("am", await api("am"), "crew", { crewUserId: "crew" });
    let h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["crew"], ["crew"]]);
    assert.equal(h.bells[0].body, "You're on #1052 at Villas");
    assert.doesNotMatch(JSON.stringify([h.bells, h.sent]), /\$/);
    await send("am", hp, { body: "Secret gate code", crewVisible: true });
    h = await heard();
    assert.deepEqual(h.pushed, ["crew"]);
    assert.equal(h.bells[0].body, "New instructions from High Plains");
    assert.doesNotMatch(JSON.stringify([h.bells, h.sent]), /Secret|\$/);
    await send("am", hp, { body: "Not for the crew" });
    await nobody();
    await act("crew", x, "crew-done", { completedOn: today, photos: [photo] });
    h = await heard();
    assert.deepEqual(h.pushed, ["am"]);
    assert.equal(h.bells[0].body, "Your crew finished it. Add the invoice.");
    await run("UPDATE hub_items SET status='approved' WHERE id='a'");
    await act("am", await api("am"), "crew", { crewUserId: null });
    await nobody();
  });
  it("bundles messages for fifteen minutes and restarts after that or when the bell row is gone", async () => {
    const bell = async (u = "pm") =>
      (await run("SELECT id,body,read_at FROM notifications WHERE recipient_user_id=$1 ORDER BY created_at,id", [u])).rows;
    const pushedTo = (u = "pm") => pushes.filter((p) => p.user === u).length;
    await send("hoa", "everyone", { body: "First" });
    assert.equal((await bell())[0].body, "Villas · hoa: First");
    await run(
      "UPDATE notifications SET read_at=now(); UPDATE hub_alert_bundles SET last_alert_at=last_alert_at-interval '5 minutes'",
    );
    await send("hoa");
    await run("UPDATE hub_alert_bundles SET last_alert_at=last_alert_at-interval '5 minutes'");
    await send("hoa");
    const rows = await bell();
    assert.deepEqual(rows.map((r) => [r.body, r.read_at]), [["Villas · 3 new messages on #1052", null]]);
    assert.equal(pushedTo(), 1);
    await run("UPDATE hub_alert_bundles SET last_alert_at=last_alert_at-interval '6 minutes'");
    await send("hoa", "everyone", { body: "", photos: [file("p1")] });
    assert.equal((await bell()).length, 2);
    assert((await bell()).some((r) => r.body === "Villas · hoa sent a photo"));
    assert.equal(pushedTo(), 2);
    await run("DELETE FROM notifications");
    await send("hoa", "everyone", { body: "x".repeat(100) });
    assert.deepEqual((await bell()).map((r) => r.body), ["Villas · hoa: " + "x".repeat(80)]);
    assert.equal(pushedTo(), 3);
    // Retries of the same message never alert twice.
    await send("hoa", "everyone", { clientKey: "again" });
    const before = pushes.length;
    await send("hoa", "everyone", { clientKey: "again" }, 200);
    assert.equal(pushes.length, before);
    assert.equal((await bell())[0].body, "Villas · 2 new messages on #1052");
  });
  it("turning off new messages stops only that push, and older apps can't switch it back on", async () => {
    const prefs = "/api/notification-preferences";
    const first = await api("pm", prefs);
    assert.deepEqual([first.hubMessages, first.hubReminders], [true, true], "on until someone says otherwise");
    for (const bad of [{}, { hubMessages: "no" }, { taskAssigned: false }, { hubMessages: false, userId: "hoa" }])
      await api("pm", prefs, 400, bad, "PATCH");
    const off = await api("pm", prefs, 200, { hubMessages: false }, "PATCH");
    assert.deepEqual([off.hubMessages, off.hubReminders, off.taskAssigned], [false, true, true]);
    await send("hoa");
    let h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["am", "pm"], ["am"]], "the bell still has it");
    await send("hoa", "everyone", { mentions: ["pm"] });
    assert((await heard()).pushed.includes("pm"), "a mention always comes through");
    // The phone app sends only the seven older choices.
    await api("pm", prefs, 200, { taskAssigned: false }, "PUT");
    const kept = await api("pm", prefs);
    assert.deepEqual([kept.hubMessages, kept.taskAssigned], [false, false]);
    await api("pm", prefs, 200, { hubMessages: true }, "PATCH");
    await run("DELETE FROM hub_alert_bundles");
    await send("hoa");
    assert((await heard()).pushed.includes("pm"));
  });
  it("turning off the morning reminder keeps it in the bell and in the history", async () => {
    const now = new Date();
    while (["Sat", "Sun"].includes(now.toLocaleDateString("en-US", { timeZone: "America/Denver", weekday: "short" }))) now.setTime(now.getTime() + 86_400_000);
    await run(`UPDATE hub_items SET planned_date=$1 WHERE id='a'`, [new Date(now.getTime() - 7 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Denver" })]);
    await api("am", "/api/notification-preferences", 200, { hubReminders: false }, "PATCH");
    const told = (await hub.sendReminders(now)).map((x: any) => x.recipientUserId);
    assert(told.includes("am") && told.includes("pm"));
    assert.deepEqual([...new Set(pushes.map((p) => p.user))], told.filter((id: string) => id !== "am"));
    assert.equal((await run(`SELECT count(*)::int n FROM notifications WHERE type='synchub.reminder' AND recipient_user_id='am'`)).rows[0].n, 1);
  });
  it("pushes mentions at once inside a bundle window without counting them", async () => {
    await send("hoa");
    pushes.length = 0;
    await send("hoa", "everyone", { body: "Look", mentions: ["pm", "board", "hoa", "crew"] });
    assert.deepEqual(pushes.map((p) => p.user).sort(), ["board", "pm"]);
    await send("hoa");
    const h = await heard();
    assert.deepEqual(h.of("pm").map((b) => [b.type, b.body]), [
      ["synchub.mention", "hoa mentioned you: Look"],
      ["synchub.message", "2 new messages on #1052"],
    ]);
    assert.equal(h.of("am")[0].body, "3 new messages on #1052");
    assert.deepEqual(h.of("hoa"), []);
  });
  it("keeps message alerts inside the lane and away from authors and former contractors", async () => {
    await second();
    await colleague("am2", "contractor_manager", "hp");
    for (const [author, lane, expected] of [
      ["pm", "everyone", ["am", "am2", "hoa"]],
      ["staff", "everyone", ["am", "am2", "hoa", "pm"]],
      ["hoa", "board", ["board"]],
      ["board", "board", ["hoa"]],
      ["am", hp, ["am2"]],
      ["pm", west, []],
    ] as [string, string, string[]][]) {
      await send(author, lane);
      const h = await heard();
      assert.deepEqual([h.belled, h.pushed], [expected, expected], author + lane);
      if (author === "staff") assert.equal(h.bells[0].body, "VRTSync Support: hello");
    }
    await act("pm", await api("pm"), "reroute", { companyId: "other", reason, confirmAfterAcceptance: true });
    await heard();
    await send("pm", "everyone", { mentions: ["am"] });
    assert.deepEqual((await heard()).belled, ["hoa", "second"]);
  });
  it("asks the named person to confirm an override and tells staff when it was wrong", async () => {
    const x = await extra();
    await heard();
    const data = {
      round: 1,
      action: "approve",
      authorizedByUserId: "hoa",
      authorizedVia: "phone",
      authorizedAt: new Date().toISOString(),
      reason: "Owner explicitly authorized this",
      confirm: true,
    };
    await act("staff", x, "override", data);
    let h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["am", "hoa", "pm"], ["am", "hoa", "pm"]]);
    assert.equal(h.of("hoa")[0].body, "Please confirm: VRTSync staff approved $1,260 for you");
    assert.equal(h.of("pm")[0].body, "Approved by VRTSync staff for hoa (Staff override)");
    const [o] = (await api("hoa", "/overrides/pending")).overrides;
    assert.equal(o.itemId, x.id);
    assert((await api("hoa", "/needs-you")).items.some((i: any) => i.reason === "Confirm a staff approval"));
    await api("hoa", `/overrides/${o.overrideId}/answer`, 200, { answer: "wrong", note: "Never agreed" });
    h = await heard();
    assert.deepEqual(h.of("staff").map((b) => b.body), ["hoa says the staff override wasn't right: “Never agreed”"]);
    assert.equal(h.sent.filter((p) => p.user === "staff").length, 1);
    assert.deepEqual(h.of("pm").map((b) => b.type), ["synchub.override_disputed", "synchub.override_taken_back"]);
    assert.equal(h.of("am")[0].body, "The staff approval was taken back. It's waiting for approval again.");
    const y = await extra();
    await heard();
    await act("staff", y, "override", { ...data, action: "decline" });
    h = await heard();
    assert.equal(h.of("hoa")[0].body, "Please confirm: VRTSync staff declined $1,260 for you");
    assert.equal(h.of("am")[0].body, "Declined: “Owner explicitly authorized this”");
  });
  it("never fails an action or skips other recipients when one delivery fails", async (t) => {
    const errors = t.mock.method(console, "error", () => {});
    pushFails.add("hoa");
    const x = await extra();
    assert.equal(x.status.key, "price_sent");
    let h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["hoa", "pm"], ["hoa", "pm"]]);
    await send("am");
    h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["hoa", "pm"], ["hoa", "pm"]]);
    const row = (await run("SELECT * FROM hub_items WHERE id=$1", [x.id])).rows[0];
    const item = { ...row, communityId: "home", contractorCompanyId: "hp", createdSide: "contractor", createdBy: "am" };
    const event = { kind: "price_sent", actorUserId: "am", data: { cents: 126000, round: 1 } };
    const created: string[] = [];
    await hub.onEvents([event], item, {
      sendPushToUser: sendPush,
      createNotification: async (n: any) => {
        created.push(n.recipientUserId);
        if (n.recipientUserId === "pm") throw new Error("bell down");
      },
    });
    assert.deepEqual(created.sort(), ["hoa", "pm"]);
    assert.deepEqual((await heard()).pushed, ["hoa", "pm"]);
    assert(errors.mock.callCount() >= 4);
  });
  it("keeps the bell list, unread count and older rows working", async () => {
    await run(
      "INSERT INTO notifications(id,community_id,recipient_user_id,type,title,body) VALUES ('old','home','pm','TASK','Old','Row')",
    );
    await send("hoa");
    const get = async (path: string) =>
      (await fetch(base.replace("/synchub", "") + path, { headers: { "x-user": "pm" } })).json() as any;
    const rows = await get("/notifications");
    assert.deepEqual(
      Object.fromEntries(rows.map((r: any) => [r.type, r.hubItemId])),
      { TASK: null, "synchub.message": "a" },
    );
    assert.deepEqual(await get("/notifications/unread-count"), { count: 2 });
  });
  it("lists what needs you across properties, safety first, in a constant number of queries", async () => {
    const needs = (u: string) => api(u, "/needs-you");
    const empty = { total: 0, communities: [], items: [] };
    for (const u of ["board", "staff", "commercial", "viewer", "map", "othercrew", "outsider"])
      assert.deepEqual(await needs(u), empty, u);
    assert.deepEqual((await needs("crew")).items.map((i: any) => [i.number, i.reason]), [[1052, "Mark it done"]]);
    queries = [];
    const one = await needs("pm");
    const count = queries.length;
    assert.deepEqual(one.communities, [{ id: "home", name: "Villas", count: 1, safety: 0 }]);
    assert.deepEqual(Object.keys(one.items[0]).sort(), [
      "communityName", "id", "number", "reason", "safety", "title", "updatedAt",
    ]);
    await run(`INSERT INTO communities(id,name) SELECT 'p'||n,'Property '||n FROM generate_series(1,7) n;
 INSERT INTO community_members(user_id,community_id) SELECT 'pm','p'||n FROM generate_series(1,7) n;
 INSERT INTO hub_items(number,community_id,type,category,title,created_side,created_by,status,safety,updated_at)
 SELECT 7000+n,'p'||(n%7+1),'service_request','tree','Job','hoa','hoa','needs_routing',n IN (3,5),now()-n*interval '1 hour' FROM generate_series(1,14) n`);
    queries = [];
    const many = await needs("pm");
    assert.equal(queries.length, count);
    assert.equal(many.total, 15);
    assert.equal(many.communities.length, 8);
    assert.deepEqual(many.communities.find((c: any) => c.id === "p4"), { id: "p4", name: "Property 4", count: 2, safety: 1 });
    assert.deepEqual(
      many.items.map((i: any) => i.number),
      [7005, 7003, 7014, 7013, 7012, 7011, 7010, 7009, 7008, 7007],
    );
    assert.equal((await needs("hoa")).total, 1);
    await run("DELETE FROM community_members WHERE user_id='pm'");
    assert.deepEqual(await needs("pm"), empty);
  });

  // Settings and staff reports.
  const company = (id: string, body: object, user = "staff", status = 200) =>
    api(user, "/api/admin/companies/" + id, status, body, "PATCH");
  it("lets staff turn crew features on, clearing the request, for contractor companies only", async () => {
    await run("UPDATE companies SET crew_features=false,crew_features_requested_at=now(),crew_features_requested_by='am'");
    assert((await api("crew", list)).crewFeaturesOff);
    const listed = (await api("staff", "/api/admin/companies")).find((c: any) => c.id === "hp");
    assert.equal(listed.crewFeatures, false);
    assert(listed.crewFeaturesRequestedAt);
    assert.equal(listed.crewFeaturesRequestedByName, "am");
    for (const u of ["pm", "hoa", "am", "crew", "board"]) await company("hp", { crewFeatures: true }, u, 403);
    assert.equal(
      (await company("west", { crewFeatures: true }, "staff", 400)).error,
      "Crew features are for contractor companies.",
    );
    const on = await company("hp", { crewFeatures: true, name: "High Plains West" });
    const enabled = await heard();
    assert.deepEqual([enabled.belled, enabled.pushed], [["am"], []]);
    assert.equal(enabled.bells[0].type, "synchub.crew_features");
    assert.equal(enabled.bells[0].body, "VRTSync turned crew features on for High Plains West.");
    await company("hp", { crewFeatures: true });
    await nobody();
    assert.deepEqual([on.crewFeatures, on.crewFeaturesRequestedAt, on.name], [true, null, "High Plains West"]);
    const seen = await api("crew", list + "?filter=open");
    assert.deepEqual(seen.items.map((i: any) => i.id), ["a"]);
    assert.equal(seen.viewer.crewFeatures, true);
  });
  it("takes crews off only that company's open items when crew features go off", async () => {
    await run(`INSERT INTO hub_items(id,number,community_id,type,category,title,created_side,created_by,status,contractor_company_id,crew_user_id) VALUES
 ('done1',8001,'home','service_request','tree','Done','hoa','hoa','completed','hp','crew'),('cancel1',8002,'home','service_request','tree','Off','hoa','hoa','cancelled','hp','crew'),
 ('work1',8003,'away','extra_work','tree','Invoice','hoa','hoa','work_done','hp','crew'),('foreign',8004,'home','service_request','tree','Theirs','hoa','hoa','acknowledged','other','othercrew'),
 ('free',8005,'home','service_request','tree','No crew','hoa','hoa','acknowledged','hp',null)`);
    const version = (await api("am")).version;
    const off = await company("hp", { crewFeatures: false });
    assert.equal(off.crewFeatures, false);
    const disabled = await heard();
    assert.deepEqual([disabled.belled, disabled.pushed], [["am"], []]);
    assert.match(disabled.bells[0].body, /Crews were taken off its open jobs/);
    const crews = (await run("SELECT id,crew_user_id,version FROM hub_items WHERE id=ANY($1) ORDER BY id", [["a", "done1", "cancel1", "work1", "foreign", "free"]])).rows;
    assert.deepEqual(crews, [
      { id: "a", crew_user_id: null, version: version + 1 },
      { id: "cancel1", crew_user_id: "crew", version: 1 },
      { id: "done1", crew_user_id: "crew", version: 1 },
      { id: "foreign", crew_user_id: "othercrew", version: 1 },
      { id: "free", crew_user_id: null, version: 1 },
      { id: "work1", crew_user_id: null, version: 2 },
    ]);
    const events = (await run("SELECT item_id,actor_user_id,data FROM hub_events WHERE kind='crew_assigned' ORDER BY 1")).rows;
    const data = { crewUserId: null, reason: "crew_features_off" };
    assert.deepEqual(events, ["a", "work1"].map((item_id) => ({ item_id, actor_user_id: "staff", data })));
    assert.match(
      (await api("pm", item + "/history")).events.at(-1).text,
      /^<b>staff<\/b> \(VRTSync Staff\) took the crew off \(crew features turned off\)$/,
    );
    assert.equal((await api("crew", list)).crewFeaturesOff, true);
    await company("hp", { crewFeatures: false });
    assert.equal((await run("SELECT FROM hub_events WHERE kind='crew_assigned'")).rowCount, 2);
  });
  it("undoes the whole switch when history can't be written", async () => {
    await run("ALTER TABLE hub_events ADD CONSTRAINT no_crew CHECK (kind<>'crew_assigned')");
    await company("hp", { crewFeatures: false, name: "Changed" }, "staff", 500);
    const { rows } = await run("SELECT c.name,c.crew_features,i.crew_user_id,i.version FROM companies c JOIN hub_items i ON i.id='a' WHERE c.id='hp'");
    assert.deepEqual(rows, [{ name: "High Plains", crew_features: true, crew_user_id: "crew", version: 1 }]);
  });
  it("records one crew-features request and rings every active staff member once", async () => {
    const ask = (u: string, status = 200) => api(u, "/crew-features/request", status, {});
    await ask("am", 409);
    await run("UPDATE companies SET crew_features=false WHERE id='hp'");
    await run(`INSERT INTO users(id,username,password,display_name,role,is_active) VALUES ('staff2','staff2','-','staff2','admin',true),('gone','gone','-','gone','admin',false)`);
    for (const u of ["crew", "pm", "hoa", "board", "staff", "map", "commercial"]) await ask(u, 403);
    await ask("outsider", 403);
    await nobody();
    const before = await api("am", list);
    assert.deepEqual([before.viewer.crewFeatures, before.viewer.crewFeaturesRequestedAt], [false, null]);
    const first = await ask("am");
    assert.equal(first.crewFeatures, false);
    assert(first.requestedAt);
    const rows = (await run("SELECT community_id FROM notifications")).rows;
    assert.deepEqual(rows, [{ community_id: "home" }, { community_id: "home" }]);
    const h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["staff", "staff2"], []]);
    assert.deepEqual(h.of("staff")[0], {
      user: "staff", type: "synchub.crew_request", title: "Crew features requested",
      body: "am at High Plains asked for crew features.", hub_item_id: null,
    });
    await colleague("am2", "contractor_manager", "hp");
    for (const u of ["am", "am2"]) assert.deepEqual(await ask(u), first);
    await nobody();
    assert.equal((await api("am", list)).viewer.crewFeaturesRequestedAt, first.requestedAt);
    for (const u of ["pm", "staff", "hoa"]) {
      const { viewer } = await api(u, list);
      assert.deepEqual([viewer.crewFeatures, viewer.crewFeaturesRequestedAt], [null, null]);
    }
  });
  it("lets staff and the property's managers change the approval limit and re-judges sent prices", async () => {
    const x = await extra();
    await colleague("stranger", "property_manager", "west");
    await run("UPDATE community_members SET community_id='away' WHERE user_id='stranger'");
    await heard();
    const limit = (u: string, cents: unknown, status = 200, id = "home", reason?: string) =>
      api(u, `/communities/${id}/approval-limit`, status, { cents, reason }, "PATCH");
    for (const u of ["stranger", "hoa", "board", "am", "crew", "map", "commercial"]) await limit(u, 250000, 403);
    for (const cents of [-1, 10000001, 1.5, "250000", null]) await limit("pm", cents, 400);
    await limit("staff", 1, 404, "missing");
    await nobody();
    assert.equal((await api("hoa", "/items/" + x.id)).waitingOn.label, "You");
    for (const who of ["pm", "staff"]) {
      assert.equal((await limit(who,250000,400)).code,"LIMIT_REASON");
      assert.equal((await limit(who,250000,400,"home","  short  ")).code,"LIMIT_REASON");
    }
    assert.equal((await api("pm", list)).community.approvalLimitCents,50000);
    await nobody();
    assert.deepEqual(await limit("pm", 250000,200,"home","  Board approved  "), { approvalLimitCents: 250000 });
    let h = await heard();
    assert.deepEqual([h.belled, h.pushed], [["hoa"], []]);
    assert.equal(h.bells[0].body, "The approval limit for Villas went from $500 to $2,500: “Board approved”");
    assert.equal(h.bells[0].type, "synchub.limit_changed");
    await limit("pm", 250000);
    await nobody();
    const page = await api("pm", list + "?filter=open");
    assert.equal(page.community.approvalLimitCents, 250000);
    assert.equal(page.items.find((i: any) => i.id === x.id).waitingOn.label, "You");
    assert.equal((await act("pm", x, "approve", decision)).status.key, "approved");
    await heard();
    for (const cents of [0, 10000000]) assert.equal((await limit("staff", cents,200,"home",cents ? "Board approved" : undefined)).approvalLimitCents, cents);
    h = await heard();
    assert.deepEqual(h.belled, ["hoa", "hoa", "pm", "pm"]);
    assert.equal((await run("SELECT approval_limit_cents n FROM communities WHERE id='away'")).rows[0].n, 50000);
  });
  const csv = async (path: string) => {
    const res = await fetch(base + path, { headers: { "x-user": "staff" } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type")!, /^text\/csv/);
    return {
      name: res.headers.get("content-disposition"),
      rows: parse(await res.text(), { columns: true, bom: true }) as Record<string, string>[],
    };
  };
  it("reports only items handled outside, by Denver day, reason and property, as JSON or labelled CSV", async () => {
    await run(`INSERT INTO hub_items(id,number,community_id,type,category,title,created_side,created_by,status,contractor_company_id,outside_at,outside_by,outside_reason,outside_vendor,outside_note,outside_done_on) VALUES
 ('o1',8001,'home','extra_work','tree','=SUM(A1), "big"','hoa','hoa','handled_outside','hp',now(),'pm','board_picked','Joe''s Trees','Two
lines','2026-05-02'),
 ('o2',8002,'away','service_request','snow','Plow','hoa','hoa','handled_outside',null,now()-interval '30 days','staff','urgent','Shop','Fast',null),
 ('o3',8003,'home','service_request','snow','Old','hoa','hoa','handled_outside',null,now()-interval '100 days','pm','other','Shop','Old',null),
 ('o4',8004,'home','service_request','snow','Edge','hoa','hoa','handled_outside',null,'2026-01-11 06:30','pm','cheaper','Shop','Late evening',null)`);
    const path = "/reports/handled-outside";
    for (const u of ["pm", "hoa", "board", "am", "crew"]) await api(u, path, 403);
    await api("", path, 401);
    const get = async (q = "") => api("staff", path + q);
    const numbers = async (q: string) => (await get(q)).rows.map((r: any) => r.number);
    const all = await get();
    const { markedAt, ...top } = all.rows[0];
    assert.deepEqual(all.rows.map((r: any) => r.number), [8001, 8002]);
    assert.deepEqual(all.countsByReason, { no_contractor: 0, urgent: 1, board_picked: 1, cheaper: 0, other: 0 });
    assert(markedAt);
    assert.deepEqual(top, {
      itemId: "o1", number: 8001, communityId: "home", community: "Villas", title: '=SUM(A1), "big"',
      category: "Trees", type: "Extra Work", reasonCode: "board_picked", reason: "Board picked a vendor",
      outsideCompany: "Joe's Trees", note: "Two\nlines", doneOn: "2026-05-02",
      markedBy: { name: "pm", role: "Property Manager" }, contractor: "High Plains",
    });
    assert.equal(all.rows[1].contractor, null);
    assert.deepEqual((await get("?reason=urgent")).countsByReason,all.countsByReason);
    assert.deepEqual(await numbers("?reason=urgent"), [8002]);
    for (const q of ["?reason=urgent,board_picked", "?reason=urgent&reason=board_picked"])
      assert.deepEqual(await numbers(q), [8001, 8002]);
    assert.deepEqual(await numbers("?communityId=away"), [8002]);
    // 06:30 UTC on the 11th is 11:30 PM on the 10th in Denver.
    assert.deepEqual(await numbers("?from=2026-01-10&to=2026-01-10"), [8004]);
    assert.deepEqual(await numbers("?from=2026-01-11&to=2026-01-11"), []);
    for (const q of ["?reason=nope", "?from=2026-02-30", "?from=2026-02-02&to=2026-02-01", "?format=xml"])
      await api("staff", path + q, 400);
    const file = await csv(path + "?format=csv&from=2026-01-01&to=" + today + "&communityId=home");
    assert.equal(file.name, `attachment; filename="handled-outside-2026-01-01-${today}.csv"`);
    const row = file.rows.find((r) => r.Number === "8001")!;
    assert.equal(row.Title, `'=SUM(A1), "big"`);
    assert.equal(row.Note, "Two\nlines");
    assert.deepEqual([row.Type, row.Reason, row["Marked by"], row.Role, row["Contractor at the time"]], [
      "Extra Work", "Board picked a vendor", "pm", "Property Manager", "High Plains",
    ]);
    assert.equal(file.rows.find((r) => r.Number === "8004")!["Marked at (Denver)"], "2026-01-10 23:30");
  });
  it("reports staff overrides with the price of that round, their proof, state and answer", async () => {
    const path = "/reports/overrides";
    const x = await extra();
    const data = {
      round: 1, action: "approve", authorizedByUserId: "hoa", authorizedVia: "meeting_minutes",
      authorizedAt: new Date().toISOString(), reason: "Owner explicitly authorized this", confirm: true, proof: pdf,
    };
    await act("staff", x, "override", data);
    const [o] = (await api("hoa", "/overrides/pending")).overrides;
    const undone = await api("hoa", `/overrides/${o.overrideId}/answer`, 200, { answer: "wrong", note: "Never agreed to it" });
    const next = await act("am", undone, "price", { priceCents: 200000, reason: "More work was found" });
    await act("staff", next, "override", { ...data, round: 2, action: "decline", proof: undefined });
    await run("INSERT INTO hub_overrides(item_id,staff_user_id,action,price_round,authorized_by_user_id,authorized_via,authorized_at,reason,created_at) VALUES ('a','staff','approve',0,'pm','phone',now(),'Old one',now()-interval '100 days')");
    for (const u of ["pm", "hoa", "am", "crew"]) await api(u, path, 403);
    const { rows } = await api("staff", path);
    const counts = (await api("staff",path)).countsByState;
    assert.deepEqual(counts,{pending:1,confirmed:0,disputed:0,taken_back:1});
    assert.deepEqual((await api("staff",path+"?state=confirmed")).countsByState,counts);
    const brief = (r: any) => [r.number, r.action, r.amountCents, r.state, r.hasProof, r.answerNote];
    assert.deepEqual(rows.map(brief), [
      [x.number, "Declined", 200000, "Pending", false, null],
      [x.number, "Approved", 126000, "Taken back", true, "Never agreed to it"],
    ]);
    assert.deepEqual(rows[1].authorizedBy, { name: "hoa", role: "HOA Admin" });
    assert.deepEqual([rows[1].community, rows[1].staffName, rows[1].authorizedVia], ["Villas", "staff", "Meeting minutes"]);
    assert(rows[1].answeredAt && rows[1].authorizedAt);
    assert.deepEqual((await api("staff", path + "?state=taken_back")).rows.map(brief), [brief(rows[1])]);
    await api("staff", path + "?state=nope", 400);
    const file = await csv(path + "?format=csv&from=2026-01-01&state=taken_back");
    assert.match(file.name!, /filename="overrides-2026-01-01-/);
    const row = file.rows[0];
    assert.deepEqual([row["Amount (USD)"], row.State, row["Has proof"], row.How], ["1260.00", "Taken back", "Yes", "Meeting minutes"]);
  });
});
