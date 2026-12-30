import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import express from "express";
import helmet from "helmet";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);

async function loadAppModule(relative) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../app/src/" + relative, import.meta.url))],
    write: false,
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

// ── 1. dashboardHeader tests ──────────────────────────────────────────────────

test("dashboardHeader covers every role and scope row from section 4b", async () => {
  const { dashboardHeader } = await loadAppModule("dashboard/header.ts");

  // PM overview with company and plural properties
  const pmMulti = dashboardHeader({
    role: "property_manager",
    scope: { kind: "all" },
    person: { name: "Alex Rivera", role: "property_manager", company: "Peak Management", assignedCount: 4 },
    propertyCount: 4,
  });
  assert.deepEqual(pmMulti, {
    icon: "grid",
    kicker: "PROPERTY MANAGER · Peak Management",
    title: "Alex Rivera",
    subTag: "4 properties assigned to you",
    readOnly: false,
  });

  // PM overview singular & null company
  const pmSingular = dashboardHeader({
    role: "property_manager",
    scope: { kind: "all" },
    person: { name: "Alex Rivera", role: "property_manager", company: null, assignedCount: 1 },
    propertyCount: 1,
  });
  assert.equal(pmSingular.kicker, "PROPERTY MANAGER");
  assert.equal(pmSingular.subTag, "1 property assigned to you");

  // Account Manager overview
  const amOverview = dashboardHeader({
    role: "contractor_manager",
    scope: { kind: "all" },
    person: { name: "Jordan Lee", role: "contractor_manager", company: "High Plains", assignedCount: 3 },
    propertyCount: 3,
  });
  assert.equal(amOverview.kicker, "ACCOUNT MANAGER · High Plains");
  assert.equal(amOverview.title, "Jordan Lee");
  assert.equal(amOverview.subTag, "3 properties assigned to you");
  assert.equal(amOverview.person, undefined);

  // Crew Supervisor overview
  const crewOverview = dashboardHeader({
    role: "contractor",
    scope: { kind: "all" },
    person: { name: "Sam Cruz", role: "contractor", company: "High Plains", assignedCount: null },
    propertyCount: 5,
  });
  assert.equal(crewOverview.kicker, "CREW SUPERVISOR · High Plains");
  assert.equal(crewOverview.title, "Sam Cruz");
  assert.equal(crewOverview.subTag, "5 properties");

  // Staff overview
  const staffOverview = dashboardHeader({
    role: "admin",
    scope: { kind: "all" },
    person: { name: "Randy", role: "admin", company: null, assignedCount: null },
    propertyCount: 12,
  });
  assert.deepEqual(staffOverview, {
    icon: "grid",
    kicker: "VRTSYNC STAFF",
    title: "VRTSync platform",
    person: "Randy",
    subTag: "12 properties",
    readOnly: false,
  });

  // HOA Admin property scope
  const hoaAdmin = dashboardHeader({
    role: "hoa_admin",
    scope: { kind: "property", communityId: "c1", name: "Miramonte Ranch" },
    person: { name: "Karen Whitfield", role: "hoa_admin", company: null, assignedCount: null },
    propertyCount: 1,
  });
  assert.deepEqual(hoaAdmin, {
    icon: "home",
    title: "Miramonte Ranch",
    tag: "HOA ADMIN",
    tagCaps: true,
    person: "Karen Whitfield",
    sub: "Here is what is happening at Miramonte Ranch.",
    readOnly: false,
  });

  // Board Member property scope (read-only)
  const boardMember = dashboardHeader({
    role: "hoa_member",
    scope: { kind: "property", communityId: "c1", name: "Miramonte Ranch" },
    person: { name: "Pat Board", role: "hoa_member", company: null, assignedCount: null },
    propertyCount: 1,
  });
  assert.equal(boardMember.tag, "BOARD MEMBER");
  assert.equal(boardMember.readOnly, true);

  // Crew Supervisor property scope wording
  const crewProp = dashboardHeader({
    role: "contractor",
    scope: { kind: "property", communityId: "c2", name: "Ute Creek" },
    person: { name: "Sam Cruz", role: "contractor", company: "High Plains", assignedCount: null },
    propertyCount: 2,
  });
  assert.equal(crewProp.icon, "home");
  assert.equal(crewProp.tag, "CREW SUPERVISOR");
  assert.equal(crewProp.sub, "Here is your day at Ute Creek.");
});

// ── 2. pinTone tests ──────────────────────────────────────────────────────────

test("pinTone prioritizes overdue over open, keeps staff navy, and zero counts navy", async () => {
  const { pinTone } = await loadAppModule("dashboard/layers.ts");

  assert.equal(pinTone({ overdue: 2, pastWindow: 0, open: 3 }, "property_manager"), "red");
  assert.equal(pinTone({ overdue: 1, pastWindow: 2, open: 1 }, "contractor_manager"), "red");
  assert.equal(pinTone({ overdue: 0, pastWindow: 2, open: 3 }, "hoa_admin"), "amber");
  assert.equal(pinTone({ overdue: 0, pastWindow: 0, open: 3 }, "property_manager"), "teal");
  assert.equal(pinTone({ overdue: 0, pastWindow: 0, open: 0 }, "property_manager"), "navy");

  // Staff pins are always navy regardless of schedule counts
  assert.equal(pinTone({ overdue: 5, pastWindow: 2, open: 4 }, "admin"), "navy");
  assert.equal(pinTone(null, "property_manager"), "navy");
});

// ── 3. Layer helper tests ─────────────────────────────────────────────────────

test("layer helpers hide empty layers, resolve starting layer, and flag allHidden", async () => {
  const { getVisibleLayers, resolveStartingLayer, fullMapHref } = await loadAppModule("dashboard/layers.ts");

  const { layers, allHidden } = getVisibleLayers(
    { community: 0, irrigation: 12, trees: 0, snow: 0 },
    ["snow"],
  );
  assert.equal(allHidden, false);
  assert.deepEqual(layers.map((l) => l.key), ["irrigation", "snow"]);

  // Stored layer wins when visible
  assert.equal(
    resolveStartingLayer({ visible: layers, storedLayer: "snow", preference: null }),
    "snow",
  );
  // Falls back to first visible when stored layer is hidden
  assert.equal(
    resolveStartingLayer({ visible: layers, storedLayer: "community", preference: null }),
    "irrigation",
  );
  // API layerPreference wins over stored layer when non-null and visible
  assert.equal(
    resolveStartingLayer({ visible: layers, storedLayer: "snow", preference: "irrigation" }),
    "irrigation",
  );

  // All hidden
  const empty = getVisibleLayers({ community: 0, irrigation: 0, trees: 0, snow: 0 }, []);
  assert.equal(empty.allHidden, true);
  assert.deepEqual(empty.layers, []);
  assert.equal(resolveStartingLayer({ visible: empty.layers, storedLayer: "community", preference: null }), null);

  const { assetHref } = await loadAppModule("dest.ts");
  for (const role of APP_ROLES) {
    assert.equal(fullMapHref(role, null), "/app/map");
    assert.equal(fullMapHref(role, "c1"), "/app/map?community=c1");
    for (const [layer, view] of Object.entries({community:"community", irrigation:"irrigation", trees:"trees", snow:"snow"})) {
      assert.equal(fullMapHref(role, "c1", layer), `/app/map?community=c1&view=${view}`);
    }
    assert.equal(assetHref(role, "a&b", "id/1"), "/app/map?community=a%26b&item=id%2F1");
    assert.equal(assetHref(role, null, "id"), null);
  }

});

// ── 4. openTarget tests ───────────────────────────────────────────────────────

test("openTarget returns item communityId only when it differs from activeId", async () => {
  const { openTarget } = await loadAppModule("dashboard/layers.ts");

  assert.equal(openTarget({ communityId: "c2" }, "c1"), "c2");
  assert.equal(openTarget({ communityId: "c2" }, null), "c2");
  assert.equal(openTarget({ communityId: "c1" }, "c1"), null);
  assert.equal(openTarget({ communityId: null }, "c1"), null);
  assert.equal(openTarget({}, null), null);
});

// ── 5 & 6. Server routes, redirects, and CSP tests ────────────────────────────

const APP_ROLES = [
  "admin",
  "property_manager",
  "hoa_admin",
  "hoa_member",
  "contractor_manager",
  "contractor",
];

let server, base, serverSource;

before(async () => {
  serverSource = await readFile(path.join(root, "src/server.ts"), "utf8");

  const helmetStart = serverSource.indexOf("app.use(\n  helmet(");
  const helmetEnd = serverSource.indexOf("app.use(compression());", helmetStart);
  assert.ok(helmetStart > 0 && helmetEnd > helmetStart);

  const authStart = serverSource.indexOf("async function getUserRole(");
  const authEnd = serverSource.indexOf("// ── Routes", authStart);
  assert.ok(authStart > 0 && authEnd > authStart);

  const routesStart = serverSource.indexOf('app.get("/app-config/map"');
  const routesEnd = serverSource.indexOf("// Leaflet map", routesStart);
  assert.ok(routesStart > authEnd && routesEnd > routesStart);

  const { outputFiles } = await build({
    stdin: {
      contents: `
        ${serverSource.slice(authStart, authEnd)}
        export { roleDashboard, APP_ROLES };
        export function setup(app) {
          ${serverSource.slice(helmetStart, helmetEnd)}
          ${serverSource.slice(routesStart, routesEnd)}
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

  const mod = { exports: {} };
  const pool = {
    async query(_sql, [userId]) {
      if (!userId) return { rows: [] };
      return { rows: [{ role: userId, is_active: true }] };
    },
  };
  const stubHtml = "<!doctype html><html><head></head><body>ok</body></html>";

  new Function(
    "module", "exports", "require", "helmet", "pool", "path", "APP_ROOT", "MAPBOX_TOKEN",
    "stampHtml", "loginHtml", "adminShell", "contractorShell", "hoaShell", "pmShell", "portfolioShell",
    outputFiles[0].text,
  )(
    mod, mod.exports, require, helmet, pool, path, path.join(root, "dist/app"), "pk.test-mapbox-token",
    (x) => x, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml, stubHtml,
  );

  const app = express();
  app.use((req, _res, next) => {
    req.session = { userId: req.headers["x-fixture-user"] };
    next();
  });
  mod.exports.setup(app);
  app.locals.roleDashboard = mod.exports.roleDashboard;

  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

test("/app-config/map enforces auth and returns token with no-store for the six app roles", async () => {
  for (const user of [null, "client_admin", "map_creator"]) {
    const res = await fetch(base + "/app-config/map", {
      headers: user ? { "x-fixture-user": user } : {},
    });
    assert.equal(res.status, 401, `expected 401 for ${user ?? "signed-out"}`);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }

  for (const role of APP_ROLES) {
    const res = await fetch(base + "/app-config/map", {
      headers: { "x-fixture-user": role },
    });
    assert.equal(res.status, 200, `expected 200 for ${role}`);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = await res.json();
    assert.deepEqual(body, { mapboxToken: "pk.test-mapbox-token" });
  }
});

test("roleDashboard and login roleMap send the six app roles to /app and keep client_admin on portfolio", async () => {
  // Wrong-area redirect on /web/pm/dashboard for contractor goes to /app
  const wrongArea = await fetch(base + "/web/pm/dashboard", {
    redirect: "manual",
    headers: { "x-fixture-user": "contractor" },
  });
  assert.equal(wrongArea.status, 302);
  assert.equal(wrongArea.headers.get("location"), "/app");

  // Wrong-area redirect for client_admin goes to /web/portfolio/dashboard
  const clientWrong = await fetch(base + "/web/pm/dashboard", {
    redirect: "manual",
    headers: { "x-fixture-user": "client_admin" },
  });
  assert.equal(clientWrong.status, 302);
  assert.equal(clientWrong.headers.get("location"), "/web/portfolio/dashboard");

  // Login inline roleMap
  const match = serverSource.match(/const roleMap=(\{[^}]+\});/);
  assert.ok(match, "roleMap should exist in loginHtml");
  const roleMapObj = new Function(`return ${match[1]}`)();
  for (const role of APP_ROLES) {
    assert.equal(roleMapObj[role], "/app", `login roleMap[${role}] should be /app`);
  }
  assert.equal(roleMapObj.client_admin, "/web/portfolio/dashboard");
  assert.equal(roleMapObj.map_creator, undefined);
});

test("CSP header on /app includes MapLibre workers, blob images, and Mapbox connect-src", async () => {
  const res = await fetch(base + "/app", {
    headers: { "x-fixture-user": "admin" },
  });
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy") || "";
  assert.match(csp, /worker-src 'self' blob:/);
  assert.match(csp, /img-src [^;]*blob:/);
  assert.match(csp, /connect-src [^;]*https:\/\/api\.mapbox\.com/);
  assert.match(csp, /connect-src [^;]*https:\/\/events\.mapbox\.com/);
});

test('property badge ignores filler words and has a stable palette slot',async()=>{
 const {propertyInitials,propertyColor}=await loadAppModule('ui/PropertyBadge.tsx');
 assert.equal(propertyInitials('Villas at The Boulders'),'VB');
 assert.equal(propertyInitials('HOA of A Miramonte'),'MI');
 assert.equal(propertyInitials('Rock and Pine HOA'),'RP');
 assert.equal(propertyColor('abc'),propertyColor('abc'));
 assert.match(propertyColor('abc'),/^var\(--prop-[1-8]\)$/);
});
test('property order prioritizes safety, needs, late services and then name',async()=>{
 const {propertyOrder}=await loadAppModule('dashboard/summary.ts');
 const card=(name,safety=0,needsYou=0,overdue=0)=>({name,work:{safety,needsYou},schedule:{overdue,pastWindow:0}});
 const cards=[card('B'),card('A'),card('Z',1,1),card('Y',0,3),card('C',0,0,8)];
 assert.deepEqual(cards.sort(propertyOrder).map(p=>p.name),['Z','Y','C','A','B']);
});
test('summary shows two actions and the remaining action count',async()=>{
 const {summaryLine}=await loadAppModule('dashboard/summary.ts');
 assert.equal(summaryLine([{label:'Route it',count:1},{label:'Approve or decline',count:2},{label:'Send invoice',count:1}]),'Route it, Approve or decline (2) +1');
});
test('Mapbox takes longitude first and point zoom instead of a degenerate box',async()=>{
 const {mapPicture}=await loadAppModule('dashboard/summary.ts');
 const prefix='https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/static/';
 assert.equal(mapPicture([[39,-106],[40,-105]],'test'),prefix+'[-106,39,-105,40]/400x120@2x?padding=8&access_token=test');
 assert.equal(mapPicture([[39,-106],[39,-106]],'test'),prefix+'-106,39,16/400x120@2x?access_token=test');
 assert.equal(mapPicture(null,'test'),null);
 assert.equal(mapPicture([[39,-106],[40,-105]],''),null);
});

test('Dashboard stays single-layer unless staff explicitly supplies a multi-selection',async()=>{
 const {selectedMapLayers,located}=await loadAppModule('dashboard/layers.ts');
 const layers=['community','trees','snow'].map(layerKey=>({layerKey,isEnabled:layerKey!=='snow'}));
 assert.deepEqual(selectedMapLayers(layers,'trees'),[layers[1]]);
 assert.deepEqual(selectedMapLayers(layers,null),[]);
 assert.deepEqual(selectedMapLayers(layers,null,['community','trees','snow']),layers.slice(0,2));
 assert.deepEqual(selectedMapLayers(layers,null,[]),[]);
 assert.equal(located({latitude:0,longitude:0}),true);
 assert.equal(located({latitude:null,longitude:0}),false);
});

for (const [portal, allowed] of Object.entries({
  pm: ["property_manager"], hoa: ["hoa_admin", "hoa_member"], contractor: ["contractor_manager", "contractor"],
})) {
  test(`${portal} map bookmarks enforce portal access and retain only one valid property id`, async () => {
    const route = base + `/web/${portal}/map`;
    for (const role of [null, ...APP_ROLES, "client_admin"]) {
      const response = await fetch(route + "?community=c-1&item=other", {
        redirect: "manual", headers: role ? { "x-fixture-user": role } : {},
      });
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("location"), !role ? "/web/login" : allowed.includes(role)
        ? "/app/map?community=c-1" : role === "client_admin" ? "/web/portfolio/dashboard" : "/app");
    }
    for (const query of ["", "?community=../bad", "?community=a&community=b", "?community=a%26item%3Db"]) {
      const response = await fetch(route + query, {redirect: "manual", headers: {"x-fixture-user": allowed[0]}});
      assert.equal(response.headers.get("location"), "/app/map");
    }
    const html = await readFile(path.join(root, `templates/${portal}-shell.html`), "utf8");
    assert.doesNotMatch(html, /portal-static\/pages\/map\.js/);
    assert.match(html, /common-static\/map-render\.js/);
  });
}

test("commercial map and staff map tools still serve their own shells", async () => {
  for (const [url, user] of [["/web/portfolio/map", "client_admin"], ["/web/admin/community/a/layers", "admin"], ["/web/admin/community/a/assets", "admin"]]) {
    const response = await fetch(base + url, {redirect: "manual", headers: {"x-fixture-user": user}});
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<body>/);
  }
});

test('legacy dashboard and history navigation use the current property and layer', async () => {
  const source = await readFile(path.join(root, 'public/portal/portal-router.js'), 'utf8');
  const calls = [];
  let active = {id:'a'};
  const window = { PortalState: {getActiveCommunity: () => active}, location: {
    assign: url => calls.push(url), replace: url => calls.push(url),
  }};
  new Function('window', source)(window);
  window.PortalRouter.navigate('map', true, {layer:'irrigation'});
  active = {id:'b'};
  window.PortalRouter.render('map', {});
  active = null;
  window.PortalRouter.navigate('map');
  assert.deepEqual(calls, ['/app/map?community=a&view=irrigation', '/app/map?community=b', '/app/map']);
});
