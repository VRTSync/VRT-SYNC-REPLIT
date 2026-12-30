import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
async function load(file) {
  const built = await build({
    entryPoints: [fileURLToPath(new URL("../app/src/schedule/" + file, import.meta.url))],
    write: false, bundle: true, platform: "node", format: "cjs", packages: "external",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", built.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

test("schedule dates stay in UTC across DST, leap days, and browser timezones", async () => {
  const m = await load("model.ts");
  const previous = process.env.TZ;
  try {
    for (const tz of ["Pacific/Honolulu", "Asia/Tokyo", "America/Denver"]) {
      process.env.TZ = tz;
      assert.equal(m.fmt("2026-11-18"), "Nov 18");
      assert.equal(m.fmt("2026-11-18", true), "Nov 18, 2026");
      assert.equal(m.addDays("2026-03-08", 1), "2026-03-09");
      assert.equal(m.addDays("2028-02-28", 1), "2028-02-29");
      assert.equal(m.daysBetween("2026-03-07", "2026-03-09"), 2);
      assert.equal(m.monthEnd("2028-02"), "2028-02-29");
      assert.equal(m.addMonths("2026-12", 1), "2027-01");
    }
  } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
});

test("month grids are complete Sunday-first UTC weeks", async () => {
  const { monthGrid, addDays } = await load("model.ts");
  for (const ym of ["2026-11", "2027-02", "2028-02", "2027-05"]) {
    const weeks = monthGrid(ym), flat = weeks.flat();
    assert.ok(weeks.every(w => w.length === 7));
    assert.equal(new Date(flat[0] + "T00:00:00Z").getUTCDay(), 0);
    assert.equal(new Date(flat.at(-1) + "T00:00:00Z").getUTCDay(), 6);
    assert.ok(flat.includes(ym + "-01"));
    flat.slice(1).forEach((d, i) => assert.equal(d, addDays(flat[i], 1)));
  }
});

test("the year chart takes its months from the contract, however long it is", async () => {
  const m = await load("model.ts");
  const [year] = m.chartPages("2026-11-01", "2027-10-31");
  assert.deepEqual([year.length, year[0], year.at(-1)], [12, "2026-11", "2027-10"]);
  assert.equal(m.chartPos("2026-10-01", year), 0);
  assert.equal(m.chartPos("2027-10-31", year, true), 100);
  // A day always lands in its own month's column.
  for (const [from, to] of [["2026-10-15", "2027-04-15"], ["2026-03-15", "2027-03-14"], ["2026-01-01", "2027-12-31"], ["2026-02-01", "2026-02-28"], ["2024-01-01", "2028-06-30"]])
    for (const months of m.chartPages(from, to)) {
      assert.ok(months.length <= 13);
      months.forEach((month, i) => {
        for (const day of ["-01", "-15", "-28"]) {
          const at = (m.chartPos(month + day, months) / 100) * months.length;
          assert.ok(at >= i - 1e-9 && at < i + 1, `${month}${day} in ${from}`);
        }
      });
    }
  const long = m.chartPages("2026-01-01", "2027-12-31");
  assert.deepEqual(long.map((p) => p.length), [12, 12]);
  assert.equal(m.pageLabel(long[1]), "Jan 2027 to Dec 2027");
  assert.equal(m.inChart("2026-12-15", "2027-01-15", long[1]), true);
  assert.equal(m.inChart("2026-04-01", "2026-04-30", long[1]), false);
  assert.deepEqual(m.chartPages("2026-03-15", "2027-03-14").map((p) => p.length), [13]);
  assert.deepEqual(m.chartPages("2026-10-15", "2027-04-15").map((p) => p.length), [7]);
});

test("assignLanes separates overlapping windows and reuses finished lanes", async () => {
  const { assignLanes } = await load("model.ts");

  const nonOverlapping = assignLanes([
    { id: "a", startDate: "2026-11-01", endDate: "2026-11-15" },
    { id: "b", startDate: "2027-01-01", endDate: "2027-01-31" },
  ]);
  assert.equal(nonOverlapping.laneCount, 1);
  assert.equal(nonOverlapping.lanes.get("a"), 0);
  assert.equal(nonOverlapping.lanes.get("b"), 0);

  const overlapping = assignLanes([
    { id: "late", startDate: "2026-11-15", endDate: "2026-12-31" },
    { id: "early", startDate: "2026-11-01", endDate: "2026-11-30" },
  ]);
  assert.equal(overlapping.laneCount, 2);
  assert.equal(overlapping.lanes.get("early"), 0);
  assert.equal(overlapping.lanes.get("late"), 1);

  const touching = assignLanes([
    { id: "nov", startDate: "2026-11-01", endDate: "2026-11-30" },
    { id: "dec", startDate: "2026-12-01", endDate: "2026-12-31" },
  ]);
  assert.equal(touching.laneCount, 1);
  assert.equal(touching.lanes.get("nov"), 0);
  assert.equal(touching.lanes.get("dec"), 0);

  const reused = assignLanes([
    { id: "w1", startDate: "2026-11-01", endDate: "2026-11-30" },
    { id: "w2", startDate: "2026-11-15", endDate: "2026-12-31" },
    { id: "w3", startDate: "2026-12-01", endDate: "2026-12-15" },
  ]);
  assert.equal(reused.laneCount, 2);
  assert.equal(reused.lanes.get("w1"), 0);
  assert.equal(reused.lanes.get("w2"), 1);
  assert.equal(reused.lanes.get("w3"), 0);
});

test("schedule query changes retain unrelated router parameters and filter services by API state", async () => {
  const m = await load("model.ts");
  const result = new URLSearchParams(m.buildQuery("?view=year&keep=1", { view: "month", cat: "irrigation" }));
  assert.equal(result.get("keep"), "1");
  assert.deepEqual(m.parseQuery(result.toString()), { view: "month", cat: "irrigation" });
  assert.equal(m.parseQuery("?view=invalid").view, null);
  assert.equal(new URLSearchParams(m.buildQuery(result.toString(), { cat: null })).has("cat"), false);
  const services = [
    { id: "one", category: "landscape", windows: [{ state: "done" }, { state: "open" }] },
    { id: "two", category: "irrigation", windows: [{ state: "overdue" }] },
  ];
  assert.deepEqual(m.filterServices(services, null, "open").map(s => s.id), ["one"]);
  assert.deepEqual(m.filterServices(services, "irrigation", "done"), []);
  assert.equal(m.money(145), "$1.45");
  assert.equal(m.money(8500), "$85.00");
});

test("schedule completion preserves the competing completion payload and sends empty notes as null", async () => {
  const a = await load("api.ts"), old = globalThis.fetch;
  const completion = { id: "existing", completedBy: { id: "author", name: "Another crew member" }, completedOn: "2026-11-18" };
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "/api/schedule/windows/window-id/complete");
    assert.deepEqual(JSON.parse(opts.body), { completedOn: "2026-11-18", note: null });
    return Response.json({ error: "Already done", completion }, { status: 409 });
  };
  try {
    const result = await a.completeWindow("window-id", { completedOn: "2026-11-18", note: null });
    assert.equal(result.kind, "conflict");
    assert.deepEqual(result.completion, completion);
  } finally { globalThis.fetch = old; }
});

test("photos upload sequentially and only succeed after attachment; retry retains each file key", async () => {
  const a = await load("api.ts"), old = globalThis.fetch;
  const files = a.newPending([new File(["a"], "a.png", { type: "image/png" }), new File(["b"], "b.png", { type: "image/png" })]);
  assert.notEqual(files[0].key, files[1].key);
  const calls = [], progress = [];
  let failedOnce = false;
  globalThis.fetch = async (url, opts) => {
    calls.push([url, opts.method]);
    if (url === "/api/objects/upload") return Response.json({ uploadURL: "https://upload.example/file" });
    if (opts.method === "PUT") {
      assert.equal(opts.headers["Content-Type"], "image/png");
      return new Response("", { status: 200 });
    }
    assert.equal(url, "/api/schedule/completions/original/photos");
    const body = JSON.parse(opts.body);
    if (body.idempotencyKey === files[0].key && !failedOnce) {
      failedOnce = true;
      return Response.json({ error: "Upload not received" }, { status: 422 });
    }
    assert.ok(files.some(p => p.key === body.idempotencyKey));
    return Response.json({ id: body.idempotencyKey }, { status: 201 });
  };
  try {
    const { failed, terminal } = await a.uploadPhotos("original", files, (i, n) => progress.push([i, n]));
    assert.equal(terminal, null);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].item, files[0]);
    assert.deepEqual(progress, [[1, 2], [2, 2]]);
    assert.deepEqual(calls.map(c => c[1]), ["POST", "PUT", "POST", "POST", "PUT", "POST"]);
    assert.deepEqual(await a.uploadPhotos("original", [failed[0].item]), { failed: [], terminal: null });
  } finally { globalThis.fetch = old; }
});

test("failed file PUTs never attach and undone completions stop remaining claims", async () => {
  const a = await load("api.ts"), old = globalThis.fetch;
  const files = a.newPending([new File(["a"], "a.png", { type: "image/png" }), new File(["b"], "b.png", { type: "image/png" })]);
  let puts = 0, attachments = 0;
  globalThis.fetch = async (url, opts) => {
    if (url === "/api/objects/upload") return Response.json({ uploadURL: "https://upload.example/file" });
    if (opts.method === "PUT") {
      puts++;
      return new Response("", { status: 500 });
    }
    attachments++;
    return Response.json({ id: "unexpected" });
  };
  try {
    const result = await a.uploadPhotos("original", files);
    assert.equal(result.failed.length, 2);
    assert.equal(puts, 2);
    assert.equal(attachments, 0);
    puts = 0;
    globalThis.fetch = async (url, opts) => {
      if (url === "/api/objects/upload") return Response.json({ uploadURL: "https://upload.example/file" });
      if (opts.method === "PUT") { puts++; return new Response("", { status: 200 }); }
      attachments++;
      return Response.json({ error: "This done mark was undone; photos can't be added." }, { status: 409 });
    };
    const terminal = await a.uploadPhotos("original", files);
    assert.equal(terminal.failed.length, 2);
    assert.equal(terminal.terminal.status, 409);
    assert.equal(puts, 1);
    assert.equal(attachments, 1);
    assert.equal(terminal.failed[1].item.key, files[1].key);
  } finally { globalThis.fetch = old; }
});
