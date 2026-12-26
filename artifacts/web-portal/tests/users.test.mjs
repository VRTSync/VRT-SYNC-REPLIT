import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { once } from "node:events";
import express from "express";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);

let model, roles;
let server, base;

function makeLiveOverview() {
  const communities = [
    { id: "c-mira", name: "Miramonte Ranch" },
    { id: "c-hunt", name: "Huntington Trails" },
    { id: "c-pnc1", name: "PNC Branch 1" },
  ];
  const companies = [
    { id: "co-hp", name: "High Plains Property Maintenance", kind: "contractor", isActive: true, userCount: 1 },
    { id: "co-ms", name: "Mountain Summit Management", kind: "management_company", isActive: true, userCount: 1 },
  ];
  const organizations = [
    { id: "org-pnc", name: "PNC Bank" },
  ];
  const users = [
    {
      id: "u-admin", username: "admin@vrtsync.com", displayName: "Randy Mangel", role: "admin",
      isActive: true, createdAt: "2026-03-16T00:00:00Z", mustChangePassword: false, hasEmail: true,
      companyId: null, companyName: null, hoaCommunityId: null, hoaCommunityName: null,
      organizationId: null, organizationName: null, properties: [], propertyCount: 0,
    },
    {
      id: "u-mc", username: "mapper", displayName: "Map Staff", role: "map_creator",
      isActive: true, createdAt: "2026-03-16T00:00:00Z", mustChangePassword: false, hasEmail: false,
      companyId: null, companyName: null, hoaCommunityId: null, hoaCommunityName: null,
      organizationId: null, organizationName: null, properties: [], propertyCount: 0,
    },
    {
      id: "u-hp", username: "highplains", displayName: "High Plains Crew", role: "contractor",
      isActive: true, createdAt: "2026-03-16T00:00:00Z", mustChangePassword: false, hasEmail: false,
      companyId: "co-hp", companyName: "High Plains Property Maintenance", hoaCommunityId: null, hoaCommunityName: null,
      organizationId: null, organizationName: null,
      properties: [communities[0], communities[1]], propertyCount: 2,
    },
    {
      id: "u-pm", username: "pm@summit.com", displayName: "Review Property Manager", role: "property_manager",
      isActive: true, createdAt: "2026-03-17T00:00:00Z", mustChangePassword: false, hasEmail: true,
      companyId: "co-ms", companyName: "Mountain Summit Management", hoaCommunityId: null, hoaCommunityName: null,
      organizationId: null, organizationName: null, properties: [], propertyCount: 0,
    },
    {
      id: "u-hoa", username: "hoaadmin", displayName: "Miramonte HOA Admin", role: "hoa_admin",
      isActive: true, createdAt: "2026-03-18T00:00:00Z", mustChangePassword: false, hasEmail: false,
      companyId: null, companyName: null, hoaCommunityId: "c-mira", hoaCommunityName: "Miramonte Ranch",
      organizationId: null, organizationName: null, properties: [], propertyCount: 0,
    },
    {
      id: "u-bank", username: "bank", displayName: "PNC Portfolio", role: "client_admin",
      isActive: true, createdAt: "2026-03-19T00:00:00Z", mustChangePassword: false, hasEmail: false,
      companyId: null, companyName: null, hoaCommunityId: null, hoaCommunityName: null,
      organizationId: "org-pnc", organizationName: "PNC Bank", properties: [], propertyCount: 0,
    },
    {
      id: "u-test", username: "qa@vrtsync.test", displayName: "QA Tester", role: "admin",
      isActive: true, createdAt: "2026-03-20T00:00:00Z", mustChangePassword: true, hasEmail: true,
      companyId: null, companyName: null, hoaCommunityId: null, hoaCommunityName: null,
      organizationId: null, organizationName: null, properties: [], propertyCount: 0,
    },
    {
      id: "u-crew2", username: "alex@highplains.com", displayName: "Alex Rivera", role: "contractor",
      isActive: true, createdAt: "2026-03-21T00:00:00Z", mustChangePassword: false, hasEmail: true,
      companyId: "co-hp", companyName: "High Plains Property Maintenance", hoaCommunityId: null, hoaCommunityName: null,
      organizationId: null, organizationName: null, properties: [communities[0]], propertyCount: 1,
    },
  ];
  return { users, companies, organizations, communities };
}

before(async () => {
  // Bundle users/model.ts via esbuild (same pattern as dashboard.test.mjs)
  const modelOut = await build({
    entryPoints: [path.join(root, "app/src/users/model.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", modelOut.outputFiles[0].text)(mod, mod.exports, require);
  model = mod.exports;

  const rolesOut = await build({
    entryPoints: [path.join(root, "app/src/users/roles.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
  });
  const rMod = { exports: {} };
  new Function("module", "exports", "require", rolesOut.outputFiles[0].text)(rMod, rMod.exports, require);
  roles = rMod.exports;

  // Mount server routes for redirect tests (items 6 & 7)
  const source = await readFile(path.join(root, "src/server.ts"), "utf8");
  const authStart = source.indexOf("async function getUserRole(");
  const authEnd = source.indexOf("// ── Routes", authStart);
  const routesStart = source.indexOf("app.get(/^\\/app");
  const routesEnd = source.indexOf("// Leaflet map", routesStart);

  const serverOut = await build({
    stdin: {
      contents: `
        ${source.slice(authStart, authEnd)}
        export function setup(app) {
          ${source.slice(routesStart, routesEnd)}
        }
      `,
      loader: "ts",
      resolveDir: root,
    },
    write: false,
    bundle: true,
    platform: "node",
    format: "cjs",
  });

  const sMod = { exports: {} };
  const pool = {
    async query(_sql, [userId]) {
      if (_sql.includes("SELECT organization_id FROM communities")) return {rows:[{organization_id:userId==="branch"?"org":null}]};
      if (!userId) return { rows: [] };
      return { rows: [{ role: userId, is_active: true, must_change_password: false }] };
    },
  };
  const stubHtml = "<!doctype html><html><head></head><body>admin-shell</body></html>";
  new Function(
    "module", "exports", "require", "pool", "path", "APP_ROOT", "MAPBOX_TOKEN",
    "stampHtml", "loginHtml", "choosePasswordHtml", "adminShell", "contractorShell", "hoaShell", "pmShell", "portfolioShell",
    serverOut.outputFiles[0].text
  )(
    sMod, sMod.exports, require, pool, path, path.join(root, "dist/app"), "",
    x => x, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml
  );

  const app = express();
  app.use((req, _res, next) => {
    req.session = { userId: req.headers["x-fixture-user"] };
    next();
  });
  sMod.exports.setup(app);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

test("1. attentionItems covers live 8 users, missing roles toggle, and ignores deactivated users", () => {
  const ov = makeLiveOverview();
  const items = model.attentionItems(ov);

  assert.ok(items.some((i) => i.kind === "no_properties" && i.title === "Review Property Manager has no properties"));
  const shared = items.filter((i) => i.kind === "shared_login");
  assert.equal(shared.length, 2);
  assert.ok(shared.some((i) => i.detail.includes('"highplains"')));
  assert.ok(shared.some((i) => i.detail.includes('"bank"')));

  const noEmail = items.find((i) => i.kind === "no_email");
  assert.ok(noEmail);
  assert.equal(noEmail.title, "4 people sign in with a username, not an email");
  for (const name of ["mapper", "highplains", "hoaadmin", "bank"]) {
    assert.ok(noEmail.detail.includes(name));
  }

  const waiting = items.find((i) => i.kind === "must_change_password");
  assert.ok(waiting);
  assert.ok(waiting.detail.includes("QA Tester"));

  const testLogins = items.filter((i) => i.kind === "test_login");
  assert.equal(testLogins.length, 1);
  assert.ok(testLogins[0].detail.includes("qa@vrtsync.test"));

  const missing = items.find((i) => i.kind === "missing_roles");
  assert.ok(missing);
  assert.equal(missing.title, "Nobody is an Account Manager, Board Member or Commercial Viewer yet");

  // Single missing consonant role: "a Board Member"
  const onlyBoardMissing = makeLiveOverview();
  onlyBoardMissing.users.push(
    {
      ...onlyBoardMissing.users[0],
      id: "u-am", username: "am@highplains.com", displayName: "Office AM",
      role: "contractor_manager", companyId: "co-hp", companyName: "High Plains Property Maintenance",
      properties: [onlyBoardMissing.communities[0]], propertyCount: 1,
    },
    {
      ...onlyBoardMissing.users[0],
      id: "u-cv", username: "viewer@pnc.com", displayName: "PNC Viewer",
      role: "commercial_viewer", organizationId: "org-pnc", organizationName: "PNC Bank",
    },
  );
  assert.equal(
    model.attentionItems(onlyBoardMissing).find((i) => i.kind === "missing_roles")?.title,
    "Nobody is a Board Member yet",
  );

  // Single missing HOA role: "an HOA Admin"
  const onlyHoaAdminMissing = makeLiveOverview();
  onlyHoaAdminMissing.users = onlyHoaAdminMissing.users.filter((u) => u.role !== "hoa_admin");
  onlyHoaAdminMissing.users.push(
    {
      ...onlyHoaAdminMissing.users[0],
      id: "u-am", username: "am@highplains.com", displayName: "Office AM",
      role: "contractor_manager", companyId: "co-hp", companyName: "High Plains Property Maintenance",
      properties: [onlyHoaAdminMissing.communities[0]], propertyCount: 1,
    },
    {
      ...onlyHoaAdminMissing.users[0],
      id: "u-board", username: "board@mira.com", displayName: "Board Member",
      role: "hoa_member", hoaCommunityId: "c-mira", hoaCommunityName: "Miramonte Ranch",
    },
    {
      ...onlyHoaAdminMissing.users[0],
      id: "u-cv", username: "viewer@pnc.com", displayName: "PNC Viewer",
      role: "commercial_viewer", organizationId: "org-pnc", organizationName: "PNC Bank",
    },
  );
  assert.equal(
    model.attentionItems(onlyHoaAdminMissing).find((i) => i.kind === "missing_roles")?.title,
    "Nobody is an HOA Admin yet",
  );

  // When all 9 roles are present, missing_roles disappears
  const allRolesOv = makeLiveOverview();
  allRolesOv.users.push(
    {
      ...allRolesOv.users[0],
      id: "u-am", username: "am@highplains.com", displayName: "Office AM",
      role: "contractor_manager", companyId: "co-hp", companyName: "High Plains Property Maintenance",
      properties: [allRolesOv.communities[0]], propertyCount: 1,
    },
    {
      ...allRolesOv.users[0],
      id: "u-board", username: "board@mira.com", displayName: "Board Member",
      role: "hoa_member", hoaCommunityId: "c-mira", hoaCommunityName: "Miramonte Ranch",
    },
    {
      ...allRolesOv.users[0],
      id: "u-cv", username: "pncviewer", displayName: "PNC Viewer", hasEmail: false,
      role: "commercial_viewer", organizationId: "org-pnc", organizationName: "PNC Bank",
    },
  );
  const fullItems = model.attentionItems(allRolesOv);
  assert.equal(fullItems.find((i) => i.kind === "missing_roles"), undefined);
  assert.ok(fullItems.some((i) => i.kind === "shared_login" && i.detail.includes('"pncviewer"')));

  // Deactivated users are ignored
  const deactOv = makeLiveOverview();
  deactOv.users.find((u) => u.id === "u-test").isActive = false;
  deactOv.users.find((u) => u.id === "u-pm").isActive = false;
  const deactItems = model.attentionItems(deactOv);
  assert.equal(deactItems.filter((i) => i.kind === "test_login").length, 0);
  assert.equal(deactItems.filter((i) => i.kind === "no_properties").length, 0);
});

test("2. filterUsers handles role, company, organization, property, status, search, and no-email", () => {
  const ov = makeLiveOverview();
  ov.users.push({ ...ov.users[0], id: "u-off", username: "off@vrtsync.com", displayName: "Inactive Staff", isActive: false });

  assert.equal(model.filterUsers(ov.users, { ...model.DEFAULT_FILTERS, role: "contractor" }).length, 2);
  assert.equal(model.filterUsers(ov.users, { ...model.DEFAULT_FILTERS, orgFilter: "company:co-hp" }).length, 2);
  assert.equal(model.filterUsers(ov.users, { ...model.DEFAULT_FILTERS, orgFilter: "org:org-pnc" }).length, 1);

  // Property filter: staff + map creators always match, HOA by property, assignable by properties
  const mira = model.filterUsers(ov.users, { ...model.DEFAULT_FILTERS, propertyId: "c-mira" });
  const miraIds = new Set(mira.map((u) => u.id));
  assert.ok(miraIds.has("u-admin"));
  assert.ok(miraIds.has("u-mc"));
  assert.ok(miraIds.has("u-hoa"));
  assert.ok(miraIds.has("u-hp"));
  assert.ok(!miraIds.has("u-pm"));
  assert.ok(!miraIds.has("u-bank"));

  assert.equal(model.filterUsers(ov.users, { ...model.DEFAULT_FILTERS, status: "deactivated" }).length, 1);
  assert.equal(model.filterUsers(ov.users, { ...model.DEFAULT_FILTERS, status: "all" }).length, 9);
  assert.equal(model.filterUsers(ov.users, { ...model.DEFAULT_FILTERS, search: "rivera" }).length, 1);
  assert.equal(model.filterUsers(ov.users, { ...model.DEFAULT_FILTERS, noEmailOnly: true }).length, 4);
});

test("3. allowedRoleTargets restricts commercial roles to each other, excludes commercial for others, and returns empty for self", () => {
  assert.deepEqual(model.allowedRoleTargets({ id: "u1", role: "admin" }, "u1"), []);
  const targets = model.allowedRoleTargets({ id: "u2", role: "contractor" }, "u1");
  assert.ok(!targets.includes("contractor"));
  assert.ok(!targets.includes("client_admin"));
  assert.ok(!targets.includes("commercial_viewer"));
  assert.equal(targets.length, 6);
  assert.deepEqual(model.allowedRoleTargets({ id: "u3", role: "client_admin" }, "u1"), ["commercial_viewer"]);
  assert.deepEqual(model.allowedRoleTargets({ id: "u4", role: "commercial_viewer" }, "u1"), ["client_admin"]);
});

test("4. generatePassword produces 100 unique passwords >= 12 chars matching word-word-word-NNN", () => {
  const seen = new Set();
  for (let i = 0; i < 100; i++) {
    const pw = model.generatePassword();
    assert.ok(pw.length >= 12, `too short: ${pw}`);
    assert.match(pw, /^[a-z]+-[a-z]+-[a-z]+-\d{3}$/);
    seen.add(pw);
  }
  assert.equal(seen.size, 100);
});

test("5. propertiesLabel matches every role kind", () => {
  const ov = makeLiveOverview();
  assert.deepEqual(model.propertiesLabel(ov.users[0]), { primary: "All properties", secondary: "Automatic for this role" });
  assert.deepEqual(model.propertiesLabel(ov.users[1]), { primary: "All properties", secondary: "Automatic for this role" });
  assert.deepEqual(model.propertiesLabel(ov.users[4]), { primary: "Miramonte Ranch" });
  assert.deepEqual(model.propertiesLabel(ov.users[5]), { primary: "PNC Bank locations" });
  assert.deepEqual(model.propertiesLabel({ ...ov.users[5], role: "commercial_viewer" }), { primary: "PNC Bank locations" });
  assert.deepEqual(model.propertiesLabel(ov.users[3]), { primary: "None yet", secondary: "Can't see anything", amber: true });
  assert.deepEqual(model.propertiesLabel(ov.users[7]), { primary: "Miramonte Ranch" });
  assert.deepEqual(model.propertiesLabel(ov.users[2]), { primary: "2 properties", secondary: "Miramonte Ranch, Huntington Trails" });
});

test("6 & 7. /web/admin/users redirects to /app/users (?action=create_user -> ?add=1) and only replaced community tabs redirect", async () => {
  const r1 = await fetch(base + "/web/admin/users", {
    redirect: "manual",
    headers: { "x-fixture-user": "admin" },
  });
  assert.equal(r1.status, 302);
  assert.equal(r1.headers.get("location"), "/app/users");

  const r2 = await fetch(base + "/web/admin/users?action=create_user", {
    redirect: "manual",
    headers: { "x-fixture-user": "admin" },
  });
  assert.equal(r2.status, 302);
  assert.equal(r2.headers.get("location"), "/app/users?add=1");

  for(const [suffix,query] of [["",""],["/overview",""],["/members","?tab=people"],["/packs","?tab=settings"],["/layers",null],["/assets",null],["/tasks?task=t",null]]) {
    const other = await fetch(base + "/web/admin/community/c1"+suffix, {
      redirect: "manual", headers: { "x-fixture-user": "admin" },
    });
    assert.equal(other.status, query===null?200:302);
    if(query===null)assert.match(await other.text(), /admin-shell/);
    else assert.equal(other.headers.get("location"),"/app/communities/c1"+query);
  }

  for(const suffix of ["", "/overview", "/members", "/packs", "/layers", "/assets", "/tasks"]) {
    const branch = await fetch(base+"/web/admin/community/branch"+suffix, {redirect:"manual",headers:{"x-fixture-user":"admin"}});
    assert.equal(branch.status,200);
    assert.match(await branch.text(),/admin-shell/);
  }
  const viewerApp = await fetch(base + "/app", {
    redirect: "manual",
    headers: { "x-fixture-user": "commercial_viewer" },
  });
  assert.equal(viewerApp.status, 302);
  assert.equal(viewerApp.headers.get("location"), "/web/portfolio/dashboard");

  const viewerPortfolio = await fetch(base + "/web/portfolio/dashboard", {
    redirect: "manual",
    headers: { "x-fixture-user": "commercial_viewer" },
  });
  assert.equal(viewerPortfolio.status, 200);
});

test("8. companyStats covers High Plains (1 person, 14 properties), PNC Bank (1 person, null), and deactivated-only company (0 people)", () => {
  const fourteen = Array.from({ length: 14 }, (_, i) => ({
    id: `c-${i + 1}`,
    name: `Property ${String(i + 1).padStart(2, "0")}`,
  }));
  const ov = {
    communities: fourteen,
    companies: [
      { id: "co-hp", name: "High Plains Property Maintenance", kind: "contractor", isActive: true, userCount: 1 },
      { id: "co-old", name: "Old Crew Co", kind: "contractor", isActive: false, userCount: 1 },
    ],
    organizations: [{ id: "org-pnc", name: "PNC Bank" }],
    users: [
      {
        id: "u-hp", username: "highplains", displayName: "High Plains Crew", role: "contractor",
        isActive: true, createdAt: "2026-03-16T00:00:00Z", mustChangePassword: false, hasEmail: false,
        companyId: "co-hp", companyName: "High Plains Property Maintenance", hoaCommunityId: null, hoaCommunityName: null,
        organizationId: null, organizationName: null, properties: fourteen, propertyCount: 14,
      },
      {
        id: "u-bank", username: "bank", displayName: "PNC Portfolio", role: "client_admin",
        isActive: true, createdAt: "2026-03-19T00:00:00Z", mustChangePassword: false, hasEmail: false,
        companyId: null, companyName: null, hoaCommunityId: null, hoaCommunityName: null,
        organizationId: "org-pnc", organizationName: "PNC Bank", properties: [], propertyCount: 0,
      },
      {
        id: "u-off", username: "old@crew.com", displayName: "Former Crew", role: "contractor",
        isActive: false, createdAt: "2026-03-10T00:00:00Z", mustChangePassword: false, hasEmail: true,
        companyId: "co-old", companyName: "Old Crew Co", hoaCommunityId: null, hoaCommunityName: null,
        organizationId: null, organizationName: null, properties: [fourteen[0]], propertyCount: 1,
      },
    ],
  };

  const hp = model.companyStats(ov, "co-hp");
  assert.equal(hp.activeUsers.length, 1);
  assert.equal(hp.properties.length, 14);
  assert.equal(hp.avatars.length, 1);

  const pnc = model.companyStats(ov, "org-pnc");
  assert.equal(pnc.activeUsers.length, 1);
  assert.equal(pnc.properties, null);

  const old = model.companyStats(ov, "co-old");
  assert.equal(old.activeUsers.length, 0);
  assert.equal(old.inactiveUsers.length, 1);
  assert.deepEqual(old.properties, []);
});

test("9. listCompaniesAndOrgs sorts contractors -> management companies -> client orgs by name, filters by kind, and hides inactive unless toggled", () => {
  const ov = {
    communities: [],
    users: [],
    companies: [
      { id: "m2", name: "Zeta Mgmt", kind: "management_company", isActive: true, userCount: 0 },
      { id: "c2", name: "Beta Grounds", kind: "contractor", isActive: true, userCount: 0 },
      { id: "c1", name: "Alpha Grounds", kind: "contractor", isActive: true, userCount: 0 },
      { id: "c3", name: "Retired Grounds", kind: "contractor", isActive: false, userCount: 0 },
      { id: "m1", name: "Acme Mgmt", kind: "management_company", isActive: true, userCount: 0 },
    ],
    organizations: [
      { id: "o2", name: "Zebra Bank" },
      { id: "o1", name: "PNC Bank" },
    ],
  };

  const activeOnly = model.listCompaniesAndOrgs(ov, "", false);
  assert.deepEqual(activeOnly.map((x) => x.id), ["c1", "c2", "m1", "m2", "o1", "o2"]);

  const withInactive = model.listCompaniesAndOrgs(ov, "", true);
  assert.deepEqual(withInactive.map((x) => x.id), ["c1", "c2", "c3", "m1", "m2", "o1", "o2"]);

  const mgmtOnly = model.listCompaniesAndOrgs(ov, "management_company", false);
  assert.deepEqual(mgmtOnly.map((x) => x.id), ["m1", "m2"]);

  const orgsOnly = model.listCompaniesAndOrgs(ov, "organization", false);
  assert.deepEqual(orgsOnly.map((x) => x.id), ["o1", "o2"]);
});

test("10. CAPABILITIES matches the U2 capability table snapshot", () => {
  assert.deepEqual(roles.CAPABILITIES, [
    { label: "Sees every property", values: { admin: true, map_creator: true } },
    {
      label: "Sees commercial locations",
      values: { admin: true, client_admin: "Their own", commercial_viewer: "Their own" },
    },
    {
      label: "Sees contract prices",
      values: {
        admin: true,
        contractor_manager: true,
        contractor: "never",
        property_manager: true,
        hoa_admin: true,
        hoa_member: true,
      },
    },
    {
      label: "Marks services done",
      values: { admin: true, contractor_manager: "Own company", contractor: "Own company" },
    },
    { label: "Edits contracts and schedules", values: { admin: true } },
    {
      label: "Creates tasks or requests",
      values: {
        admin: true,
        contractor_manager: "Own company",
        property_manager: "Tasks",
        hoa_admin: "Requests",
        client_admin: "Work orders",
      },
    },
    {
      label: "Manages people",
      values: { admin: "Everyone", property_manager: "HOA people", hoa_admin: "Their board" },
    },
    { label: "Draws maps and assets", values: { admin: true, map_creator: true } },
    { label: "Read-only", values: { hoa_member: true, commercial_viewer: true } },
  ]);
});

test("11. tabFromSearch maps URL search parameters to tabs", () => {
  assert.equal(model.tabFromSearch(""), "users");
  assert.equal(model.tabFromSearch("?tab=companies"), "companies");
  assert.equal(model.tabFromSearch("?tab=roles"), "roles");
  assert.equal(model.tabFromSearch("?tab=unknown"), "users");
  assert.equal(model.tabFromSearch("?add=1"), "users");
});
