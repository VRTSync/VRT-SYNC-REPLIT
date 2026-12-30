import assert from "node:assert/strict";
import { before, after, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { once } from "node:events";
import express from "express";
import session from "express-session";
import bcrypt from "bcryptjs";
import { inArray, eq } from "drizzle-orm";
import { db, pool } from "./db";
import { users, communities, communityMembers, companies, organizations } from "@workspace/db";
import { loadCurrentUser, requirePasswordChosen, registerAuthRoutes } from "./auth";
import { registerUserRoutes } from "./routes/users";
import { registerPeopleRoutes } from "./routes/people";
import { registerCommunityRoutes } from "./routes/communities";
import { passwordProblem } from "./routes/userRules";

describe("U1a account rules, first-sign-in password flow, and Users page API", () => {
  const tag = randomUUID().slice(0, 8);
  const createdUserIds: string[] = [];
  const createdCommunityIds: string[] = [];
  const createdCompanyIds: string[] = [];
  const createdOrgIds: string[] = [];

  let server: Server;
  let base: string;
  let adminCookie: string;
  let pmCookie: string;
  let commA: string;
  let commB: string;
  let commC: string;
  let contractorCompanyId: string;
  let orgId: string;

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
    const setCookie = res.headers.get("set-cookie");
    const nextCookie = setCookie ? setCookie.split(";")[0] : null;
    const json = await res.json().catch(() => null);
    return { status: res.status, json, cookie: nextCookie };
  }

  async function loginAs(username: string, password: string) {
    return req("POST", "/api/auth/login", { username, password });
  }

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, "production", "Refusing production database tests");

    const app = express();
    app.use(express.json());
    app.use(session({
      secret: "u1a-test-secret",
      resave: false,
      saveUninitialized: false,
    }));
    app.use(loadCurrentUser);
    app.use(requirePasswordChosen);
    registerAuthRoutes(app);
    registerUserRoutes(app);
    registerPeopleRoutes(app);
    registerCommunityRoutes(app);

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${(server.address() as any).port}`;

    const pwHash = await bcrypt.hash("granite-cedar-412", 10);

    const [cA] = await db.insert(communities).values({ name: `U1a Alpha ${tag}` }).returning();
    const [cB] = await db.insert(communities).values({ name: `U1a Beta ${tag}` }).returning();
    const [cC] = await db.insert(communities).values({ name: `U1a Gamma ${tag}` }).returning();
    commA = cA.id; commB = cB.id; commC = cC.id;
    createdCommunityIds.push(commA, commB, commC);

    const [comp] = await db.insert(companies).values({
      name: `U1a Grounds ${tag}`,
      normalizedName: `u1a grounds ${tag}`,
      kind: "contractor",
      isActive: true,
    }).returning();
    contractorCompanyId = comp.id;
    createdCompanyIds.push(contractorCompanyId);

    const [org] = await db.insert(organizations).values({
      name: `U1a Client Org ${tag}`,
    }).returning();
    orgId = org.id;
    createdOrgIds.push(orgId);

    const [adminUser] = await db.insert(users).values({
      username: `u1a-admin-${tag}@vrtsync.test`,
      password: pwHash,
      displayName: `U1a Admin ${tag}`,
      role: "admin",
      isActive: true,
      mustChangePassword: false,
    }).returning();
    createdUserIds.push(adminUser.id);

    const [pmUser] = await db.insert(users).values({
      username: `u1a-pm-${tag}@vrtsync.test`,
      password: pwHash,
      displayName: `U1a PM ${tag}`,
      role: "property_manager",
      isActive: true,
      mustChangePassword: false,
    }).returning();
    createdUserIds.push(pmUser.id);
    await db.insert(communityMembers).values({ userId: pmUser.id, communityId: commA });

    const adminLogin = await loginAs(adminUser.username, "granite-cedar-412");
    assert.equal(adminLogin.status, 200);
    adminCookie = adminLogin.cookie!;

    const pmLogin = await loginAs(pmUser.username, "granite-cedar-412");
    assert.equal(pmLogin.status, 200);
    pmCookie = pmLogin.cookie!;
  });

  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (createdUserIds.length) {
      await db.delete(communityMembers).where(inArray(communityMembers.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    if (createdCommunityIds.length) {
      await db.delete(communityMembers).where(inArray(communityMembers.communityId, createdCommunityIds));
      await db.delete(communities).where(inArray(communities.id, createdCommunityIds));
    }
    if (createdCompanyIds.length) {
      await db.delete(companies).where(inArray(companies.id, createdCompanyIds));
    }
    if (createdOrgIds.length) {
      await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
    }
  });

  it("1. passwordProblem enforces length, username equality, common list, and repeated chars", () => {
    assert.equal(passwordProblem("12345678901"), "Password must be at least 12 characters.");
    assert.equal(passwordProblem("1234567890ab"), null);
    assert.ok(passwordProblem("Password123") !== null);
    assert.equal(passwordProblem("passwordpassword"), "That password is too common. Choose another.");
    assert.equal(
      passwordProblem("Alex@Example.com", "alex@example.com"),
      "Password can't be the same as the email or username.",
    );
    assert.equal(passwordProblem("aaaaaaaaaaaa"), "That password is too common. Choose another.");
    assert.equal(passwordProblem("granite-cedar-412"), null);
  });

  it("a person changes their own name without a password, and a password still needs the old one", async () => {
    const named = await req("PATCH", "/api/auth/me", { displayName: "  New Name  " }, pmCookie);
    assert.equal(named.status, 200);
    assert.equal(named.json.displayName, "New Name");
    assert.equal(named.json.password, undefined);
    for (const displayName of ["   ", "x".repeat(121), 5]) assert.equal((await req("PATCH", "/api/auth/me", { displayName }, pmCookie)).status, 400);
    for (const body of [{ newPassword: "granite-cedar-413" }, { newPassword: "granite-cedar-413", currentPassword: "wrong" }])
      assert.equal((await req("PATCH", "/api/auth/me", body, pmCookie)).status, 400);
  });

  it("2. every password-setting route rejects 'password' with 400 and the message", async () => {
    const reg = await req("POST", "/api/auth/register", {
      username: `u1a-reg-${tag}@vrtsync.test`,
      password: "password",
      displayName: "Reg Test",
    });
    assert.equal(reg.status, 400);
    assert.equal(reg.json.message, "Password must be at least 12 characters.");

    const mePatch = await req("PATCH", "/api/auth/me", {
      currentPassword: "granite-cedar-412",
      newPassword: "password",
    }, adminCookie);
    assert.equal(mePatch.status, 400);
    assert.equal(mePatch.json.message, "Password must be at least 12 characters.");

    const adminCreate = await req("POST", "/api/admin/users", {
      username: `u1a-badpw-${tag}@vrtsync.test`,
      password: "password",
      displayName: "Bad Pw",
      role: "contractor",
    }, adminCookie);
    assert.equal(adminCreate.status, 400);
    assert.equal(adminCreate.json.error, "Password must be at least 12 characters.");

    const adminPatch = await req("PATCH", `/api/admin/users/${createdUserIds[1]}`, {
      newPassword: "password",
    }, adminCookie);
    assert.equal(adminPatch.status, 400);
    assert.equal(adminPatch.json.error, "Password must be at least 12 characters.");

    const portalCreate = await req("POST", "/api/app/people", {
      email: `u1a-portal-bad-${tag}@vrtsync.test`,
      password: "password",
      name: "Portal Bad",
      role: "hoa_member",
      communityId: commA,
    }, pmCookie);
    assert.equal(portalCreate.status, 400);
    assert.equal(portalCreate.json.error, "Password must be at least 12 characters.");
  });

  it("3. first sign-in flow: default flag, 403 guard, different-password rule, skip flag, and reset", async () => {
    const email = `u1a-first-${tag}@vrtsync.test`;
    const tempPw = "temp-cedar-101";
    const newPw = "chosen-pine-202";

    const created = await req("POST", "/api/admin/users", {
      username: email,
      password: tempPw,
      displayName: "First Signin",
      role: "contractor",
    }, adminCookie);
    assert.equal(created.status, 201);
    assert.equal(created.json.mustChangePassword, true);
    createdUserIds.push(created.json.id);

    const login = await loginAs(email, tempPw);
    assert.equal(login.status, 200);
    assert.equal(login.json.mustChangePassword, true);
    const userCookie = login.cookie!;

    const blocked = await req("GET", "/api/communities", undefined, userCookie);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.code, "PASSWORD_CHANGE_REQUIRED");

    const me = await req("GET", "/api/auth/me", undefined, userCookie);
    assert.equal(me.status, 200);
    assert.equal(me.json.user.mustChangePassword, true);

    const samePw = await req("PATCH", "/api/auth/me", {
      currentPassword: tempPw,
      newPassword: tempPw,
    }, userCookie);
    assert.equal(samePw.status, 400);
    assert.equal(samePw.json.message, "Choose a password different from the temporary one.");

    const changed = await req("PATCH", "/api/auth/me", {
      currentPassword: tempPw,
      newPassword: newPw,
    }, userCookie);
    assert.equal(changed.status, 200);
    assert.equal(changed.json.mustChangePassword, false);

    const allowed = await req("GET", "/api/communities", undefined, userCookie);
    assert.equal(allowed.status, 200);

    // Admin create with mustChangePassword: false
    const skipRes = await req("POST", "/api/admin/users", {
      username: `u1a-skip-${tag}@vrtsync.test`,
      password: "skip-cedar-303",
      displayName: "Skip Flag",
      role: "contractor",
      mustChangePassword: false,
    }, adminCookie);
    assert.equal(skipRes.status, 201);
    assert.equal(skipRes.json.mustChangePassword, false);
    createdUserIds.push(skipRes.json.id);

    // Admin password reset sets the flag again
    const reset = await req("PATCH", `/api/admin/users/${created.json.id}`, {
      newPassword: "reset-spruce-404",
    }, adminCookie);
    assert.equal(reset.status, 200);
    assert.equal(reset.json.mustChangePassword, true);
  });

  it("4. GET /api/admin/users/overview returns all relations, hides passwords, denies non-admin, uses fixed queries for 30+ users", async () => {
    const denied = await req("GET", "/api/admin/users/overview", undefined, pmCookie);
    assert.equal(denied.status, 403);

    // Create 30 users to verify fixed query count (no N+1)
    const pwHash = await bcrypt.hash("bulk-cedar-505", 10);
    const bulkUsers = Array.from({ length: 30 }, (_, i) => ({
      username: `u1a-bulk-${i}-${tag}@vrtsync.test`,
      password: pwHash,
      displayName: `Bulk User ${String(i).padStart(2, "0")}`,
      role: "contractor" as const,
      companyId: contractorCompanyId,
      isActive: true,
      mustChangePassword: false,
    }));
    const inserted = await db.insert(users).values(bulkUsers).returning({ id: users.id });
    for (const row of inserted) createdUserIds.push(row.id);
    await db.insert(communityMembers).values(inserted.map(u => ({ userId: u.id, communityId: commA })));

    let queryCount = 0;
    const origQuery = pool.query.bind(pool);
    (pool as any).query = (...args: any[]) => {
      queryCount++;
      return (origQuery as any)(...args);
    };
    const t0 = performance.now();
    let ov: { status: number; json: any; cookie: string | null };
    try {
      ov = await req("GET", "/api/admin/users/overview", undefined, adminCookie);
    } finally {
      (pool as any).query = origQuery;
    }
    const elapsedMs = performance.now() - t0;
    console.log(`[U1a overview] users=${ov.json.users.length}, queries=${queryCount}, elapsed=${elapsedMs.toFixed(1)}ms`);

    assert.equal(ov.status, 200);
    assert.ok(ov.json.users.length >= 32);
    // 1 query for loadCurrentUser + 5 grouped queries in getAdminUsersOverview = 6 total
    assert.ok(queryCount <= 7, `Expected fixed query count <= 7, got ${queryCount}`);
    const serialized = JSON.stringify(ov.json);
    assert.ok(!serialized.includes('"password"'), "password key must never appear in overview response");

    const sample = ov.json.users.find((u: any) => u.id === inserted[0].id);
    assert.ok(sample);
    assert.equal(sample.companyName, `U1a Grounds ${tag}`);
    assert.equal(sample.hasEmail, true);
    assert.equal(sample.propertyCount, 1);
    assert.deepEqual(sample.properties, [{ id: commA, name: `U1a Alpha ${tag}` }]);
    const coOverview = ov.json.companies.find((c: any) => c.id === contractorCompanyId);
    assert.ok(coOverview && coOverview.userCount >= 30);
    assert.equal(typeof coOverview.activeUserCount, "number");
    assert.ok(coOverview.activeUserCount >= 30);
    assert.equal(typeof coOverview.currentContractCount, "number");
    assert.ok(ov.json.organizations.some((o: any) => o.id === orgId));
    assert.ok(ov.json.communities.some((c: any) => c.id === commA));
  });

  it("5. POST /api/admin/users enforces email, transactional communityIds, and eligible roles", async () => {
    const nonEmail = await req("POST", "/api/admin/users", {
      username: `not-an-email-${tag}`,
      password: "granite-cedar-412",
      displayName: "No Email",
      role: "contractor",
    }, adminCookie);
    assert.equal(nonEmail.status, 400);
    assert.equal(nonEmail.json.error, "Use the person's email address as their sign-in name.");

    const amEmail = `U1A-AM-${tag}@vrtsync.test`;
    const amRes = await req("POST", "/api/admin/users", {
      username: amEmail,
      password: "granite-cedar-412",
      displayName: "Account Mgr",
      role: "contractor_manager",
      companyId: contractorCompanyId,
      communityIds: [commA, commB],
    }, adminCookie);
    assert.equal(amRes.status, 201);
    assert.equal(amRes.json.username, amEmail.toLowerCase());
    assert.equal(amRes.json.communityCount, 2);
    createdUserIds.push(amRes.json.id);

    const rows = await db.select().from(communityMembers).where(eq(communityMembers.userId, amRes.json.id));
    assert.equal(rows.length, 2);

    // Bad communityId rolls back user + memberships
    const rollbackEmail = `u1a-rollback-${tag}@vrtsync.test`;
    const badComm = await req("POST", "/api/admin/users", {
      username: rollbackEmail,
      password: "granite-cedar-412",
      displayName: "Should Rollback",
      role: "contractor",
      communityIds: [commA, "00000000-0000-0000-0000-000000000000"],
    }, adminCookie);
    assert.equal(badComm.status, 400);
    assert.equal(badComm.json.error, "Property not found");
    const [ghost] = await db.select().from(users).where(eq(users.username, rollbackEmail));
    assert.equal(ghost, undefined);

    // communityIds on HOA role returns 400
    const hoaWithComms = await req("POST", "/api/admin/users", {
      username: `u1a-hoa-bad-${tag}@vrtsync.test`,
      password: "granite-cedar-412",
      displayName: "HOA Bad",
      role: "hoa_member",
      hoaCommunityId: commA,
      communityIds: [commB],
    }, adminCookie);
    assert.equal(hoaWithComms.status, 400);
    assert.equal(
      hoaWithComms.json.error,
      "Properties can only be set for crew supervisors, account managers and property managers.",
    );
  });

  it("6. PUT /api/admin/users/:id/communities replaces set atomically and rejects bad ids or HOA roles", async () => {
    const crewRes = await req("POST", "/api/admin/users", {
      username: `u1a-props-${tag}@vrtsync.test`,
      password: "granite-cedar-412",
      displayName: "Crew Props",
      role: "contractor",
      communityIds: [commA, commB, commC],
    }, adminCookie);
    assert.equal(crewRes.status, 201);
    createdUserIds.push(crewRes.json.id);

    const replaced = await req("PUT", `/api/admin/users/${crewRes.json.id}/communities`, {
      communityIds: [commB],
    }, adminCookie);
    assert.equal(replaced.status, 200);
    assert.deepEqual(replaced.json.properties, [{ id: commB, name: `U1a Beta ${tag}` }]);

    const bad = await req("PUT", `/api/admin/users/${crewRes.json.id}/communities`, {
      communityIds: [commA, "00000000-0000-0000-0000-000000000000"],
    }, adminCookie);
    assert.equal(bad.status, 400);
    const afterBad = await db.select().from(communityMembers).where(eq(communityMembers.userId, crewRes.json.id));
    assert.deepEqual(afterBad.map(r => r.communityId), [commB]);

    const hoaRes = await req("POST", "/api/admin/users", {
      username: `u1a-hoa-props-${tag}@vrtsync.test`,
      password: "granite-cedar-412",
      displayName: "HOA User",
      role: "hoa_member",
      hoaCommunityId: commA,
    }, adminCookie);
    assert.equal(hoaRes.status, 201);
    createdUserIds.push(hoaRes.json.id);

    const hoaPut = await req("PUT", `/api/admin/users/${hoaRes.json.id}/communities`, {
      communityIds: [commB],
    }, adminCookie);
    assert.equal(hoaPut.status, 400);
  });

  it("7. PATCH /api/admin/users/:id enforces email format, case-insensitive 409 conflict, and lowercasing", async () => {
    const u1 = await req("POST", "/api/admin/users", {
      username: `u1a-rename1-${tag}@vrtsync.test`,
      password: "granite-cedar-412",
      displayName: "Rename One",
      role: "contractor",
      mustChangePassword: false,
    }, adminCookie);
    const u2 = await req("POST", "/api/admin/users", {
      username: `u1a-rename2-${tag}@vrtsync.test`,
      password: "granite-cedar-412",
      displayName: "Rename Two",
      role: "contractor",
      mustChangePassword: false,
    }, adminCookie);
    assert.equal(u1.status, 201);
    assert.equal(u2.status, 201);
    createdUserIds.push(u1.json.id, u2.json.id);

    const conflict = await req("PATCH", `/api/admin/users/${u1.json.id}`, {
      username: `U1A-RENAME2-${tag}@vrtsync.test`,
    }, adminCookie);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.error, "That email is already in use");

    const renamed = await req("PATCH", `/api/admin/users/${u1.json.id}`, {
      username: `U1A-RENAMED-NEW-${tag}@VRTSYNC.TEST`,
    }, adminCookie);
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.username, `u1a-renamed-new-${tag}@vrtsync.test`);
  });

  it("8. POST /api/auth/login is case-insensitive for email usernames and exact for non-email usernames", async () => {
    const pwHash = await bcrypt.hash("granite-cedar-412", 10);
    const [emailUser] = await db.insert(users).values({
      username: `dana-${tag}@example.com`,
      password: pwHash,
      displayName: "Dana Email",
      role: "contractor",
      isActive: true,
      mustChangePassword: false,
    }).returning();
    const [legacyUser] = await db.insert(users).values({
      username: `hoaadmin-${tag}`,
      password: pwHash,
      displayName: "Legacy HOA",
      role: "hoa_admin",
      hoaCommunityId: commA,
      isActive: true,
      mustChangePassword: false,
    }).returning();
    createdUserIds.push(emailUser.id, legacyUser.id);

    const mixedEmail = await loginAs(`Dana-${tag.toUpperCase()}@Example.com`, "granite-cedar-412");
    assert.equal(mixedEmail.status, 200);
    assert.equal(mixedEmail.json.id, emailUser.id);

    const upperLegacy = await loginAs(`HOAADMIN-${tag.toUpperCase()}`, "granite-cedar-412");
    assert.equal(upperLegacy.status, 401);

    const exactLegacy = await loginAs(`hoaadmin-${tag}`, "granite-cedar-412");
    assert.equal(exactLegacy.status, 200);
    assert.equal(exactLegacy.json.id, legacyUser.id);
  });
});
