import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
async function load(relative) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../app/src/" + relative, import.meta.url))],
    write: false, bundle: true, platform: "node", format: "cjs", packages: "external",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

test("each role has exactly the approved ordered sidebar labels and legacy destinations", async () => {
  const { navFor } = await load("nav.ts");
  const expected = {
    property_manager: ["Dashboard", "Schedule", "SyncHub", "Map", "Water", "Invoices", "Documents", "Reports", "Users", "Contacts"],
    hoa_admin: ["Dashboard", "Schedule", "SyncHub", "Map", "Water", "Invoices", "Documents", "Reports", "Users", "Contacts"],
    hoa_member: ["Dashboard", "Schedule", "SyncHub", "Map", "Water", "Invoices", "Documents", "Reports", "Contacts"],
    contractor_manager: ["Dashboard", "Schedule", "SyncHub", "Map", "Invoices"],
    contractor: ["Dashboard", "My work", "Map"],
    admin: ["Home", "Support", "Schedule", "SyncHub", "Map", "Water", "Communities", "Commercial Clients", "Documents", "Users", "Contacts", "Contracts", "Invoices", "Reports", "SyncHub reports",
      "Templates", "Asset Types", "Xeriscape Planner", "Data Import", "Exports"],
  };
  for (const [role, labels] of Object.entries(expected)) {
    const items = navFor(role).flatMap(g => g.items);
    assert.deepEqual(items.map(i => i.label), labels);
    if (role === "admin") { const [support] = items.splice(1,1); assert.deepEqual([support.href,support.app],["/support",true]); }
    assert.equal(items[0].app, true);
    assert.equal(items[0].href, "/");
    if (role !== "contractor") {
      assert.equal(items[1].app, true);
      assert.equal(items[1].href, "/schedule");
    }
    const hub = items[role === "contractor" ? 1 : 2];
    assert.deepEqual([hub.app, hub.href], [true, "/synchub"]);
    const rest = role === "contractor" ? items.slice(2) : items.slice(3);
    assert.deepEqual(rest.shift(), { label: "Map", icon: "map", href: "/map", app: true });
    assert.ok(rest.every(i =>
      ["Water", "Invoices", "Documents", "Contacts", "Users", "Reports"].includes(i.label) ? (i.app === true && i.href === "/" + i.label.toLowerCase()) :
      (role === "admin" && i.label === "Communities") ? (i.app === true && i.href === "/communities") :
      (role === "admin" && i.label === "SyncHub reports") ? (i.app === true && i.href === "/synchub/reports") : (role === "admin" && i.label === "Users")
        ? (i.app === true && i.href === "/users")
        : (!i.app && i.href.startsWith("/web/"))
    ));
  }
  const admin = navFor("admin");
  assert.deepEqual(admin.map(g => g.heading), ["Overview", "Communities", "People", "Contracts and billing", "Setup", "Data"]);
  assert.equal(admin[5].items[0].href, "/web/admin/imports/seed");
  assert.equal(admin[5].items[1].href, "/web/admin/exports");
});

test("only working approved plus actions exist", async () => {
  const { plusActionsFor } = await load("nav.ts");
  assert.deepEqual(plusActionsFor("admin").map(a => [a.label, a.href, Boolean(a.app)]), [
    ["Work order", "/synchub?new=service_request", true],
    ["User", "/users?add=1", true],
    ["Community", "/communities?add=1", true],
  ]);
  const work = ["/synchub?new=service_request", "/synchub?new=extra_work"];
  assert.deepEqual(plusActionsFor("contractor_manager").map(a=>a.href),work);
  assert.deepEqual(plusActionsFor("property_manager").map(a => a.href), work);
  assert.deepEqual(plusActionsFor("hoa_admin").map(a => a.href), work);
  for (const role of ["hoa_member", "contractor"]) assert.deepEqual(plusActionsFor(role), []);
});

test("shared community storage survives browser storage denial", async () => {
  const { communityKey, recentPropertiesKey, storageGet, storageSet, storageRemove, getRecentPropertyIds, recordRecentProperty } = await load("storage.ts");
  assert.equal(communityKey("fixture-user"), "vrtsync_community_fixture-user");
  assert.equal(recentPropertiesKey("fixture-user"), "vrtsync_recent_properties_fixture-user");
  globalThis.window = { get localStorage() { throw new Error("Storage blocked"); } };
  try {
    assert.equal(storageGet("k"), null);
    assert.equal(storageSet("k", "v"), false);
    assert.doesNotThrow(() => storageRemove("k"));
    assert.deepEqual(getRecentPropertyIds("fixture-user", new Set(["a"])), []);
    assert.deepEqual(recordRecentProperty("fixture-user", "a"), ["a"]);
  } finally { delete globalThis.window; }
});

test("recent properties keep newest first, cap at 5, and prune inaccessible ids", async () => {
  const { recentPropertiesKey, getRecentPropertyIds, recordRecentProperty } = await load("storage.ts");
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    },
  };
  try {
    for (const id of ["p1", "p2", "p3", "p4", "p5", "p6"]) recordRecentProperty("u1", id);
    assert.deepEqual(JSON.parse(store.get(recentPropertiesKey("u1"))), ["p6", "p5", "p4", "p3", "p2"]);
    recordRecentProperty("u1", "p4");
    assert.deepEqual(JSON.parse(store.get(recentPropertiesKey("u1"))), ["p4", "p6", "p5", "p3", "p2"]);
    const pruned = getRecentPropertyIds("u1", new Set(["p4", "p5", "p2"]));
    assert.deepEqual(pruned, ["p4", "p5", "p2"]);
    assert.deepEqual(JSON.parse(store.get(recentPropertiesKey("u1"))), ["p4", "p5", "p2"]);
  } finally { delete globalThis.window; }
});
