import assert from "node:assert/strict";
import { before, after, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { once } from "node:events";
import express from "express";
import session from "express-session";
import bcrypt from "bcryptjs";
import { inArray } from "drizzle-orm";
import { db } from "./db";
import { users, communities, organizations, tasks } from "@workspace/db";
import { loadCurrentUser, enforceOrgScoping, registerAuthRoutes } from "./auth";
import { registerUserRoutes } from "./routes/users";
import { registerPortfolioRoutes } from "./routes/portfolio";
import { registerPortfolioWorkOrderRoutes } from "./routes/portfolioWorkOrders";
import { registerObjectRoutes } from "./routes/objects";
import { registerCommunityRoutes } from "./routes/communities";

describe("U2 Commercial Viewer role — read parity, write refusals, org scoping, role transitions", () => {
  const tag = randomUUID().slice(0, 8);
  const createdUserIds: string[] = [];
  const createdCommunityIds: string[] = [];
  const createdOrgIds: string[] = [];
  const createdTaskIds: string[] = [];

  let server: Server;
  let base: string;
  let adminCookie: string;
  let managerCookie: string;
  let viewerCookie: string;
  let orgAId: string;
  let orgBId: string;
  let branchAId: string;
  let branchBId: string;
  let managerId: string;
  let viewerId: string;
  let contractorId: string;
  let workOrderId: string;

  async function req(
    method: string,
    path: string,
    body?: unknown,
    cookie?: string,
  ): Promise<{ status: number; json: any; cookie: string | null }> {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    const setCookie = res.headers.get("set-cookie");
    return { status: res.status, json, cookie: setCookie ? setCookie.split(";")[0] : null };
  }

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, "production", "Refusing production DB tests");

    const app = express();
    app.use(express.json());
    app.use(
      session({
        secret: "u2-test-secret",
        resave: false,
        saveUninitialized: false,
        cookie: { secure: false, httpOnly: true },
      }),
    );
    app.use(loadCurrentUser);
    app.use("/api", enforceOrgScoping);
    registerAuthRoutes(app);
    registerUserRoutes(app);
    registerCommunityRoutes(app);
    registerPortfolioRoutes(app);
    registerPortfolioWorkOrderRoutes(app);
    registerObjectRoutes(app);

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    base = `http://127.0.0.1:${addr.port}`;

    const [orgA] = await db.insert(organizations).values({ name: `U2 Org A ${tag}` }).returning();
    const [orgB] = await db.insert(organizations).values({ name: `U2 Org B ${tag}` }).returning();
    orgAId = orgA.id;
    orgBId = orgB.id;
    createdOrgIds.push(orgAId, orgBId);

    const [bA] = await db
      .insert(communities)
      .values({ name: `U2 Branch A ${tag}`, organizationId: orgAId, code: `A-${tag}` })
      .returning();
    const [bB] = await db
      .insert(communities)
      .values({ name: `U2 Branch B ${tag}`, organizationId: orgBId, code: `B-${tag}` })
      .returning();
    branchAId = bA.id;
    branchBId = bB.id;
    createdCommunityIds.push(branchAId, branchBId);

    const pwHash = await bcrypt.hash("cedar-granite-412", 10);
    const [admin] = await db
      .insert(users)
      .values({
        username: `u2-admin-${tag}@vrtsync.test`,
        password: pwHash,
        displayName: "U2 Admin",
        role: "admin",
        isActive: true,
        mustChangePassword: false,
      })
      .returning();
    const [manager] = await db
      .insert(users)
      .values({
        username: `u2-mgr-${tag}@vrtsync.test`,
        password: pwHash,
        displayName: "U2 Manager",
        role: "client_admin",
        organizationId: orgAId,
        isActive: true,
        mustChangePassword: false,
      })
      .returning();
    const [viewer] = await db
      .insert(users)
      .values({
        username: `u2-viewer-${tag}@vrtsync.test`,
        password: pwHash,
        displayName: "U2 Viewer",
        role: "commercial_viewer",
        organizationId: orgAId,
        isActive: true,
        mustChangePassword: false,
      })
      .returning();
    const [contractor] = await db
      .insert(users)
      .values({
        username: `u2-crew-${tag}@vrtsync.test`,
        password: pwHash,
        displayName: "U2 Crew",
        role: "contractor",
        isActive: true,
        mustChangePassword: false,
      })
      .returning();

    managerId = manager.id;
    viewerId = viewer.id;
    contractorId = contractor.id;
    createdUserIds.push(admin.id, managerId, viewerId, contractorId);

    const [wo] = await db
      .insert(tasks)
      .values({
        communityId: branchAId,
        title: `U2 Seed WO ${tag}`,
        createdBy: managerId,
        status: "pending",
      })
      .returning();
    workOrderId = wo.id;
    createdTaskIds.push(workOrderId);

    const aLogin = await req("POST", "/api/auth/login", {
      username: `u2-admin-${tag}@vrtsync.test`,
      password: "cedar-granite-412",
    });
    assert.equal(aLogin.status, 200);
    adminCookie = aLogin.cookie!;

    const mLogin = await req("POST", "/api/auth/login", {
      username: `u2-mgr-${tag}@vrtsync.test`,
      password: "cedar-granite-412",
    });
    assert.equal(mLogin.status, 200);
    managerCookie = mLogin.cookie!;

    const vLogin = await req("POST", "/api/auth/login", {
      username: `u2-viewer-${tag}@vrtsync.test`,
      password: "cedar-granite-412",
    });
    assert.equal(vLogin.status, 200);
    viewerCookie = vLogin.cookie!;
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (createdCommunityIds.length) await db.delete(tasks).where(inArray(tasks.communityId, createdCommunityIds));
    if (createdTaskIds.length) await db.delete(tasks).where(inArray(tasks.id, createdTaskIds));
    if (createdUserIds.length) await db.delete(users).where(inArray(users.id, createdUserIds));
    if (createdCommunityIds.length) await db.delete(communities).where(inArray(communities.id, createdCommunityIds));
    if (createdOrgIds.length) await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
  });

  it("1. viewer of org A reads the same portfolio endpoints as manager of org A", async () => {
    const endpoints = [
      "/api/portfolio/me",
      "/api/portfolio/dashboard",
      "/api/portfolio/branches",
      `/api/portfolio/branches/${branchAId}`,
      "/api/portfolio/map",
      "/api/portfolio/analytics",
      "/api/portfolio/water-savings",
      "/api/portfolio/work-orders",
      "/api/portfolio/groups",
      "/api/portfolio/group-sets",
    ];
    for (const ep of endpoints) {
      const mRes = await req("GET", ep, undefined, managerCookie);
      const vRes = await req("GET", ep, undefined, viewerCookie);
      assert.equal(mRes.status, 200, `manager failed on ${ep}: ${JSON.stringify(mRes.json)}`);
      assert.equal(vRes.status, 200, `viewer failed on ${ep}: ${JSON.stringify(vRes.json)}`);
    }
  });

  it("2. every guarded client write endpoint returns 403 for viewer and remains reachable for manager", async () => {
    const fakeId = "00000000-0000-0000-0000-000000000001";
    const writes: Array<[string, string, unknown]> = [
      // 3 water-savings scenario routes
      ["POST", "/api/portfolio/water-savings/scenarios", { name: "Test", targetIds: [] }],
      ["PATCH", `/api/portfolio/water-savings/scenarios/${fakeId}`, { name: "Rename" }],
      ["DELETE", `/api/portfolio/water-savings/scenarios/${fakeId}`, undefined],
      // 4 group routes
      ["POST", "/api/portfolio/groups", { name: "Group X" }],
      ["PATCH", `/api/portfolio/groups/${fakeId}`, { name: "Group Y" }],
      ["DELETE", `/api/portfolio/groups/${fakeId}`, undefined],
      ["PUT", `/api/portfolio/groups/${fakeId}/members`, { communityIds: [] }],
      // 3 group-set routes
      ["POST", "/api/portfolio/group-sets", { name: "Set X" }],
      ["PATCH", `/api/portfolio/group-sets/${fakeId}`, { name: "Set Y" }],
      ["DELETE", `/api/portfolio/group-sets/${fakeId}`, undefined],
      // 7 work-order routes
      ["POST", "/api/portfolio/work-orders", { communityId: branchAId, title: "Fix" }],
      ["POST", `/api/portfolio/work-orders/${workOrderId}/approve`, {}],
      ["PATCH", `/api/portfolio/work-orders/${workOrderId}`, { title: "Updated" }],
      ["POST", `/api/portfolio/work-orders/${workOrderId}/cancel`, {}],
      ["POST", `/api/portfolio/work-orders/${workOrderId}/decline`, {}],
      ["POST", `/api/portfolio/work-orders/${workOrderId}/comments`, { body: "Hi" }],
      ["POST", `/api/portfolio/work-orders/${workOrderId}/photos`, { objectPath: "/objects/x" }],
      // 3 object upload/delete/confirm routes
      ["POST", "/api/objects/upload", {}],
      ["DELETE", "/api/objects", { objectPaths: ["/objects/x"] }],
      ["POST", "/api/objects/confirm", { uploadURL: "https://example.com/x" }],
    ];

    for (const [method, ep, body] of writes) {
      const vRes = await req(method, ep, body, viewerCookie);
      assert.equal(vRes.status, 403, `viewer must get 403 on ${method} ${ep}, got ${vRes.status}`);
      assert.equal(vRes.json?.message, "Commercial Viewers can view only.", `wrong message on ${method} ${ep}`);

      const mRes = await req(method, ep, body, managerCookie);
      assert.notEqual(
        mRes.json?.message,
        "Commercial Viewers can view only.",
        `manager must not be blocked by viewer guard on ${method} ${ep}`,
      );
    }

    // Verify manager can actually create & delete a group end-to-end
    const createdGroup = await req("POST", "/api/portfolio/groups", { name: `Mgr Group ${tag}` }, managerCookie);
    assert.equal(createdGroup.status, 201);
    const delGroup = await req("DELETE", `/api/portfolio/groups/${createdGroup.json.id}`, undefined, managerCookie);
    assert.ok(delGroup.status === 200 || delGroup.status === 204);
  });

  it("3. viewer cannot read org B data", async () => {
    const crossBranch = await req("GET", `/api/portfolio/branches/${branchBId}`, undefined, viewerCookie);
    assert.ok(crossBranch.status === 403 || crossBranch.status === 404);

    const crossOrgParam = await req("GET", `/api/portfolio/dashboard?organizationId=${orgBId}`, undefined, viewerCookie);
    assert.equal(crossOrgParam.status, 403);

    const crossComm = await req("GET", `/api/communities/${branchBId}`, undefined, viewerCookie);
    assert.equal(crossComm.status, 403);
  });

  it("4. role change: manager <-> viewer keeps organizationId; viewer -> contractor and contractor -> viewer are refused", async () => {
    const toManager = await req("PUT", `/api/users/${viewerId}/role`, { role: "client_admin" }, adminCookie);
    assert.equal(toManager.status, 200);
    assert.equal(toManager.json.role, "client_admin");
    assert.equal(toManager.json.organizationId, orgAId);

    const backToViewer = await req("PUT", `/api/users/${viewerId}/role`, { role: "commercial_viewer" }, adminCookie);
    assert.equal(backToViewer.status, 200);
    assert.equal(backToViewer.json.role, "commercial_viewer");
    assert.equal(backToViewer.json.organizationId, orgAId);

    const viewerToCrew = await req("PUT", `/api/users/${viewerId}/role`, { role: "contractor" }, adminCookie);
    assert.equal(viewerToCrew.status, 400);
    assert.equal(viewerToCrew.json.error, "Commercial people can only switch between Commercial Manager and Commercial Viewer.");

    const crewToViewer = await req("PUT", `/api/users/${contractorId}/role`, { role: "commercial_viewer" }, adminCookie);
    assert.equal(crewToViewer.status, 400);
    assert.equal(crewToViewer.json.error, "Add commercial people from Add user so they get a commercial client.");
  });

  it("5. creating a commercial_viewer without organizationId returns 400", async () => {
    const res = await req(
      "POST",
      "/api/admin/users",
      {
        username: `u2-no-org-${tag}@vrtsync.test`,
        password: "maple-ridge-819",
        displayName: "Missing Org Viewer",
        role: "commercial_viewer",
      },
      adminCookie,
    );
    assert.equal(res.status, 400);
    assert.equal(res.json.error, "Commercial roles require a commercial client");
  });

  it("6. viewer can change their own password", async () => {
    // Re-login because role change in test 4 revoked sessions
    const login = await req("POST", "/api/auth/login", {
      username: `u2-viewer-${tag}@vrtsync.test`,
      password: "cedar-granite-412",
    });
    assert.equal(login.status, 200);
    const cookie = login.cookie!;

    const changed = await req(
      "PATCH",
      "/api/auth/me",
      { currentPassword: "cedar-granite-412", newPassword: "willow-creek-904" },
      cookie,
    );
    assert.equal(changed.status, 200);

    const relogin = await req("POST", "/api/auth/login", {
      username: `u2-viewer-${tag}@vrtsync.test`,
      password: "willow-creek-904",
    });
    assert.equal(relogin.status, 200);
  });
});
