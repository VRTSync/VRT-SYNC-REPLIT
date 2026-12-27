import assert from "node:assert/strict";
import { before, beforeEach, afterEach, after, describe, it } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import express from "express";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { build } from "esbuild";
import { uteCreekSchedule } from "./testUtils/scheduleFixture";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL(".", import.meta.url));

function addDays(ymd: string, deltaDays: number): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`) + deltaDays * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

describe("D2a role-aware app dashboard API (real routes, isolated PostgreSQL fixtures)", () => {
  let pool: pg.Pool;
  let client: pg.PoolClient;
  let api: any;
  let bundle: string;
  let server: Server;
  let base: string;

  let communityA: any;
  let communityB: any;
  let company: any;
  let otherCompany: any;
  let admin: any;
  let manager: any;
  let otherManager: any;
  let pm: any;
  let hoaAdmin: any;
  let boardMember: any;
  let crew: any;
  let mapCreator: any;
  let portfolioClient: any;
  let contractA: any;
  let today: string;
  let queries: string[];
  let failQuery: RegExp | undefined;

  function moduleFor(database: any, connectionPool: any) {
    const mod = { exports: {} as any };
    new Function("require", "module", "exports", "__db", "__pool", bundle)(
      require, mod, mod.exports, database, connectionPool,
    );
    return mod.exports;
  }

  async function start(target = api) {
    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.session = { userId: req.headers["x-user"], destroy: (cb: any) => cb() };
      next();
    });
    target.setup(app);
    const s = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => s.on("listening", resolve));
    return { server: s, base: `http://127.0.0.1:${(s.address() as any).port}` };
  }

  async function request(path: string, user: any = admin, method = "GET", body?: any) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(user ? { "x-user": user.id } : {}),
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: response.status, body: parsed, raw: text };
  }

  async function makeUser(role: string, extra = {}) {
    return api.storage.createUser({
      username: `dash_${role}_${randomUUID().slice(0, 8)}`,
      password: "fixture-only",
      displayName: `${role} user`,
      role,
      ...extra,
    });
  }

  async function saveSchedule(contractId: string, schedulePayload: any) {
    const res = await request(`/api/contracts/${contractId}/schedule`, admin, "PUT", schedulePayload);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.contracts[0];
  }

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, "production", "Refusing production database fixtures");
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const built = await build({
      stdin: {
        contents: `
          import { registerAppDashboardRoutes } from "./routes/appDashboard";
          import { registerSearchRoutes } from "./routes/search";
          import { registerTaskRoutes } from "./routes/tasks";
          import { registerHoaRoutes } from "./routes/hoa";
          import { registerSyncHubRoutes } from "./routes/synchub";
          export { activityKind } from "./routes/appDashboard";
          import { registerScheduleRoutes } from "./routes/schedule";
          import { registerContractRoutes } from "./routes/contracts";
          import { registerMapLayerRoutes } from "./routes/mapLayers";
          import { loadCurrentUser, enforceHoaScoping, enforceOrgScoping } from "./auth";
          export * as storage from "./storage";
          export * as policy from "./policy";
          export * as dates from "./scheduleDates";
          export * as boundsCache from "./boundsCache";
          export function setup(app) {
            app.use(loadCurrentUser);
            app.use("/api", enforceHoaScoping);
            app.use("/api", enforceOrgScoping);
            registerSearchRoutes(app);
            registerTaskRoutes(app);
            registerHoaRoutes(app);
            registerSyncHubRoutes(app);
            registerContractRoutes(app);
            registerScheduleRoutes(app);
            registerMapLayerRoutes(app);
            registerAppDashboardRoutes(app);
          }
        `,
        resolveDir: root,
        loader: "ts",
      },
      bundle: true,
      write: false,
      platform: "node",
      format: "cjs",
      packages: "external",
      plugins: [{
        name: "app-dashboard-isolated-db",
        setup(builder) {
          builder.onResolve({ filter: /^@workspace\/db$/ }, () => ({
            path: fileURLToPath(new URL("../../../lib/db/src/schema/schema.ts", import.meta.url)),
          }));
          builder.onResolve({ filter: /^\.\.?\/db$/ }, () => ({ path: "db", namespace: "fixture" }));
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents: "export const db = __db; export const pool = __pool;",
            loader: "js",
          }));
        },
      }],
    });
    bundle = built.outputFiles[0].text;
  });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    queries = [];
    failQuery = undefined;
    for (const table of ["hub_items", "hub_item_companies", "hub_overrides", "notifications"]) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL) ON COMMIT DROP`);
    }
    const database = drizzle(client, { logger: { logQuery(sql) {
      queries.push(sql);
      if (failQuery?.test(sql)) throw new Error("Simulated read failure");
    } } });
    let seq = 0;
    database.transaction = (async (fn: any) => {
      const name = `d1b_${++seq}`;
      await client.query(`SAVEPOINT ${name}`);
      try {
        const result = await fn(database);
        await client.query(`RELEASE SAVEPOINT ${name}`);
        return result;
      } catch (error) {
        await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
        await client.query(`RELEASE SAVEPOINT ${name}`);
        throw error;
      }
    }) as any;

    api = moduleFor(database, { query: (...args: any[]) => (client.query as any)(...args) });
    today = api.dates.todayInDenver();

    communityA = await api.storage.createCommunity({ name: "Alpha Creek HOA" });
    communityB = await api.storage.createCommunity({ name: "Beta Ridge HOA" });
    company = await api.storage.createCompany(`High Plains ${randomUUID().slice(0, 8)}`, "contractor");
    otherCompany = await api.storage.createCompany(`Other Co ${randomUUID().slice(0, 8)}`, "contractor");

    const org = (await client.query("INSERT INTO organizations(name) VALUES ('Portfolio Org') RETURNING id")).rows[0].id;

    admin = await makeUser("admin");
    manager = await makeUser("contractor_manager", { companyId: company.id });
    otherManager = await makeUser("contractor_manager", { companyId: otherCompany.id });
    pm = await makeUser("property_manager");
    hoaAdmin = await makeUser("hoa_admin", { hoaCommunityId: communityA.id });
    boardMember = await makeUser("hoa_member", { hoaCommunityId: communityA.id });
    crew = await makeUser("contractor", { companyId: company.id });
    mapCreator = await makeUser("map_creator");
    portfolioClient = await makeUser("client_admin", { organizationId: org });

    for (const u of [manager, otherManager, pm, hoaAdmin, boardMember, crew]) {
      await api.storage.addCommunityMember(communityA.id, u.id);
    }
    await api.storage.addCommunityMember(communityB.id, manager.id);
    await api.storage.addCommunityMember(communityB.id, pm.id);

    // Contract active across today with wide bounds so both Ute Creek & relative windows fit cleanly
    contractA = await api.storage.createContract({
      communityId: communityA.id,
      contractorCompanyId: company.id,
      contractType: "Annual Landscape & Snow",
      startDate: addDays(today, -120),
      endDate: addDays(today, 245),
    });

    ({ server, base } = await start());
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    await client.query("ROLLBACK");
    client.release();
  });

  after(async () => {
    await pool?.end();
  });

  const dashboard = "/api/app/dashboard";
  const properties = dashboard + "/properties";
  async function order(number: number, options: {
    property?: any; contractor?: any; assigned?: any; date?: string; status?: string; safety?: boolean; title?: string;
  } = {}) {
    const { property = communityA, contractor, assigned, date, safety, title, status } = options;
    const { rows: [row] } = await client.query(`INSERT INTO hub_items(number,community_id,type,category,title,created_side,
      created_by,status,contractor_company_id,crew_user_id,planned_date,safety,location_text,price_cents)
      VALUES ($1,$2,'service_request','tree',$3,'hoa',$4,$5,$6,$7,$8,$9,'East gate',90000) RETURNING id`,
    [number, property.id, title ?? `Prune ${number}`, hoaAdmin.id, status ?? (assigned ? "acknowledged" : contractor ? "submitted" : "needs_routing"),
      contractor?.id, assigned?.id, date, !!safety]);
    if (contractor) await client.query("INSERT INTO hub_item_companies(item_id,company_id) VALUES ($1,$2)", [row.id, contractor.id]);
    return row.id;
  }
  async function notify(user: any, itemId: string | null, property = communityA, taskId?: string) {
    await client.query(`INSERT INTO notifications(community_id,recipient_user_id,hub_item_id,related_task_id,type,title,body,created_at)
      VALUES ($1,$2,$3,$4,'synchub.sent','Notice','Update',clock_timestamp())`, [property.id, user.id, itemId, taskId]);
  }
  async function windows() {
    await saveSchedule(contractA.id, { services: ["Late", "Current", "Next"].map((name, i) => ({
      name, category: "tree", kind: "counted", sortOrder: i,
      windows: [{ startDate: addDays(today, i * 10 - 15), endDate: addDays(today, i * 10 - 9) }],
    })), rates: [] });
  }
  async function draft(property: any) {
    await api.storage.createInvoice({ communityId: property.id, contractorCompanyId: company.id, contractor: company.name,
      completionDate: today, serviceType: "Landscape", cost: 125, status: "draft" });
  }
  it("orders properties by safety, late, then count; caps only work, counts hidden rows and uses Denver days", async () => {
    await windows();
    for (let n = 1; n <= 5; n++) await order(n, { property: communityB, safety: n === 5 });
    await client.query("UPDATE hub_items SET updated_at=$1 WHERE number=5", [`${today} 04:00:00`]);
    const { body } = await request(dashboard, pm);
    assert.equal(body.needsTotal, (await request("/api/synchub/needs-you", pm)).body.total + 1);
    assert.deepEqual(body.needsGroups.map((g: any) => [g.name, g.total, g.safety, g.late, g.moreWorkOrders]),
      [[communityB.name, 5, 1, 0, 2], [communityA.name, 1, 0, 1, 0]]);
    assert.deepEqual(body.needsGroups[0].summary, [{ label: "Send it to a contractor", count: 5 }]);
    assert.deepEqual(body.needs.map((n: any) => n.number), [5, 1, 2, null]);
    assert.equal(body.needs[0].detail, "#5 · waiting 1 day");
    assert.equal(body.needs[3].title, "1 contract service overdue");
    assert.deepEqual(body.comingUp.map((c: any) => [c.text, c.propertyName]), [["Current", communityA.name], ["Next", communityA.name]]);
    await client.query("UPDATE hub_items SET safety=false");
    assert.equal((await request(dashboard, pm)).body.needsGroups[0].late, 1);
    const single = (await request(`${dashboard}?communityId=${communityB.id}`, pm)).body;
    assert.equal(single.needs.length, 5);
    await order(6, { property: communityB, safety: true });
    const capped = (await request(`${dashboard}?communityId=${communityB.id}`, pm)).body;
    assert.equal(capped.needs.length, 5);
    assert.equal(capped.needsGroups[0].moreWorkOrders, 1);
    await order(7, { safety: true });
    assert.equal((await request(dashboard, pm)).body.needsGroups[0].late, 1);
    await client.query("UPDATE hub_items SET safety=false");
    const third = await api.storage.createCommunity({ name: "A property" });
    await api.storage.addCommunityMember(third.id, pm.id);
    await order(8, { property: third });
    assert.deepEqual((await request(dashboard, pm)).body.needsGroups.map((g: any) => g.name), [communityA.name, communityB.name, third.name]);
  });
  it("HOA approval uses safety wording; board has open counts but no needs", async () => {
    await windows();
    await order(1052, { contractor: company, status: "price_sent", safety: true });
    const response = await request(dashboard, hoaAdmin);
    assert.doesNotMatch(response.raw, /overdue/i);
    assert.equal(response.body.needs[0].action.label, "Approve or decline");
    assert.equal(response.body.needs[0].tone, "safety");
    assert.deepEqual((await request(dashboard, boardMember)).body.needs, []);
    const prop = (await request(properties, boardMember)).body.properties[0];
    assert.equal(prop.city, null);
    assert.deepEqual(prop.work, { open: 1, safety: 0, needsYou: 0, byCategory: { landscape: 0, tree: 1, irrigation: 0, snow: 0, buildings: 0, pavement: 0, amenities: 0, site: 0 } });
  });
  it("splits invoices, groups notifications and excludes inaccessible work and old task alerts", async () => {
    for (const p of [communityA, communityB, communityB]) await draft(p);
    const mine = await order(1052, { contractor: company });
    const second = await order(1053, { contractor: company, property: communityB });
    await notify(manager, mine);
    await notify(manager, second, communityB);
    await notify(manager, await order(1054, { contractor: otherCompany }));
    await notify(manager, await order(1055));
    const task = await api.storage.createTask({ title: "Old", createdBy: admin.id, communityId: communityA.id });
    await notify(manager, null, communityA, task.id);
    const response = await request(dashboard, manager);
    assert.doesNotMatch(response.raw, /Prune 105[45]|Notice/);
    assert.equal(response.body.needsTotal, 4);
    assert.deepEqual(response.body.needs.filter((n: any) => n.kind === "invoice").map((n: any) => [n.title, n.detail]),
      [["Draft invoice to send", "$125.00"], ["2 draft invoices to send", "$250.00"]]);
    assert.deepEqual(response.body.activityGroups.map((g: any) => [g.name, g.unread, g.items[0].number]),
      [[communityB.name, 1, 1053], [communityA.name, 1, 1052]]);
    assert.deepEqual((await request(properties, manager)).body.properties.map((p: any) => p.work.open), [1, 1]);
    assert.equal((await request("/api/search?q=Prune&types=work_order", manager)).body.length, 2);
    await client.query("DELETE FROM hub_item_companies WHERE item_id=$1", [mine]);
    assert.equal((await request(dashboard, manager)).body.activityGroups.flatMap((g: any) => g.items).length, 1);
  });
  it("crew sees only its own actions, Denver week and price-safe titles everywhere", async () => {
    await client.query("UPDATE companies SET crew_features=true WHERE id=$1", [company.id]);
    const monday = addDays(today, -((new Date(today).getUTCDay() + 6) % 7));
    const options = { assigned: crew, contractor: company };
    const id = await order(1051, { ...options, title: "Prune $500", date: today });
    await notify(crew, id);
    await order(1052, { ...options, date: addDays(monday, -1) });
    await order(1053, { ...options, date: addDays(monday, 7), title: "Prune 500 dollars" });
    await order(1054, { ...options, safety: true });
    await notify(crew, await order(1055, { ...options, assigned: await makeUser("contractor", { companyId: company.id }) }));
    for (const n of [1056, 1057]) await order(n, { ...options, status: "completed" });
    await client.query(`UPDATE hub_items SET completed_by=$1, completed_at=$2::timestamp + CASE WHEN number=1056 THEN interval '8 hours' ELSE interval '4 hours' END WHERE number IN (1056,1057)`, [crew.id, monday]);
    const res = await request(dashboard, crew);
    assert.doesNotMatch(res.raw, /500 dollars|\$500|Prune 1055/);
    assert.deepEqual(res.body.strip.map((n: any) => [n.key, n.value, n.href]), [["open", "4", "/synchub"], ["plannedThisWeek", "1", "/synchub"], ["doneThisWeek", "1", "/synchub"]]);
    assert.deepEqual(res.body.needs.map((n: any) => n.number), [1054, 1052, 1051]);
    assert.match(res.body.needs[1].detail, /Was planned for/);
    assert.equal(res.body.needs[2].detail, "#1051 · Planned for today");
    assert.equal(res.body.needs[2].title, "#1051");
    assert.equal(res.body.activityGroups[0].items[0].title, "#1051");
    assert.equal(res.body.comingUp[0].text, "#1053");
    const search = "/api/search?q=gate&types=work_order";
    const found = await request(search, crew);
    assert.doesNotMatch(found.raw, /500 dollars|\$500|#1055/);
    assert.ok(found.body.some((r: any) => r.label === "#1051"));
    await client.query("UPDATE companies SET crew_features=false WHERE id=$1", [company.id]);
    const off = (await request(dashboard, crew)).body;
    assert.equal(off.crewFeaturesOff, true);
    assert.deepEqual([off.needs, off.activityGroups, off.comingUp, (await request(search, crew)).body], [[], [], [], []]);
  });
  it("keeps default phone search byte-identical and legacy endpoints available; ranks exact work numbers first", async () => {
    const id = await order(1052, { contractor: company, title: "Prune limb" });
    await order(10520, { contractor: company, title: "Prune 1052" });
    const task = await api.storage.createTask({ title: "Prune", createdBy: hoaAdmin.id, assignedTo: crew.id,
      communityId: communityA.id, origin: "HOA", contractorCompanyId: company.id });
    const expected = api.storage.toTaskResponse(await api.storage.searchAll("Prune", [communityA.id, communityB.id], [], manager.id, false), manager);
    assert.ok(expected.some((r: any) => r.id === task.id));
    const search = "/api/search?q=Prune";
    assert.equal((await request(search, manager)).raw, JSON.stringify(expected));
    for (const q of ["1052", "%231052", "limb", "gate"]) {
      const result = await request(`/api/search?types=work_order&q=${q}`, manager);
      assert.ok(result.body.some((r: any) => r.id === id));
      if (q.includes("1052")) assert.equal(result.body[0].id, id);
    }
    const mixed = await request(search + "&types=asset,work_order", manager);
    assert.deepEqual(mixed.body.map((n: any) => n.type), ["work_order", "work_order"]);
    for (const [path, person] of [["/api/tasks", crew], ["/api/hoa/requests", hoaAdmin]]) {
      const result = await request(path, person);
      assert.equal(result.status, 200);
      assert.ok(result.raw.includes(task.id));
    }
  });
  it("returns schedules, invoices and null property work on a hub failure but fails a schedule error", async () => {
    await windows();
    await draft(communityA);
    await notify(manager, await order(1052, { contractor: company }));
    failQuery = /join "hub_items"/;
    const res = await request(dashboard, manager);
    assert.equal(res.status, 200);
    assert.equal(res.body.workUnavailable, true);
    assert.deepEqual(res.body.needs.map((n: any) => n.kind), ["schedule", "invoice"]);
    assert.equal(res.body.strip[0].value, "1");
    assert.equal(res.body.comingUp.length, 2);
    assert.equal((await request(properties, manager)).body.properties[0].work, null);
    failQuery = /"contract_services"/;
    assert.equal((await request(dashboard, manager)).status, 500);
  });
  it("keeps cold query counts fixed from 2 to 12 properties and never queries customer tasks", async t => {
    async function measure() {
      api.boundsCache.clearCommunityBoundsCache();
      const counts = [];
      for (const path of [dashboard, properties]) {
        queries = [];
        const res = await request(path, pm);
        assert.equal(res.status, 200);
        assert.doesNotMatch(queries.join("\n"), /\b(?:from|join) "?(tasks|task_completions)"?\b/i);
        assert.equal(queries.filter(q => q.includes('join "hub_items"')).length, path === dashboard ? 2 : 1);
        counts.push(queries.length);
      }
      return counts;
    }
    await notify(pm, await order(101));
    const two = await measure();
    for (let n = 0; n < 10; n++) {
      const property = await api.storage.createCommunity({ name: `Extra ${n}` });
      await api.storage.addCommunityMember(property.id, pm.id);
      await notify(pm, await order(200 + n, { property }), property);
    }
    const twelve = await measure();
    t.diagnostic(`dashboard, properties: 2 = ${two}; 12 = ${twelve}`);
    assert.deepEqual(twelve, two);
    assert.equal((await request(dashboard, pm)).body.activityGroups.length, 6);
  });
  it("maps every notification kind and limits multi-property vs single activity", async () => {
    for (const [kind, events] of Object.entries({ new: "sent routed rerouted crew_assigned instructions", acknowledged: "acknowledged",
      price: "price_sent screened alerted revision_asked", approved: "approved", declined: "declined", done: "crew_done completed",
      reopened: "reopened", message: "message mention", moved: "not_ours handled_outside cancelled", other: "limit_changed unknown" })) {
      for (const event of events.split(" ")) assert.equal(api.activityKind(`synchub.${event}`), kind);
    }
    for (let i = 0; i < 12; i++) await notify(pm, null);
    const all = (await request(dashboard, pm)).body;
    assert.equal(all.activityGroups[0].items.length, 3);
    assert.equal(all.activityGroups[0].items[0].href, null);
    assert.equal("activity" in all, false);
    assert.equal((await request(`${dashboard}?communityId=${communityA.id}`, pm)).body.activityGroups[0].items.length, 10);
  });

  it("1. Staff overview: strip has the three platform numbers and needs omit zero-count items", async () => {
    // Ensure zero unacknowledged 48h requests inside this rolled-back transaction
    await client.query("UPDATE tasks SET status = 'acknowledged' WHERE status = 'submitted'");

    // Load Ute Creek schedule shifted into active contract dates with one overdue window
    const ute = uteCreekSchedule();
    const activeServices = [
      {
        name: "Fall Clean-up",
        category: "landscape",
        kind: "counted",
        sortOrder: 0,
        windows: [{ startDate: addDays(today, -30), endDate: addDays(today, -5) }],
      },
      {
        name: "Ornamental grass cutback",
        category: "landscape",
        kind: "counted",
        sortOrder: 1,
        windows: [{ startDate: addDays(today, -5), endDate: addDays(today, 15) }],
      },
      {
        name: "Spring aeration",
        category: "landscape",
        kind: "counted",
        sortOrder: 2,
        windows: [{ startDate: addDays(today, 20), endDate: addDays(today, 50) }],
      },
    ];
    await saveSchedule(contractA.id, { services: activeServices, rates: ute.rates });

    const res = await request("/api/app/dashboard", admin);
    assert.equal(res.status, 200, res.raw);
    assert.equal(res.body.scope.kind, "all");
    assert.equal(res.body.person.company, null);
    assert.equal(res.body.person.assignedCount, null);
    assert.equal(res.body.layerPreference, null);

    // Three platform numbers in strip
    assert.equal(res.body.strip.length, 3);
    assert.deepEqual(
      res.body.strip.map((s: any) => s.key),
      ["activeAssets", "incompleteAssets", "mapLayers"],
    );
    assert.equal(res.body.strip[0].tone, "count");
    assert.equal(res.body.strip[1].tone, "wait");
    assert.equal(res.body.strip[2].tone, "count2");

    // Needs must omit zero-count items (no unacknowledged 48h requests in this fixture)
    const keys = res.body.needs.map((n: any) => n.key);
    assert.ok(!keys.includes("unack-requests"), "Zero-count unack-requests should be omitted");
    assert.ok(keys.includes(`overdue-${communityA.id}`), "Overdue contract service need should appear");
    assert.ok(keys.includes("no-assets"), "Communities with no assets mapped should appear");

    // Coming up includes next opening
    assert.ok(res.body.comingUp.some((c: any) => c.source === "Schedule" && c.text.includes("Spring aeration")));
  });

  it("2. Account manager: counts match /schedule, draft invoice appears only with drafts, other company sees zero", async () => {
    await saveSchedule(contractA.id, {
      services: [
        {
          name: "Clean-ups",
          category: "landscape",
          kind: "counted",
          sortOrder: 0,
          windows: [
            { startDate: addDays(today, -35), endDate: addDays(today, -10) },
            { startDate: addDays(today, -3), endDate: addDays(today, 12) },
          ],
        },
        {
          name: "Irrigation winterization",
          category: "irrigation",
          kind: "counted",
          sortOrder: 1,
          windows: [{ startDate: addDays(today, -25), endDate: addDays(today, -2) }],
        },
      ],
      rates: [],
    });

    // Compare against /api/communities/:id/schedule
    const schedRes = await request(`/api/communities/${communityA.id}/schedule?on=${today}`, manager);
    assert.equal(schedRes.status, 200);
    const schedSummary = schedRes.body.contracts[0].summary;

    const propsRes = await request("/api/app/dashboard/properties", manager);
    assert.equal(propsRes.status, 200);
    const propA = propsRes.body.properties.find((p: any) => p.id === communityA.id);
    assert.ok(propA);
    assert.equal(propA.schedule.overdue, schedSummary.overdue);
    assert.equal(propA.schedule.open, schedSummary.open);
    assert.equal(propA.schedule.overdue, 2);
    assert.equal(propA.schedule.open, 1);

    // Without draft invoices: no draft-invoices need item
    const dashNoDraft = await request("/api/app/dashboard", manager);
    assert.equal(dashNoDraft.status, 200);
    assert.equal(dashNoDraft.body.person.company, company.name);
    assert.equal(dashNoDraft.body.person.assignedCount, 2);
    assert.equal(dashNoDraft.body.strip.length, 3);
    assert.ok(!dashNoDraft.body.needs.some((n: any) => n.key === "draft-invoices"));

    // Create a draft invoice for manager's company and a submitted invoice (excluded) and another company's draft (excluded)
    await api.storage.createInvoice({
      communityId: communityA.id,
      contractorCompanyId: company.id,
      contractor: company.name,
      completionDate: today,
      serviceType: "Landscape",
      cost: 1250.5,
      status: "draft",
    });
    await api.storage.createInvoice({
      communityId: communityA.id,
      contractorCompanyId: company.id,
      contractor: company.name,
      completionDate: today,
      serviceType: "Irrigation",
      cost: 500,
      status: "submitted",
    });
    await api.storage.createInvoice({
      communityId: communityA.id,
      contractorCompanyId: otherCompany.id,
      contractor: otherCompany.name,
      completionDate: today,
      serviceType: "Trees",
      cost: 9999,
      status: "draft",
    });

    const dashWithDraft = await request("/api/app/dashboard", manager);
    assert.equal(dashWithDraft.status, 200);
    const draftNeed = dashWithDraft.body.needs.find((n: any) => n.key === "draft-invoices");
    assert.ok(draftNeed, "Draft invoice need should appear when drafts exist");
    assert.equal(draftNeed.action.href, "/web/contractor/invoices");
    assert.ok(draftNeed.detail.includes("$1,250.50"), `Expected $1,250.50 in ${draftNeed.detail}`);
    assert.ok(!draftNeed.detail.includes("9,999"), "Must not include another company's invoice");

    // Another company's account manager sees zero counts for contractA
    const otherProps = await request("/api/app/dashboard/properties", otherManager);
    assert.equal(otherProps.status, 200);
    const otherPropA = otherProps.body.properties.find((p: any) => p.id === communityA.id);
    assert.ok(otherPropA);
    assert.equal(otherPropA.schedule.overdue, 0);
    assert.equal(otherPropA.schedule.open, 0);
    assert.equal(otherPropA.schedule.countedTotal, 0);
  });

  it("3. Property manager: sees overdue in red the day after a window closes and no invoice item", async () => {
    await saveSchedule(contractA.id, {
      services: [
        {
          name: "Yesterday close",
          category: "landscape",
          kind: "counted",
          sortOrder: 0,
          windows: [{ startDate: addDays(today, -15), endDate: addDays(today, -1) }],
        },
      ],
      rates: [],
    });
    await api.storage.createInvoice({
      communityId: communityA.id,
      contractorCompanyId: company.id,
      contractor: company.name,
      completionDate: today,
      serviceType: "Landscape",
      cost: 777,
      status: "draft",
    });

    const overview = await request("/api/app/dashboard", pm);
    assert.equal(overview.status, 200);
    assert.equal(overview.body.person.assignedCount, 2);
    assert.equal(overview.body.strip.length, 2);
    assert.equal(overview.body.strip[0].key, "overdue");
    assert.equal(overview.body.strip[0].value, "1");
    assert.equal(overview.body.strip[0].tone, "overdue");
    assert.ok(!overview.body.needs.some((n: any) => n.key === "draft-invoices"), "PM must not see draft invoice item");

    // Property view for PM shows overdue in red immediately (no 7-day delay)
    const propView = await request(`/api/app/dashboard?communityId=${communityA.id}`, pm);
    assert.equal(propView.status, 200);
    assert.equal(propView.body.scope.kind, "property");
    assert.equal(propView.body.strip.community[0].key, "overdue");
    assert.equal(propView.body.strip.community[0].value, "1");
    assert.equal(propView.body.strip.community[0].tone, "overdue");
  });

  it("4 & 5. HOA Admin and Board Member: 3-day grace hidden, 8-day pastWindow not in needs, never 'overdue', view-only", async () => {
    const ute = uteCreekSchedule();
    await saveSchedule(contractA.id, {
      services: [
        {
          name: "Closed 3 days ago",
          category: "landscape",
          kind: "counted",
          sortOrder: 0,
          windows: [{ startDate: addDays(today, -20), endDate: addDays(today, -3) }],
        },
        {
          name: "Closed 8 days ago",
          category: "landscape",
          kind: "counted",
          sortOrder: 1,
          windows: [{ startDate: addDays(today, -30), endDate: addDays(today, -8) }],
        },
        {
          name: "Open now service",
          category: "irrigation",
          kind: "counted",
          sortOrder: 2,
          windows: [{ startDate: addDays(today, -2), endDate: addDays(today, 10) }],
        },
        {
          name: "Snow removal and ice melt",
          category: "snow",
          kind: "as_needed",
          sortOrder: 3,
          windows: [],
        },
      ],
      rates: ute.rates,
    });

    for (const user of [hoaAdmin, boardMember]) {
      const propsRes = await request("/api/app/dashboard/properties", user);
      assert.equal(propsRes.status, 200);
      assert.equal(propsRes.body.properties.length, 1);
      const sched = propsRes.body.properties[0].schedule;
      assert.equal(sched.overdue, 0);
      assert.equal(sched.pastWindow, 1, "Only the 8-day closed window should count as pastWindow");
      assert.equal(sched.open, 1);

      const dashRes = await request("/api/app/dashboard", user);
      assert.equal(dashRes.status, 200);
      assert.equal(dashRes.body.scope.kind, "property");
      assert.equal(dashRes.body.scope.communityId, communityA.id);
      assert.equal(dashRes.body.person.company, null);

      // The word "overdue" must NEVER appear anywhere in the HOA response
      assert.ok(!/overdue/i.test(dashRes.raw), `Found "overdue" in HOA response: ${dashRes.raw}`);

      // Strip: community layer has pastWindow = 1 (not 2!), tone wait
      const commStrip = dashRes.body.strip.community;
      assert.equal(commStrip[0].key, "pastWindow");
      assert.equal(commStrip[0].value, "1");
      assert.equal(commStrip[0].tone, "wait");

      // Snow strip has 3 items because snow rates exist
      assert.equal(dashRes.body.strip.snow.length, 3);
      assert.equal(dashRes.body.strip.snow[1].value, "As needed");
      assert.equal(dashRes.body.strip.snow[2].value, "Billed hourly");

      assert.deepEqual(dashRes.body.needs, []);
      assert.deepEqual(dashRes.body.comingUp.map((n: any) => n.text), ["Closed 8 days ago", "Open now service"]);

      // Coming up: includes 8-day closed item as "Past its window" (wait), excludes 3-day closed item
      const pastItems = dashRes.body.comingUp.filter((c: any) => c.when === "Past its window");
      assert.equal(pastItems.length, 1);
      assert.equal(pastItems[0].text, "Closed 8 days ago");
      assert.equal(pastItems[0].tone, "wait");
      assert.ok(!dashRes.body.comingUp.some((c: any) => c.text === "Closed 3 days ago"));
    }
  });

  it("6. Crew supervisor: ignores old tasks, property picker works, zero schedule items/counts and zero prices or invoices in JSON", async () => {
    const ute = uteCreekSchedule();
    await saveSchedule(contractA.id, {
      services: [
        {
          name: "Open irrigation check",
          category: "irrigation",
          kind: "counted",
          sortOrder: 0,
          windows: [{ startDate: addDays(today, -1), endDate: addDays(today, 14) }],
        },
        {
          name: "Upcoming trim",
          category: "landscape",
          kind: "counted",
          sortOrder: 1,
          windows: [{ startDate: addDays(today, 7), endDate: addDays(today, 21) }],
        },
      ],
      rates: ute.rates,
    });

    // Add a draft invoice for crew's company — must NEVER leak to crew!
    await api.storage.createInvoice({
      communityId: communityA.id,
      contractorCompanyId: company.id,
      contractor: company.name,
      completionDate: today,
      serviceType: "Landscape",
      cost: 4321,
      status: "draft",
    });

    // Legacy phone tasks stay accessible but do not feed the dashboard.
    await api.storage.createTask({
      communityId: communityA.id,
      title: "Fix valve box #4",
      status: "pending",
      assignedTo: crew.id,
      createdBy: admin.id,
      dueDate: new Date(`${today}T18:00:00Z`),
    });

    for (const url of ["/api/app/dashboard", `/api/app/dashboard?communityId=${communityA.id}`]) {
      const res = await request(url, crew);
      assert.equal(res.status, 200, res.raw);

      assert.deepEqual(res.body.needs, []);
      assert.equal(res.body.crewFeaturesOff, true);
      assert.doesNotMatch(res.raw, /Fix valve/);

      // Zero schedule items in needs (no open- keys) or comingUp (no Schedule source)
      assert.ok(!res.body.needs.some((n: any) => String(n.key).startsWith("open-")), `Crew needs must not include open- schedule items: ${res.raw}`);
      assert.ok(!res.body.comingUp.some((c: any) => c.source === "Schedule"), `Crew comingUp must not include Schedule items: ${res.raw}`);

      // Strictly no cost, amountCents, or invoice text anywhere in serialized JSON
      assert.ok(!/cost|amountCents|invoice/i.test(res.raw), `Found forbidden pricing/invoice text in crew JSON: ${res.raw}`);
    }

    // Properties endpoint returns zero schedule counts for crew
    const propsRes = await request("/api/app/dashboard/properties", crew);
    assert.equal(propsRes.status, 200, propsRes.raw);
    assert.ok(propsRes.body.properties.length >= 1);
    for (const p of propsRes.body.properties) {
      assert.equal(p.schedule.overdue, 0);
      assert.equal(p.schedule.pastWindow, 0);
      assert.equal(p.schedule.open, 0);
      assert.equal(p.schedule.doneThisWeek, 0);
      assert.equal(p.schedule.doneThisYear, 0);
      assert.equal(p.schedule.countedTotal, 0);
    }
  });

  it("7. Properties endpoint: bounds match getCommunityBounds, empty has center null, views match, cache invalidates on layer update", async () => {
    // Insert known asset types for this test
    const suffix = randomUUID().slice(0, 6);
    const commType = `t_comm_${suffix}`;
    const irrType = `t_irr_${suffix}`;
    const treeType = `t_tree_${suffix}`;
    const snowType = `t_snow_${suffix}`;
    const otherType = `t_other_${suffix}`;
    await client.query(
      `INSERT INTO asset_types (key, label, layer_key, sub_layer_key, is_active, sort_order)
       VALUES ($1::varchar, 'Test Comm', 'community', $1::text, true, 1),
              ($2::varchar, 'Test Irr', 'irrigation', $2::text, true, 2),
              ($3::varchar, 'Test Tree', 'trees', $3::text, true, 3),
              ($4::varchar, 'Test Snow', 'snow', $4::text, true, 4),
              ($5::varchar, 'Test Other', 'other', $5::text, true, 5)`,
      [commType, irrType, treeType, snowType, otherType],
    );

    // Create active assets in communityA (including a non-group layer type and an archived asset)
    await client.query(
      `INSERT INTO assets (community_id, asset_type, label, is_archived, created_by)
       VALUES ($1, $2, 'A1', false, $7),
              ($1, $2, 'A2', false, $7),
              ($1, $3, 'I1', false, $7),
              ($1, $4, 'T1', false, $7),
              ($1, $5, 'S1', false, $7),
              ($1, $6, 'U1', false, $7),
              ($1, $2, 'Archived', true, $7)`,
      [communityA.id, commType, irrType, treeType, snowType, otherType, admin.id],
    );

    const geo1 = JSON.stringify({
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        id: "f1",
        properties: { name: "Point 1" },
        geometry: { type: "Point", coordinates: [-105.0, 40.0] },
      }],
    });
    const layer = await api.storage.createMapLayer({
      communityId: communityA.id,
      layerKey: "outline",
      subLayerKey: "community_boundary",
      displayName: "Boundary",
      sourceFormat: "geojson",
      geojsonData: geo1,
    });

    const expectedBounds1 = await api.storage.getCommunityBounds(communityA.id);
    assert.ok(expectedBounds1);

    const props1 = await request("/api/app/dashboard/properties", admin);
    assert.equal(props1.status, 200);
    const pA1 = props1.body.properties.find((p: any) => p.id === communityA.id);
    const pB1 = props1.body.properties.find((p: any) => p.id === communityB.id);
    assert.ok(pA1 && pB1);

    assert.deepEqual(pA1.center, expectedBounds1.center);
    assert.deepEqual(pA1.bounds, expectedBounds1.bounds);
    const warm = await request(properties, admin);
    assert.deepEqual(warm.body.properties.find((p: any) => p.id === communityA.id).bounds, expectedBounds1.bounds);
    assert.equal(pB1.center, null);
    assert.equal(pB1.bounds, null);

    // Asset counts: 2 comm + 1 irr + 1 tree + 1 snow + 1 unknown = 6 active (archived excluded)
    assert.equal(pA1.assetCount, 6);
    assert.deepEqual(pA1.views, { community: 2, irrigation: 1, trees: 1, snow: 1, buildings: 0, pavement: 0, amenities: 0, site: 0 });
    assert.equal(pA1.layerCount, 1);

    // Update the layer via PATCH /api/map-layers/:id -> must invalidate bounds cache!
    const geo2 = JSON.stringify({
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        id: "f1",
        properties: { name: "Point 2" },
        geometry: { type: "Point", coordinates: [-104.5, 39.5] },
      }],
    });
    const patchRes = await request(`/api/map-layers/${layer.id}`, admin, "PATCH", {
      version: layer.version,
      geojsonData: geo2,
    });
    assert.equal(patchRes.status, 200, patchRes.raw);

    const expectedBounds2 = await api.storage.getCommunityBounds(communityA.id);
    assert.notDeepEqual(expectedBounds2.center, expectedBounds1.center);

    const props2 = await request("/api/app/dashboard/properties", admin);
    assert.equal(props2.status, 200);
    const pA2 = props2.body.properties.find((p: any) => p.id === communityA.id);
    assert.deepEqual(pA2.center, expectedBounds2.center, "Bounds cache must be invalidated after layer update");
    assert.deepEqual(pA2.bounds, expectedBounds2.bounds);
  });

  it("8. Access denials: map_creator and client_admin get 403; HOA roles asking for another communityId still get their own", async () => {
    for (const denied of [mapCreator, portfolioClient]) {
      const r1 = await request("/api/app/dashboard/properties", denied);
      assert.equal(r1.status, 403);
      const r2 = await request("/api/app/dashboard", denied);
      assert.equal(r2.status, 403);
    }

    for (const hoaUser of [hoaAdmin, boardMember]) {
      const res = await request(`/api/app/dashboard?communityId=${communityB.id}`, hoaUser);
      assert.equal(res.status, 200, res.raw);
      assert.equal(res.body.scope.kind, "property");
      assert.equal(res.body.scope.communityId, communityA.id, "HOA user must always get their own community");
    }

    // Non-member requesting another property gets 403
    const outsiderRes = await request(`/api/app/dashboard?communityId=${communityB.id}`, crew);
    assert.equal(outsiderRes.status, 403);
  });

  it("9. Performance: staff overview completes quickly with warm bounds cache (logged)", async () => {
    // Warm cache via properties call
    const warmRes = await request("/api/app/dashboard/properties", admin);
    assert.equal(warmRes.status, 200);

    const t0 = performance.now();
    const [propsRes, dashRes] = await Promise.all([
      request("/api/app/dashboard/properties", admin),
      request("/api/app/dashboard", admin),
    ]);
    const elapsedMs = performance.now() - t0;

    assert.equal(propsRes.status, 200);
    assert.equal(dashRes.status, 200);
    console.log(`[D1b perf] Staff overview (warm bounds cache): ${elapsedMs.toFixed(1)}ms`);
    // Brief: log the time; do not fail CI on slow machines, but verify sanity
    assert.ok(Number.isFinite(elapsedMs));
  });
});
