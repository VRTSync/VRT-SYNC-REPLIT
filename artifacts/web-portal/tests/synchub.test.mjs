import assert from "node:assert/strict";
import { before, test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
async function load(file) {
  const built = await build({
    entryPoints: [fileURLToPath(new URL("../app/src/" + file, import.meta.url))],
    write: false, bundle: true, platform: "node", format: "cjs", packages: "external",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", built.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
let m;
before(async () => { m = await load("synchub/model.ts"); });
const none = { filter: null, finished: null, category: null, kind: null, sort: null, q: "" };
const row = (over = {}) => ({ id: "x", status: { key: "submitted" }, needsMe: { needs: false }, ...over });

test("URL state reads every known value and ignores unknown ones", () => {
  assert.deepEqual(m.parseQuery(""), none);
  assert.deepEqual(m.parseQuery("?filter=done&finished=outside&category=tree&kind=extra_work&sort=oldest&q=%231052"), {
    filter: "done", finished: "outside", category: "tree", kind: "extra_work", sort: "oldest", q: "#1052",
  });
  assert.deepEqual(m.parseQuery("?filter=x&finished=x&category=x&kind=project&sort=x&q=%20%20"), none);
  assert.equal(m.parseQuery("?filter=open&finished=outside").finished, null, "finished only applies to Done and closed");
  const board = m.parseQuery("?filter=needs_me&sort=needs_me", false);
  assert.deepEqual([board.filter, board.sort], [null, null], "roles without Needs me can't reach it by link");
});

test("URL patches keep other keys, drop empty ones and round-trip", () => {
  assert.equal(m.buildQuery("?filter=open&item=a", { filter: "done" }), "?filter=done&item=a");
  assert.equal(m.buildQuery("?q=a&filter=open", { q: "", filter: null }), "");
  assert.equal(m.parseQuery(m.buildQuery("", { q: "#10 & ice" })).q, "#10 & ice");
});

test("default filter matches the API's", () => {
  assert.equal(m.resolveFilter(null, { needs_me: 1 }), "needs_me");
  assert.equal(m.resolveFilter(null, { needs_me: 0 }), "open");
  assert.equal(m.resolveFilter("unread", { needs_me: 1 }), "unread");
});

test("last activity uses Denver calendar days, whatever the browser's timezone", () => {
  const previous = process.env.TZ;
  try {
    for (const tz of ["Pacific/Honolulu", "Asia/Tokyo", "America/Denver"]) {
      process.env.TZ = tz;
      const now = new Date("2026-12-23T22:00:00Z"); // 3 PM in Denver
      assert.equal(m.activityLabel("2026-12-23T21:20:00Z", now), "Today 2:20 PM");
      assert.equal(m.activityLabel("2026-12-23T07:00:00Z", now), "Today 12:00 AM");
      assert.equal(m.activityLabel("2026-12-23T06:59:00Z", now), "Yesterday");
      assert.equal(m.activityLabel("2026-12-18T18:00:00Z", now), "Dec 18");
      assert.equal(m.activityLabel("2025-12-18T18:00:00Z", now), "Dec 18, 2025");
      // New Year in UTC is still December 31 in Denver.
      assert.equal(m.activityLabel("2026-01-01T03:00:00Z", now), "Dec 31, 2025");
      // The day after the 25-hour day in November.
      assert.equal(m.activityLabel("2026-11-01T06:30:00Z", new Date("2026-11-02T18:00:00Z")), "Yesterday");
    }
  } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
});

test("tones map to the mockup's classes", () => {
  assert.deepEqual(["teal", "blue", "green", "grey", "slate", "amber", "red", "grey-blue", "new"].map(m.statusClass),
    ["", "s-sched", "s-done", "s-x", "s-out", "s-route", "s-ro", "s-sub", ""]);
  assert.deepEqual(["red", "grey", "purple", "teal", "new"].map(m.waitingClass),
    ["wo-you", "wo-other", "wo-board", "wo-mine", "wo-other"]);
  assert.equal(m.isFinished(row({ status: { key: "handled_outside" } })), true);
  assert.equal(m.isFinished(row({ status: { key: "moved" } })), false);
});

test("groups total correctly while later pages are still unloaded", () => {
  const mine = row({ needsMe: { needs: true } });
  const counts = { needs_me: 60, open: 100, unread: 0, done: 0 };
  const partial = m.groupRows(Array(50).fill(mine), counts, true);
  assert.deepEqual([partial.mineTotal, partial.restTotal], [60, 40]);
  const mixed = m.groupRows([mine, row()], { ...counts, needs_me: 1 }, true);
  assert.deepEqual([mixed.mineTotal, mixed.restTotal], [1, 99]);
  const whole = m.groupRows([mine, row(), row()], counts, false);
  assert.deepEqual([whole.mineTotal, whole.restTotal], [1, 2]);
});

test("empty wording, footer and viewer rules", () => {
  const counts = { needs_me: 0, open: 2, unread: 0, done: 5 };
  assert.equal(m.emptyCase({ ...none, q: "x" }, "open", counts), "no_match");
  assert.equal(m.emptyCase({ ...none, filter: "done", finished: "outside" }, "done", counts), "no_match");
  assert.equal(m.emptyCase({ ...none, filter: "done", finished: "all" }, "done", counts), "done");
  assert.equal(m.emptyCase(none, "open", { ...counts, open: 0, done: 0 }), "brand_new");
  assert.equal(m.emptyCase(none, "unread", counts), "unread");
  assert.equal(m.footText("open", 2, counts), "2 of 2 open");
  assert.equal(m.footText("done", 5, counts), "5 of 5 finished");
  assert.deepEqual([1, 2].map(m.needYou), ["1 needs you", "2 need you"]);
  assert.deepEqual(["admin", "property_manager", "hoa_admin", "hoa_member", "contractor_manager", "contractor"].filter((r) => m.offersNeedsMe(m.viewerKind(r))),
    ["property_manager", "hoa_admin", "contractor_manager", "contractor"]);
  assert.equal(m.subLine("crew", "High Plains"), "Jobs High Plains has put you on.");
});

test("only roles that can be waited on get a sidebar count", async () => {
  const { navFor } = await load("nav.ts");
  const counted = (role) => navFor(role).flatMap((g) => g.items).some((i) => i.badgeKey);
  assert.deepEqual(["admin", "hoa_member"].map(counted), [false, false]);
  assert.deepEqual(["property_manager", "hoa_admin", "contractor_manager", "contractor"].map(counted), [true, true, true, true]);
});
