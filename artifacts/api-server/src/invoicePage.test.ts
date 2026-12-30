import assert from "node:assert/strict";
import { before, after, it, mock } from "node:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import express from "express";
import type pg from "pg";
import { db, pool } from "./db";
import { fixtureDb } from "./testUtils/fixtureDb";
import { loadCurrentUser } from "./auth";
import { ObjectStorageService } from "./objectStorage";
import { registerRoutes } from "./routes/routes";
import { todayInDenver } from "./scheduleDates";

let client: pg.PoolClient, server: Server, base: string;
const home = randomUUID(), other = randomUUID(), company = randomUUID(), rival = randomUUID();
const zone = randomUUID(), oak = randomUUID(), gone = randomUUID(), foreign = randomUUID();
const people: Record<string, string> = {};
const today = todayInDenver();
const list = "/api/app/invoices", queue = "/api/staff/places";
const sql = (text: string, values: unknown[] = []) => client.query(text, values);
async function call(path: string, role: string, body?: object, status = 200, method = body ? "POST" : "GET") {
  const r = await fetch(base + path, { method, headers: { "x-user": people[role] ?? "", "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const raw = await r.text();
  assert.equal(r.status, status, `${method} ${path} ${role} ${raw.slice(0, 200)}`);
  return raw ? JSON.parse(raw) : null;
}
const pdf = () => ({ url: "https://storage.googleapis.com/b/private/uploads/" + randomUUID(), name: "Invoice 1.pdf" });
const entry = (o: object = {}) => ({ communityId: home, title: "December maintenance", category: "landscape", invoiceDate: today, amount: 3850, note: null, pdf: pdf(), place: { items: [], whole: true }, ...o });
const find = async (role: string, id: string, extra = "") => (await call(`${list}?communityId=${home}${extra}`, role)).invoices.find((i: { id: string }) => i.id === id);

before(async () => {
  assert.notEqual(process.env.NODE_ENV, "production");
  process.env.STRICT_UPLOAD_URL_VALIDATION = "false";
  client = await pool.connect();
  await sql("begin");
  await sql(`create temp table notifications(like public.notifications including defaults);
    create temp table push_tokens(like public.push_tokens including defaults);`);
  mock.method(db, "transaction", fixtureDb(client).transaction);
  mock.method(pool, "query", client.query.bind(client));
  mock.method(ObjectStorageService.prototype, "claimObjectForCaller", async (url: string) => "/objects/" + url.split("/").pop());
  mock.method(ObjectStorageService.prototype, "getObjectEntityFile", async (path: string) => ({ path, getMetadata: async () => [{ contentType: path.includes("photo") ? "image/jpeg" : "application/pdf", size: 1000 }] }));
  mock.method(ObjectStorageService.prototype, "downloadObject", async (_: unknown, res: express.Response) => { res.setHeader("Cache-Control", "public, max-age=3600"); res.setHeader("Content-Type", "application/json"); res.setHeader("Content-Length", 13); setTimeout(() => res.headersSent || res.end('{"file":true}'), 20); });
  await sql("insert into communities(id,name) values($1,'Home'),($2,'Other')", [home, other]);
  for (const [id, name] of [[company, "Crew"], [rival, "Rival"]])
    await sql("insert into companies(id,name,normalized_name,kind,crew_features) values($1::varchar,$2,$1::varchar,'contractor',true)", [id, name + " " + id.slice(0, 5)]);
  for (const [name, role, co] of [["admin", "admin"], ["pm", "property_manager"], ["hoa", "hoa_admin"], ["board", "hoa_member"], ["crew", "contractor", company], ["am", "contractor_manager", company], ["rival", "contractor_manager", rival], ["outsider", "property_manager"], ["client", "client_admin"], ["creator", "map_creator"]]) {
    const uid = (people[name] = randomUUID());
    await sql("insert into users(id,username,password,display_name,role,hoa_community_id,company_id) values($1::varchar,$1::varchar,'test','Tester',$2,$3,$4)", [uid, role, role.startsWith("hoa") ? home : null, co ?? null]);
    if (name !== "outsider") await sql("insert into community_members(user_id,community_id) values($1,$2)", [uid, home]);
  }
  for (const [id, where, type, label, archived] of [[zone, home, "zone", "Zone 11", false], [oak, home, "tree", "Oak", false], [gone, home, "tree", "Old elm", true], [foreign, other, "tree", "Not ours", false]])
    await sql("insert into assets(id,community_id,asset_type,label,latitude,longitude,is_archived) values($1,$2,$3,$4,40,-105,$5)", [id, where, type, label, archived]);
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

/** A price that is approved and ready to finish. */
async function job(o: { type?: string; asset?: string | null } = {}) {
  const [row] = (await sql(
    `insert into hub_items(community_id,type,category,title,created_side,created_by,status,contractor_company_id,acknowledged_at,price_cents,approved_at,approved_by,asset_id,latitude,longitude,location_text,require_completion_photo)
     values($1,$2,'irrigation','Repair the drip line','hoa',$3,$4,$5,now(),48500,now(),$3,$6,40,-105,'By the pool',false) returning id,version`,
    [home, o.type ?? "extra_work", people.pm, o.type === "service_request" ? "acknowledged" : "approved", company, o.asset ?? null],
  )).rows;
  await sql("insert into hub_item_companies(item_id,company_id) values($1,$2)", [row.id, company]);
  return row as { id: string; version: number };
}
const finish = async (j: { id: string }, place: object | undefined, role = "am", o: object = {}) => {
  const { version } = (await sql("select version from hub_items where id=$1", [j.id])).rows[0];
  return call(`/api/synchub/items/${j.id}/complete`, role, { version, completedOn: today, photos: [], invoicePdf: { uploadURL: pdf().url, idempotencyKey: randomUUID(), fileName: "Invoice 9.pdf" }, ...(place ? { place } : {}), ...o });
};

it("1. Only the people on a property open its invoices, and never crews", async () => {
  for (const role of ["admin", "pm", "hoa", "board", "am"]) await call(`${list}?communityId=${home}`, role);
  for (const role of ["crew", "outsider", "client", "creator"]) await call(`${list}?communityId=${home}`, role, undefined, 403);
  for (const role of ["pm", "hoa", "board", "am"]) await call(`${list}?communityId=${other}`, role, undefined, 403);
  await call(list, "", undefined, 401);
  assert.deepEqual((await call(list, "outsider")).invoices, []);
});
it("2. Account Managers and staff add; everyone else only looks", async () => {
  for (const role of ["pm", "hoa", "board", "crew", "outsider"]) await call(list, role, entry(), 403);
  await call(list, "am", entry({ communityId: other }), 403);
  const { id } = await call(list, "am", entry({ contractor: "Someone else" }), 201);
  const seen = await find("board", id);
  assert.equal(seen.contractor.startsWith("Crew"), true);
  assert.deepEqual([seen.amount, seen.place, seen.placing, seen.canEdit, seen.work], [3850, { items: [], whole: true }, false, false, null]);
  assert.equal((await find("am", id)).canEdit, true);
  assert.equal(await find("rival", id), undefined);
  await call(`${list}/${id}`, "rival", entry(), 403, "PUT");
  await call(`${list}/${id}`, "pm", undefined, 403, "DELETE");
  await call(`${list}/${id}`, "am", entry({ pdf: null, amount: null, title: "Renamed" }), 200, "PUT");
  assert.deepEqual([(await find("pm", id)).title, (await find("pm", id)).amount, (await find("pm", id)).pdf.name], ["Renamed", null, "Invoice 1.pdf"]);
  await call(`${list}/${id}`, "am", undefined, 200, "DELETE");
  assert.equal(await find("admin", id), undefined);
});
it("3. Bad entries are refused in plain words", async () => {
  const future = String(+today.slice(0, 4) + 1) + today.slice(4, 8) + "01";
  for (const bad of [{ pdf: null }, { title: " " }, { category: "roads" }, { invoiceDate: future }, { amount: -1 }, { pdf: { url: "https://x/photo", name: "a.jpg" } }])
    assert.match((await call(list, "am", entry(bad), 400)).error, /\w/);
  await call(list, "admin", entry(), 400);
  const { id } = await call(list, "admin", entry({ contractor: "Outside Co" }), 201);
  assert.equal((await find("pm", id)).contractor, "Outside Co");
  assert.equal(await find("am", id), undefined);
});
it("4. A finished work order brings its invoice and its place", async () => {
  const j = await job();
  assert.equal(await find("pm", j.id), undefined);
  const done = await finish(j, { items: [zone, oak, zone], whole: false });
  assert.deepEqual(done.place.items.map((x: { id: string }) => x.id).sort(), [zone, oak].sort());
  for (const role of ["admin", "pm", "hoa", "board", "am"]) {
    const i = await find(role, j.id);
    assert.deepEqual([i.amount, i.pdf.name, i.work.href, i.place.items.length, i.placing, i.canEdit], [485, "Invoice 9.pdf", "/synchub/items/" + j.id, 2, false, false], role);
  }
  assert.equal(await find("rival", j.id), undefined);
  // Every item it was done on shows the work and the invoice, not only the first.
  for (const asset of [zone, oak]) {
    assert.ok(await find("pm", j.id, "&assetId=" + asset));
    assert.ok((await call(`/api/assets/${asset}/work`, "pm")).items.some((w: { id: string }) => w.id === j.id));
  }
  // Once it is reopened, that invoice no longer stands.
  const { version } = (await sql("select version from hub_items where id=$1", [j.id])).rows[0];
  await call(`/api/synchub/items/${j.id}/reopen`, "pm", { version, reason: "not_right", note: "Still leaking", photos: [] });
  assert.equal(await find("pm", j.id), undefined);
});
it("5. The map never stops anyone from finishing; staff get what is left", async () => {
  const cases: [object | undefined, string | null, number][] = [
    [undefined, null, 0], [{ items: [], whole: false }, zone, 0], [{ items: [gone, foreign, "nonsense"], whole: false }, gone, 0], [undefined, oak, 1],
  ];
  for (const [place, asset, items] of cases) {
    const j = await job({ asset });
    assert.equal((await finish(j, place)).status.key, "completed");
    const i = await find("pm", j.id), waiting = (await call(queue, "admin")).items.find((x: { id: string }) => x.id === j.id);
    assert.equal(i.place.items.length, items, JSON.stringify(place));
    assert.equal(i.placing, !items);
    assert.equal(!!waiting, !items);
    if (waiting) assert.deepEqual([waiting.kind, waiting.spot, waiting.pin, waiting.pdf], ["work_order", "By the pool", [-105, 40], i.pdf.href]);
  }
});
it("6. Crews say where it was, and adding the invoice later keeps it", async () => {
  const j = await job();
  const { version } = (await sql("update hub_items set crew_user_id=$2 where id=$1 returning version", [j.id, people.crew])).rows[0];
  await call(`/api/synchub/items/${j.id}/crew-done`, "crew", { version, completedOn: today, photos: [], place: { items: [zone], whole: false } });
  await finish(j, undefined, "am", { completedOn: undefined });
  assert.equal((await find("pm", j.id)).place.items[0].id, zone);
});
it("7. Staff place work and correct it; nobody else can", async () => {
  const j = await job({ type: "service_request" });
  const { version } = (await sql("select version from hub_items where id=$1", [j.id])).rows[0];
  await call(`/api/synchub/items/${j.id}/complete`, "am", { version, completedOn: today, photos: [] });
  const { id } = await call(list, "am", entry({ place: { items: [], whole: false } }), 201);
  assert.equal((await find("pm", id)).placing, true);
  const before = (await call(queue + "?countsOnly=1", "admin")).count;
  for (const role of ["pm", "hoa", "board", "am", "crew", "creator"]) {
    await call(queue, role, undefined, 403);
    await call(`${queue}/${j.id}?kind=work_order`, role, undefined, 403);
    await call(`${queue}/${j.id}`, role, { kind: "work_order", items: [zone] }, 403, "PUT");
  }
  for (const items of [[], [foreign], [gone]]) await call(`${queue}/${j.id}`, "admin", { kind: "work_order", items }, 400, "PUT");
  await call(`${queue}/${randomUUID()}`, "admin", { kind: "invoice", whole: true }, 404, "PUT");
  await call(`${queue}/${j.id}`, "admin", { kind: "work_order", items: [zone] }, 200, "PUT");
  await call(`${queue}/${id}`, "admin", { kind: "invoice", items: [oak] }, 200, "PUT");
  assert.equal((await call(queue + "?countsOnly=1", "admin")).count, before - 2);
  assert.equal((await find("am", id)).place.items[0].id, oak);
  assert.deepEqual((await call(`${queue}/${j.id}?kind=work_order`, "admin")).place, { items: [zone], whole: false });
  await call(`${queue}/${j.id}`, "admin", { kind: "work_order", whole: true }, 200, "PUT");
  assert.deepEqual((await call(`/api/synchub/items/${j.id}`, "pm")).place, { whole: true, items: [] });
  // A service request has no invoice of its own.
  assert.equal(await find("pm", j.id), undefined);
});
it("8. PDFs open only for people who can see the invoice", async () => {
  const { id } = await call(list, "am", entry(), 201);
  for (const role of ["admin", "pm", "hoa", "board", "am"]) {
    const r = await fetch(`${base}${list}/${id}/pdf`, { headers: { "x-user": people[role] } });
    assert.equal(r.status, 200, role);
    assert.equal(r.headers.get("cache-control"), "private, no-store");
    await r.text();
  }
  for (const role of ["crew", "rival", "outsider", "client"]) await call(`${list}/${id}/pdf`, role, undefined, 403);
});
it("9. Drafts and imported rows", async () => {
  const add = async (o: string, ...v: unknown[]) => (await sql(`insert into invoices(community_id,contractor,contractor_company_id,completion_date,service_type,cost,${o}) values($1,'Crew',$2,$3,'Irrigation Repair',50,${v.map((_, n) => "$" + (n + 4)).join()}) returning id`, [home, company, today, ...v])).rows[0].id as string;
  const draft = await add("status", "draft"), cancelled = await add("status", "void"), old = await add("source", "master_bill_import");
  for (const role of ["pm", "hoa", "board"]) {
    assert.equal(await find(role, draft), undefined);
    assert.equal((await call(`/api/invoices?communityId=${home}`, role)).some((i: { id: string }) => i.id === draft), false);
    await call(`/api/invoices/${draft}`, role, undefined, 403);
  }
  assert.ok(await find("am", draft));
  assert.equal(await find("admin", cancelled), undefined);
  const imported = await find("am", old);
  assert.deepEqual([imported.title, imported.category, imported.placing, imported.canEdit, imported.pdf], ["Irrigation Repair", "irrigation", false, false, null]);
  await call(`${list}/${old}`, "am", undefined, 403, "DELETE");
  assert.equal((await call(queue, "admin")).items.some((i: { id: string }) => i.id === old), false);
});
it("10. The clean-up removes only the five sample invoices", async () => {
  const text = readFileSync(new URL("../../../lib/db/migrations/0039_invoice_places.sql", import.meta.url), "utf8");
  const cleanup = text.slice(text.indexOf("DELETE FROM invoices"));
  const miramonte = cleanup.match(/community_id = '([^']+)'/)![1], ids = [...cleanup.matchAll(/^    '([^']+)'/gm)].map((m) => m[1]);
  assert.equal(ids.length, 5);
  await sql("insert into communities(id,name) values($1,'Miramonte') on conflict do nothing", [miramonte]);
  const add = (id: string, extra: string) => sql(`insert into invoices(id,community_id,contractor,completion_date,service_type,cost,pdf_object_key) values($1,$2,'X','2026-03-01','Y',1,${extra})`, [id, miramonte]);
  const keep = randomUUID();
  for (const id of ids.slice(1)) await add(id, "null");
  await add(ids[0], "'/objects/real'");
  await add(keep, "null");
  await sql(cleanup);
  assert.deepEqual((await sql("select id from invoices where community_id=$1", [miramonte])).rows.map((r) => r.id).sort(), [ids[0], keep].sort());
});
