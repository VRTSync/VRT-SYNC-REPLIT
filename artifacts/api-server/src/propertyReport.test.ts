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
import { todayInDenver } from "./scheduleDates";

let client: pg.PoolClient, server: Server, base: string;
const home = randomUUID(), other = randomUUID(), company = randomUUID();
const people: Record<string, string> = {};
const today = todayInDenver();
const day = (n: number) => new Date(Date.parse(today + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const sql = (text: string, values: unknown[] = []) => client.query(text, values);
async function read(role: string, o: { id?: string; from?: string; to?: string } = {}, status = 200) {
  const r = await fetch(`${base}/api/app/reports/property?${new URLSearchParams({ communityId: o.id ?? home, from: o.from ?? day(-29), to: o.to ?? today })}`, { headers: { "x-user": people[role] ?? "" } });
  assert.equal(r.status, status, role);
  return r.json() as Promise<any>;
}
async function insert(table: string, row: Record<string, unknown>) {
  const id = randomUUID(), all = { id, ...row }, keys = Object.keys(all);
  await sql(`insert into ${table}(${keys.join(",")}) values(${keys.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(all));
  return id;
}
const item = (title: string, status: string, o: object = {}) =>
  insert("hub_items", { community_id: home, type: "extra_work", category: "tree", title, created_side: "hoa", created_by: people.pm, status, contractor_company_id: company, ...o });
async function service(name: string, contract: string, end: string, done?: string) {
  const s = await insert("contract_services", { contract_id: contract, name, category: "landscape", kind: "counted" });
  const w = await insert("contract_service_windows", { service_id: s, seq: 1, start_date: day(-300), end_date: end });
  if (done) await insert("contract_service_completions", { window_id: w, completed_on: done, completed_by: people.am });
}

before(async () => {
  assert.notEqual(process.env.NODE_ENV, "production");
  client = await pool.connect();
  await sql("begin");
  mock.method(db, "transaction", fixtureDb(client).transaction);
  mock.method(pool, "query", client.query.bind(client));
  await sql("insert into communities(id,name) values($1,'Home'),($2,'Other')", [home, other]);
  await sql("insert into companies(id,name,normalized_name,kind) values($1::varchar,'Green Co',$1::varchar,'contractor')", [company]);
  for (const [name, role, co] of [["admin", "admin"], ["pm", "property_manager"], ["hoa", "hoa_admin"], ["board", "hoa_member"], ["crew", "contractor", company], ["am", "contractor_manager", company], ["outsider", "property_manager"], ["client", "client_admin"], ["creator", "map_creator"]]) {
    const uid = (people[name] = randomUUID());
    await sql("insert into users(id,username,password,display_name,role,hoa_community_id,company_id) values($1::varchar,$1::varchar,'test','Tester',$2,$3,$4)", [uid, role, role.startsWith("hoa") ? home : null, co ?? null]);
    if (name !== "outsider") await sql("insert into community_members(user_id,community_id) values($1,$2)", [uid, home]);
  }
  await item("Finished", "completed", { completed_on: day(-3), completed_at: new Date(), price_cents: 42000, location_text: "Pool" });
  await item("Finished last quarter", "completed", { completed_on: day(-70), completed_at: new Date(Date.now() - 70 * 864e5) });
  await item("Outside", "handled_outside", { outside_at: new Date(), outside_done_on: day(-5), outside_vendor: "Fence Co", price_cents: 9900 });
  await item("Cancelled", "cancelled", { cancelled_at: new Date() });
  await item("Small price", "price_sent", { price_cents: 20000, created_at: new Date(Date.now() - 2 * 864e5) });
  await item("Big price", "price_sent", { price_cents: 90000000 });
  await item("Reviewed", "price_sent", { price_cents: 90000000, screened_at: new Date() });
  await item("Late job", "acknowledged", { type: "service_request", planned_date: day(-4), safety: true });
  await item("Planned job", "approved", { planned_date: day(6) });
  await item("Unsent", "needs_routing", { type: "service_request", contractor_company_id: null });
  await item("Next door", "submitted", { community_id: other });
  const contract = (o: object) => insert("contracts", { community_id: home, contractor_company_id: company, contract_type: "Landscape", start_date: day(-350), end_date: day(120), is_active: true, ...o });
  const now = await contract({}), old = await contract({ start_date: day(-400), end_date: day(-10), is_active: false }), soon = await contract({ start_date: day(5), end_date: day(300) });
  await service("Done", now, day(-1), day(-2));
  await service("Late", now, day(-1));
  await service("Next", now, day(20));
  await service("Far off", now, day(60));
  await service("Old and done", old, day(-12), day(-15));
  await service("Old, never done", old, day(-12));
  await service("New contract", soon, day(25));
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

it("lists work finished in the dates, and everything open today", async () => {
  const r = await read("pm");
  assert.deepEqual([r.community, r.today], ["Home", today]);
  assert.deepEqual(r.finished.map((w: any) => [w.title, w.finishedOn, w.contractor, w.priceCents, w.outside, w.place]), [
    ["Finished", day(-3), "Green Co", 42000, null, "Pool"],
    ["Outside", day(-5), null, null, "Fence Co", null],
  ]);
  assert.deepEqual(r.open.map((w: any) => w.title), ["Late job", "Small price", "Big price", "Reviewed", "Planned job", "Unsent"]);
  const wide = await read("pm", { from: day(-90) });
  assert.equal(wide.finished.length, 3);
  assert.equal(wide.open.length, 6);
});
it("says who each work order is waiting on, by role and never as you", async () => {
  for (const role of ["pm", "hoa", "board", "admin"]) {
    const by = Object.fromEntries((await read(role)).open.map((w: any) => [w.title, w]));
    assert.equal(by["Small price"].waiting, "Waiting on the Property Manager, 2 days", role);
    assert.equal(by["Reviewed"].waiting, "Waiting on the HOA Admin");
    assert.equal(by["Late job"].waiting, "Waiting on Green Co, 4 days");
    assert.equal(by["Planned job"].waiting, null);
    assert.equal(by["Unsent"].waiting, "Waiting on the Property Manager");
    assert.deepEqual(Object.values(by).filter((w: any) => w.decision).length, 3);
  }
});
it("counts contract services the way the Schedule does", async () => {
  const r = await read("board");
  assert.deepEqual(r.services.map((s: any) => [s.name, s.state, s.day]), [
    ["Done", "done", day(-2)], ["Old and done", "done", day(-15)], ["Late", "late", day(-1)], ["Next", "next", day(20)], ["New contract", "next", day(25)],
  ]);
});
it("includes the invoices that the Invoices page has for those dates", async () => {
  const i = { community_id: home, contractor: "Green Co", service_type: "Mulch", cost: 100 };
  await insert("invoices", { ...i, completion_date: day(-4) });
  await insert("invoices", { ...i, completion_date: day(-60) });
  assert.deepEqual((await read("hoa")).invoices.map((x: any) => x.invoiceDate), [day(-4)]);
});
it("is only for the people on the property, and never for contractors", async () => {
  for (const role of ["am", "crew", "client", "creator", "outsider"]) await read(role, {}, 403);
  await read("nobody", {}, 401);
  await read("hoa", { id: other }, 403);
  await read("admin", { id: other });
  await read("admin", { id: "missing" }, 404);
});
it("refuses dates that make no sense", async () => {
  await read("pm", { from: today, to: day(-1) }, 400);
  await read("pm", { from: "2020-01-01" }, 400);
  await read("pm", { from: "soon" }, 400);
});
