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

describe("D1b role-aware app dashboard API (real routes, isolated PostgreSQL fixtures)", () => {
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
    const database = drizzle(client);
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

      // Needs: only open service, NEVER late/pastWindow items, all actions are "View"
      assert.equal(dashRes.body.needs.length, 1);
      assert.equal(dashRes.body.needs[0].title, "Open now service");
      assert.equal(dashRes.body.needs[0].action.label, "View");

      // Coming up: includes 8-day closed item as "Past its window" (wait), excludes 3-day closed item
      const pastItems = dashRes.body.comingUp.filter((c: any) => c.when === "Past its window");
      assert.equal(pastItems.length, 1);
      assert.equal(pastItems[0].text, "Closed 8 days ago");
      assert.equal(pastItems[0].tone, "wait");
      assert.ok(!dashRes.body.comingUp.some((c: any) => c.text === "Closed 3 days ago"));
    }
  });

  it("6. Crew supervisor: tasks only, property picker works, zero schedule items/counts and zero prices or invoices in JSON", async () => {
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

    // Create a task due today assigned to crew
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

      // Task due today appears in needs with action "Start"
      const taskNeed = res.body.needs.find((n: any) => n.title.includes("Fix valve box #4"));
      assert.ok(taskNeed, `Task due today must appear in crew needs for ${url}`);
      assert.equal(taskNeed.action.label, "Start");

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
    assert.equal(pB1.center, null);
    assert.equal(pB1.bounds, null);

    // Asset counts: 2 comm + 1 irr + 1 tree + 1 snow + 1 unknown = 6 active (archived excluded)
    assert.equal(pA1.assetCount, 6);
    assert.deepEqual(pA1.views, { community: 2, irrigation: 1, trees: 1, snow: 1 });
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
