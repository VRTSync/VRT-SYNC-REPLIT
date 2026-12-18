import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import express from "express";
import { loadCurrentUser } from "./auth";
import { pool } from "./db";
import * as storage from "./storage";
import { registerTaskScheduleRoutes } from "./routes/taskSchedules";
import { registerServiceScheduleRoutes } from "./routes/serviceSchedules";
import { registerImportRoutes } from "./routes/imports";
import { registerTaskRoutes } from "./routes/tasks";
import { registerDashboardRoutes } from "./routes/dashboard";
import { registerHoaRoutes } from "./routes/hoa";
import { registerSearchRoutes } from "./routes/search";

const NON_STAFF_ROLES = [
  "property_manager",
  "contractor",
  "contractor_manager",
  "map_creator",
  "hoa_admin",
  "hoa_member",
  "client_admin",
] as const;

const RETIRED_ENDPOINTS: Array<{ method: string; path: string; message: string }> = [
  // Task Auto-Generate (4)
  { method: "POST", path: "/api/task-schedules", message: "Task Auto-Generate has been retired. Use the Schedule instead." },
  { method: "PATCH", path: "/api/task-schedules/sched-1", message: "Task Auto-Generate has been retired. Use the Schedule instead." },
  { method: "DELETE", path: "/api/task-schedules/sched-1", message: "Task Auto-Generate has been retired. Use the Schedule instead." },
  { method: "POST", path: "/api/task-schedules/run-now", message: "Task Auto-Generate has been retired. Use the Schedule instead." },
  // Mowing & Service Days setup (3)
  { method: "POST", path: "/api/communities/comm-1/service-schedules", message: "Mowing & Service Days setup has been retired. Use the Schedule instead." },
  { method: "PATCH", path: "/api/service-schedules/ss-1", message: "Mowing & Service Days setup has been retired. Use the Schedule instead." },
  { method: "DELETE", path: "/api/service-schedules/ss-1", message: "Mowing & Service Days setup has been retired. Use the Schedule instead." },
  // Contract-tasks import (3)
  { method: "POST", path: "/api/admin/import/contract-tasks/parse", message: "Contract task import has been retired. Use the Schedule instead." },
  { method: "POST", path: "/api/admin/import/contract-tasks/preview", message: "Contract task import has been retired. Use the Schedule instead." },
  { method: "POST", path: "/api/admin/import/contract-tasks/commit", message: "Contract task import has been retired. Use the Schedule instead." },
  // Seasonal import (3)
  { method: "POST", path: "/api/admin/import/seasonal/parse", message: "Seasonal data import has been retired. Use the Schedule instead." },
  { method: "POST", path: "/api/admin/import/seasonal/preview", message: "Seasonal data import has been retired. Use the Schedule instead." },
  { method: "POST", path: "/api/admin/import/seasonal/commit", message: "Seasonal data import has been retired. Use the Schedule instead." },
];

describe("SC4a retired scheduling write endpoints", () => {
  it("returns 410 for staff, 403 for non-staff, and 401 when signed out across all 13 endpoints", async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const role = req.headers["x-role"] as string | undefined;
      if (role) {
        req.currentUser = { id: `user-${role}`, role, isActive: true } as any;
        req.session = { userId: `user-${role}` } as any;
      }
      next();
    });
    registerTaskScheduleRoutes(app);
    registerServiceScheduleRoutes(app);
    registerImportRoutes(app);

    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const base = `http://127.0.0.1:${address.port}`;

      assert.equal(RETIRED_ENDPOINTS.length, 13);

      for (const ep of RETIRED_ENDPOINTS) {
        // Signed out -> 401
        const unauth = await fetch(base + ep.path, {
          method: ep.method,
          headers: { "Content-Type": "application/json" },
          ...(ep.method === "DELETE" ? {} : { body: "{}" }),
        });
        assert.equal(unauth.status, 401, `${ep.method} ${ep.path} unauthenticated`);

        // Non-staff -> 403
        for (const role of NON_STAFF_ROLES) {
          const forbidden = await fetch(base + ep.path, {
            method: ep.method,
            headers: { "Content-Type": "application/json", "x-role": role },
            ...(ep.method === "DELETE" ? {} : { body: "{}" }),
          });
          assert.equal(forbidden.status, 403, `${ep.method} ${ep.path} as ${role}`);
        }

        // Staff (admin) -> 410 with { error, retired: true }
        const gone = await fetch(base + ep.path, {
          method: ep.method,
          headers: { "Content-Type": "application/json", "x-role": "admin" },
          ...(ep.method === "DELETE" ? {} : { body: "{}" }),
        });
        assert.equal(gone.status, 410, `${ep.method} ${ep.path} as admin`);
        assert.deepEqual(await gone.json(), { error: ep.message, retired: true });
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("does not start the hourly task generator on boot and logs the retirement message", () => {
    const indexSource = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    assert.doesNotMatch(indexSource, /startSchedulerInterval/);
    assert.match(indexSource, /\[Scheduler\] Task Auto-Generate retired; generator not started/);
  });
});

describe("SC4b retired contract tasks and visit logging", () => {
  it("returns 410 for allowed users and 401 when signed out on POST /api/service-schedules/:id/log", async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const role = req.headers["x-role"] as string | undefined;
      if (role) {
        req.currentUser = { id: `user-${role}`, role, isActive: true } as any;
        req.session = { userId: `user-${role}` } as any;
      }
      next();
    });
    registerServiceScheduleRoutes(app);

    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const base = `http://127.0.0.1:${address.port}`;

      const unauth = await fetch(`${base}/api/service-schedules/ss-1/log`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(unauth.status, 401);

      for (const role of ["admin", "contractor", "contractor_manager"]) {
        const gone = await fetch(`${base}/api/service-schedules/ss-1/log`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-role": role },
          body: "{}",
        });
        assert.equal(gone.status, 410, `POST /log as ${role}`);
        assert.deepEqual(await gone.json(), {
          error: "Visit logging is retired. Contract services are tracked on the Schedule.",
          retired: true,
        });
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("excludes windowed tasks from lists/dashboards/search/summaries, flags retired on detail, refuses writes with 410 after 403, and allows normal task completion", async () => {
    const tag = `sc4b-${randomUUID().slice(0, 8)}`;
    const community = await storage.createCommunity({ name: `SC4b Test ${tag}` });
    const company = await storage.createCompany(`SC4b Co ${tag}`, "contractor");
    const admin = await storage.createUser({
      username: `admin-${tag}`,
      password: "not-a-login",
      displayName: "SC4b Admin",
      role: "admin",
    });
    const crew = await storage.createUser({
      username: `crew-${tag}`,
      password: "not-a-login",
      displayName: "SC4b Crew",
      role: "contractor",
      companyId: company.id,
    } as any);
    const outsider = await storage.createUser({
      username: `outsider-${tag}`,
      password: "not-a-login",
      displayName: "SC4b Outsider",
      role: "contractor",
      companyId: company.id,
    } as any);
    const hoaAdmin = await storage.createUser({
      username: `hoa-${tag}`,
      password: "not-a-login",
      displayName: "SC4b HOA",
      role: "hoa_admin",
      hoaCommunityId: community.id,
    });
    const hoaMember = await storage.createUser({
      username: `hoamem-${tag}`,
      password: "not-a-login",
      displayName: "SC4b HOA Member",
      role: "hoa_member",
      hoaCommunityId: community.id,
    });

    await storage.addCommunityMember(community.id, admin.id);
    await storage.addCommunityMember(community.id, crew.id);
    await storage.addCommunityMember(community.id, hoaAdmin.id);
    await storage.addCommunityMember(community.id, hoaMember.id);

    const schedule = await storage.createServiceSchedule({
      communityId: community.id,
      serviceType: "mowing_visit",
      dayOfWeek: 3,
      isActive: true,
    });

    const normalTask = await storage.createTask({
      communityId: community.id,
      title: `Normal Task ${tag}`,
      assignedTo: crew.id,
      createdBy: admin.id,
      dueDate: new Date(Date.now() + 86_400_000),
      status: "in_progress",
    });

    const windowedTask = await storage.createTask({
      communityId: community.id,
      title: `Windowed Task ${tag}`,
      assignedTo: crew.id,
      createdBy: admin.id,
      windowStart: "2026-04-01",
      windowEnd: "2026-04-30",
      status: "in_progress",
    });

    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.session = { userId: req.headers["x-user"] };
      req.log = { error() {}, info() {}, warn() {} };
      next();
    });
    app.use(loadCurrentUser);
    registerTaskRoutes(app);
    registerDashboardRoutes(app);
    registerHoaRoutes(app);
    registerSearchRoutes(app);

    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;

    const reqJson = async (method: string, path: string, actorId: string, body?: unknown) => {
      const res = await fetch(base + path, {
        method,
        headers: { "x-user": actorId, "Content-Type": "application/json" },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, body: await res.json() };
    };

    try {
      // 2. Lists, dashboards, search, summaries include only normalTask
      const tasksRes = await reqJson("GET", `/api/tasks?communityId=${community.id}`, admin.id);
      assert.equal(tasksRes.status, 200);
      assert.deepEqual(tasksRes.body.map((t: any) => t.id), [normalTask.id]);

      const crewTasksRes = await reqJson("GET", `/api/tasks?communityId=${community.id}`, crew.id);
      assert.equal(crewTasksRes.status, 200);
      assert.deepEqual(crewTasksRes.body.map((t: any) => t.id), [normalTask.id]);

      const pageDataCrew = await reqJson("GET", `/api/tasks/page-data?communityId=${community.id}`, crew.id);
      assert.equal(pageDataCrew.status, 200);
      assert.deepEqual(pageDataCrew.body.activeTasks.map((t: any) => t.id), [normalTask.id]);
      assert.deepEqual(pageDataCrew.body.upcomingScheduled, []);

      const pageDataHoa = await reqJson("GET", `/api/tasks/page-data?communityId=${community.id}`, hoaAdmin.id);
      assert.equal(pageDataHoa.status, 200);
      assert.deepEqual(pageDataHoa.body.upcomingCommunityWork, []);
      assert.deepEqual(pageDataHoa.body.contractorAssignments.map((t: any) => t.id), [normalTask.id]);

      const dashRes = await reqJson("GET", `/api/dashboard?communityId=${community.id}`, admin.id);
      assert.equal(dashRes.status, 200);
      assert.deepEqual(dashRes.body.inWindowTasks, []);
      assert.deepEqual(dashRes.body.comingUpTasks, []);
      assert.ok(!JSON.stringify(dashRes.body).includes(windowedTask.id));

      const roleDashCrew = await reqJson("GET", `/api/dashboard/role?communityId=${community.id}`, crew.id);
      assert.equal(roleDashCrew.status, 200);
      assert.deepEqual(roleDashCrew.body.contractorWork.inWindowTasks, []);
      assert.deepEqual(roleDashCrew.body.contractorWork.comingUpTasks, []);
      assert.deepEqual(roleDashCrew.body.contractorWork.assignedActiveTasks.map((t: any) => t.id), [normalTask.id]);

      const roleDashHoa = await reqJson("GET", `/api/dashboard/role?communityId=${community.id}`, hoaAdmin.id);
      assert.equal(roleDashHoa.status, 200);
      assert.deepEqual(roleDashHoa.body.hoaRequests.upcomingWorkWindows, []);
      assert.deepEqual(roleDashHoa.body.hoaRequests.mowingSchedules, []);

      const roleDashMember = await reqJson("GET", `/api/dashboard/role?communityId=${community.id}`, hoaMember.id);
      assert.equal(roleDashMember.status, 200);
      assert.deepEqual(roleDashMember.body.communityActivity.serviceSchedules, []);
      assert.deepEqual(roleDashMember.body.communityActivity.upcomingCommunityWork.map((t: any) => t.id), [normalTask.id]);

      const hoaDashRes = await reqJson("GET", `/api/hoa/dashboard`, hoaAdmin.id);
      assert.equal(hoaDashRes.status, 200);
      assert.deepEqual(hoaDashRes.body.mowingSchedules, []);
      assert.deepEqual(hoaDashRes.body.upcomingTasks.map((t: any) => t.id), [normalTask.id]);

      const searchRes = await reqJson("GET", `/api/search?q=${encodeURIComponent(tag)}&types=task&communityId=${community.id}`, admin.id);
      assert.equal(searchRes.status, 200);
      assert.deepEqual(searchRes.body.map((r: any) => r.id), [normalTask.id]);

      const cardSummaries = await storage.getCommunityCardSummaries();
      assert.equal(cardSummaries[community.id]?.tasksCount, 1);

      const adminSummary = await storage.getAdminSummary(community.id);
      assert.equal(adminSummary.tasksCount, 1);

      // 3. GET /api/tasks/:id and /detail for windowed task returns 200 with retired: true
      const retiredGet = await reqJson("GET", `/api/tasks/${windowedTask.id}`, crew.id);
      assert.equal(retiredGet.status, 200);
      assert.equal(retiredGet.body.id, windowedTask.id);
      assert.equal(retiredGet.body.retired, true);

      const retiredDetail = await reqJson("GET", `/api/tasks/${windowedTask.id}/detail`, crew.id);
      assert.equal(retiredDetail.status, 200);
      assert.equal(retiredDetail.body.task.retired, true);

      const normalGet = await reqJson("GET", `/api/tasks/${normalTask.id}`, crew.id);
      assert.equal(normalGet.status, 200);
      assert.equal(normalGet.body.retired, false);

      // 4. PUT, /complete, /attachments on windowed task return 410 for allowed user and 403 for outsider
      const retiredBody = { error: "This contract service moved to the Schedule.", retired: true };

      const putRetired = await reqJson("PUT", `/api/tasks/${windowedTask.id}`, crew.id, {
        version: windowedTask.version,
        status: "in_progress",
      });
      assert.equal(putRetired.status, 410);
      assert.deepEqual(putRetired.body, retiredBody);

      const completeRetired = await reqJson("POST", `/api/tasks/${windowedTask.id}/complete`, crew.id, {
        version: windowedTask.version,
        employeeSignOffName: "Crew",
      });
      assert.equal(completeRetired.status, 410);
      assert.deepEqual(completeRetired.body, retiredBody);

      const attachRetired = await reqJson("POST", `/api/tasks/${windowedTask.id}/attachments`, crew.id, {
        uploadURL: "https://example.com/fake",
        idempotencyKey: randomUUID(),
      });
      assert.equal(attachRetired.status, 410);
      assert.deepEqual(attachRetired.body, retiredBody);

      // Outsider without access still gets 403
      assert.equal((await reqJson("PUT", `/api/tasks/${windowedTask.id}`, outsider.id, { version: 1, status: "in_progress" })).status, 403);
      assert.equal((await reqJson("POST", `/api/tasks/${windowedTask.id}/complete`, outsider.id, { version: 1, employeeSignOffName: "Out" })).status, 403);
      assert.equal((await reqJson("POST", `/api/tasks/${windowedTask.id}/attachments`, outsider.id, { uploadURL: "x", idempotencyKey: "k" })).status, 403);

      // 5. Normal task can still be completed
      const completeNormal = await reqJson("POST", `/api/tasks/${normalTask.id}/complete`, crew.id, {
        version: normalTask.version,
        employeeSignOffName: "Crew Member",
        notes: "Finished normal work",
      });
      assert.equal(completeNormal.status, 200);
      assert.equal(completeNormal.body.task.status, "completed");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      // Clean up test fixtures so dev DB counts remain identical
      await pool.query("DELETE FROM task_completions WHERE task_id = ANY($1)", [[normalTask.id, windowedTask.id]]);
      await pool.query("DELETE FROM tasks WHERE id = ANY($1)", [[normalTask.id, windowedTask.id]]);
      await pool.query("DELETE FROM service_schedules WHERE id = $1", [schedule.id]);
      await pool.query("DELETE FROM community_members WHERE community_id = $1", [community.id]);
      await pool.query("DELETE FROM users WHERE id = ANY($1)", [[admin.id, crew.id, outsider.id, hoaAdmin.id, hoaMember.id]]);
      await pool.query("DELETE FROM communities WHERE id = $1", [community.id]);
      await pool.query("DELETE FROM companies WHERE id = $1", [company.id]);
    }
  });
});
