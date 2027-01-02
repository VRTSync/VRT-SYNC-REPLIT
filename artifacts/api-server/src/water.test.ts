import assert from "node:assert/strict";
import { before, after, it, mock } from "node:test";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import express from "express";
import type pg from "pg";
import { db, pool } from "./db";
import { fixtureDb } from "./testUtils/fixtureDb";
import { loadCurrentUser } from "./auth";
import { registerRoutes } from "./routes/routes";
import { overlaps, spread } from "./water";

let client: pg.PoolClient, server: Server, base: string;
const home = randomUUID(), other = randomUUID(), company = randomUUID(), rival = randomUUID();
const people: Record<string, string> = {};
const url = "/api/app/water", page = `${url}?communityId=${home}`;
const sql = (text: string, values: unknown[] = []) => client.query(text, values);
async function call(path: string, role: string, body?: object, status = 200, method = body ? "POST" : "GET") {
  const r = await fetch(base + path, { method, headers: { "x-user": people[role] ?? "", "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const raw = await r.text();
  assert.equal(r.status, status, `${method} ${path} ${role} ${raw.slice(0, 200)}`);
  return raw ? JSON.parse(raw) : null;
}
const bill = (o: object = {}) => ({ meter: "4410872", from: "2026-01-01", to: "2026-01-31", amount: 31, cost: 310, source: "Pasted", ...o });
const add = (bills: object[], status = 200, role = "admin", unit = "kgal") => call(url + "/bills", role, { communityId: home, unit, bills }, status);

before(async () => {
  assert.notEqual(process.env.NODE_ENV, "production");
  client = await pool.connect();
  await sql("begin");
  mock.method(db, "transaction", fixtureDb(client).transaction);
  mock.method(pool, "query", client.query.bind(client));
  await sql("insert into communities(id,name) values($1,'Home'),($2,'Other')", [home, other]);
  for (const id of [company, rival]) await sql("insert into companies(id,name,normalized_name,kind) values($1::varchar,$1::varchar,$1::varchar,'contractor')", [id]);
  for (const [name, role, co] of [["admin", "admin"], ["pm", "property_manager"], ["hoa", "hoa_admin"], ["board", "hoa_member"], ["crew", "contractor", company], ["am", "contractor_manager", company], ["rival", "contractor_manager", rival], ["outsider", "property_manager"], ["client", "client_admin"], ["creator", "map_creator"]]) {
    const uid = (people[name] = randomUUID());
    await sql("insert into users(id,username,password,display_name,role,hoa_community_id,company_id) values($1::varchar,$1::varchar,'test','Tester',$2,$3,$4)", [uid, role, role.startsWith("hoa") ? home : null, co ?? null]);
    if (name !== "outsider") await sql("insert into community_members(user_id,community_id) values($1,$2)", [uid, home]);
  }
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: req.header("x-user") } as typeof req.session; next(); });
  app.use(loadCurrentUser);
  server = await registerRoutes(app);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
});
after(async () => {
  server?.close();
  mock.restoreAll();
  await client?.query("rollback");
  client?.release();
  await pool.end();
});

it("spreads a bill over its days and knows when a month is complete", () => {
  const m = spread([
    { startOn: "2026-01-16", endOn: "2026-02-15", gallons: 3100, costCents: 31000 },
    { startOn: "2026-02-15", endOn: "2026-02-28", gallons: 1400, costCents: null },
  ]);
  assert.deepEqual(m["2026-01"], { gallons: 1600, cost: 160, full: false });
  assert.deepEqual(m["2026-02"], { gallons: 2900, cost: null, full: true });
  assert.deepEqual(spread([{ startOn: "2024-02-01", endOn: "2024-02-29", gallons: 29, costCents: 0 }])["2024-02"], { gallons: 29, cost: 0, full: true });
  assert.equal(overlaps({ from: "2026-01-01", to: "2026-01-31" }, { from: "2026-01-31", to: "2026-02-28" }), false);
  assert.equal(overlaps({ from: "2026-01-01", to: "2026-01-31" }, { from: "2026-01-30", to: "2026-02-28" }), true);
  assert.equal(overlaps({ from: "2026-01-01", to: "2026-01-01" }, { from: "2026-01-01", to: "2026-01-01" }), true);
});
it("lets only staff change anything", async () => {
  await add([bill(), bill({ meter: "4410873", cost: null })]);
  const w = await call(page, "admin");
  assert.deepEqual(w.can, { edit: true, work: true });
  assert.equal(w.bills.length, 2);
  const meterId = w.meters[0].id;
  for (const role of ["pm", "hoa", "board", "crew", "am", "rival", "outsider", "client", "creator"]) {
    await add([bill({ from: "2026-03-01", to: "2026-03-31" })], 403, role);
    await call(`${url}/bills/${w.bills[0].id}`, role, undefined, 403, "DELETE");
    await call(`${url}/meters/${meterId}`, role, { name: "Mine" }, 403, "PATCH");
    await call(`${url}/notes`, role, { meterId, month: "2026-01", text: "No" }, 403, "PUT");
  }
});
it("shows each person what they should see", async () => {
  for (const role of ["pm", "hoa", "board"]) {
    const w = await call(page, role);
    assert.deepEqual(w.can, { edit: false, work: role !== "board" });
    assert.deepEqual(w.bills, []);
    assert.deepEqual(w.meters[0].months["2026-01"], { gallons: 31000, cost: 310, full: true });
  }
  for (const role of ["am", "rival", "crew", "outsider", "client", "creator"]) await call(page, role, undefined, 403);
  await call(`${url}?communityId=${other}`, "hoa", undefined, 403);
  await call(url, "admin", undefined, 400);
});
it("gives a Property Manager every property of theirs that has bills", async () => {
  await sql("insert into water_meters(community_id,number,name,unit) values($1,'77','Next door','gal')", [other]);
  const all = await call(url + "/all", "pm");
  assert.deepEqual(all.properties.map((p: any) => [p.id, p.name]), [[home, "Home"]]);
  assert.deepEqual(all.properties[0].meters, (await call(page, "pm")).meters);
  assert.deepEqual((await call(url + "/all", "outsider")).properties, []);
  for (const role of ["am", "crew", "hoa", "board", "client", "creator"]) await call(url + "/all", role, undefined, 403);
});
it("refuses bills that can't be right, and saves none of them", async () => {
  const count = async () => Number((await sql("select count(*) from water_bills")).rows[0].count);
  const before = await count();
  const cases: [object, RegExp][] = [
    [{ from: "2026-01-20", to: "2026-02-10" }, /already on another bill/],
    [{ from: "2026-03-31", to: "2026-03-01" }, /before the start/],
    [{ from: "2099-01-01", to: "2099-01-31" }, /hasn't come yet/],
    [{ from: "1999-01-01", to: "1999-01-31" }, /check the dates/],
    [{ from: "2023-01-01", to: "2025-01-31" }, /check the dates/],
  ];
  for (const [o, why] of cases) assert.match((await add([bill({ from: "2026-05-01", to: "2026-05-31" }), bill(o)], 400)).error, why);
  await add([bill({ from: "2026-05-01", to: "2026-05-31" }), bill({ from: "2026-05-15", to: "2026-06-15" })], 400);
  for (const o of [{ amount: -1 }, { cost: -1 }, { meter: "" }, { from: "2026-02-30" }]) await add([bill(o)], 400);
  await add([], 400);
  await add([bill()], 400, "admin", "liters");
  assert.equal(await count(), before);
  await call(url + "/bills", "admin", { communityId: randomUUID(), unit: "gal", bills: [bill()] }, 404);
});
it("converts units, names meters and finds them by number or name", async () => {
  await add([bill({ meter: "99", from: "2026-01-01", to: "2026-01-31", amount: 100, cost: 12.34 })], 200, "admin", "ccf");
  let w = await call(page, "admin");
  const m = w.meters.find((x: any) => x.number === "99");
  assert.equal(m.name, "Meter 99");
  assert.equal(m.months["2026-01"].gallons, 74805);
  assert.equal(m.months["2026-01"].cost, 12.34);
  await call(`${url}/meters/${m.id}`, "admin", { name: "Pool" }, 200, "PATCH");
  await add([bill({ meter: "pool", from: "2026-01-31", to: "2026-02-28" })]);
  w = await call(page, "admin");
  assert.equal(w.meters.filter((x: any) => x.number === "99" || x.name.includes("pool")).length, 1);
  assert.equal(w.bills.filter((b: any) => b.meterId === m.id).length, 2);
  await call(`${url}/meters/${randomUUID()}`, "admin", { name: "x" }, 404, "PATCH");
  await call(`${url}/meters/${m.id}`, "admin", { name: "  " }, 400, "PATCH");
});
it("takes out a wrong bill, and the meter with its last one", async () => {
  await add([bill({ meter: "typo" })]);
  let w = await call(page, "admin");
  const m = w.meters.find((x: any) => x.number === "typo");
  await call(`${url}/bills/${w.bills.find((b: any) => b.meterId === m.id).id}`, "admin", undefined, 200, "DELETE");
  w = await call(page, "admin");
  assert.ok(!w.meters.some((x: any) => x.number === "typo"));
  await call(`${url}/bills/${randomUUID()}`, "admin", undefined, 404, "DELETE");
});
it("keeps notes and the work order that checked a month", async () => {
  const w = await call(page, "admin"), meterId = w.meters.find((x: any) => x.number === "4410872").id;
  await call(`${url}/notes`, "admin", { meterId, month: "2026-01", text: "New sod" }, 200, "PUT");
  assert.equal((await call(page, "board")).notes[0].text, "New sod");
  await call(`${url}/notes`, "admin", { meterId, month: "2026-01", text: null }, 200, "PUT");
  assert.deepEqual((await call(page, "board")).notes, []);
  await call(`${url}/notes`, "admin", { meterId, month: "2026-13", text: "x" }, 400, "PUT");
  const item = async (by: string, community = home) => (await sql(
    "insert into hub_items(community_id,type,category,title,created_side,created_by,status,contractor_company_id) values($1,'service_request','irrigation','Check the meter','hoa',$2,'submitted',$3) returning id", [community, people[by], company])).rows[0].id;
  const mine = await item("pm");
  await sql("insert into hub_item_companies(item_id,company_id) values($1,$2)", [mine, company]);
  await call(`${url}/work`, "board", { meterId, month: "2026-01", itemId: mine }, 403, "PUT");
  await call(`${url}/work`, "hoa", { meterId, month: "2026-01", itemId: mine }, 404, "PUT");
  await call(`${url}/work`, "outsider", { meterId, month: "2026-01", itemId: mine }, 404, "PUT");
  await call(`${url}/work`, "pm", { meterId, month: "2026-01", itemId: await item("pm", other) }, 404, "PUT");
  await call(`${url}/work`, "pm", { meterId, month: "2026-01", itemId: mine }, 200, "PUT");
  const seen = async (role: string) => (await call(page, role)).notes[0]?.work;
  assert.equal((await seen("hoa")).id, mine);
  // Not even the contractor on that work order can open Water.
  await call(page, "am", undefined, 403);
  await call(`${url}/work`, "am", { meterId, month: "2026-01", itemId: mine }, 403, "PUT");
  // A second one does not take its place.
  await call(`${url}/work`, "hoa", { meterId, month: "2026-01", itemId: await item("hoa") }, 200, "PUT");
  assert.equal((await seen("pm")).id, mine);
  await sql("update hub_items set status='completed',completed_at=now() where id=$1", [mine]);
  assert.equal((await seen("pm")).open, false);
  await sql("update hub_items set status='cancelled' where id=$1", [mine]);
  assert.equal(await seen("pm"), undefined);
});
it("feeds the phone app's water box", async () => {
  const rows = await call(`/api/reports/water-usage?communityId=${home}`, "pm");
  const january = rows.find((r: any) => r.month === 1 && r.year === 2026);
  assert.equal(january.unit, "gallons");
  assert.ok(january.usage_amount > 100000);
  assert.deepEqual(await call(`/api/reports/water-usage?communityId=${other}`, "admin"), []);
});
