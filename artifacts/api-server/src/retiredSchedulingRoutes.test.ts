import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import express from "express";
import { registerTaskScheduleRoutes } from "./routes/taskSchedules";
import { registerServiceScheduleRoutes } from "./routes/serviceSchedules";
import { registerImportRoutes } from "./routes/imports";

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
