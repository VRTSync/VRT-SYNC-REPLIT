import assert from "node:assert/strict";
import { before, after, it, mock } from "node:test";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import express from "express";
import type pg from "pg";
import { db, pool } from "./db";
import { fixtureDb } from "./testUtils/fixtureDb";
import { loadCurrentUser } from "./auth";
import { ObjectStorageService } from "./objectStorage";
import { registerRoutes } from "./routes/routes";

let client: pg.PoolClient, server: Server, base: string;
const home = randomUUID(), other = randomUUID();
const people: Record<string, string> = {};
const root = "/api/app/documents";
const deleted: string[] = [];
type Stored = { type: string; size: number; owner?: string; days?: number };
const stored = new Map<string, Stored>();
const sql = (text: string, values: unknown[] = []) => client.query(text, values);
async function raw(path: string, role: string, body?: object, method = body ? "POST" : "GET") {
  return fetch(base + path, { method, headers: { "x-user": people[role] ?? "", "content-type": "application/json" }, body: body && JSON.stringify(body) });
}
async function call(path: string, role: string, body?: object, status = 200, method?: string) {
  const r = await raw(path, role, body, method), text = await r.text();
  assert.equal(r.status, status, `${method ?? ""} ${path} ${role} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const put = (o: Partial<Stored> = {}) => {
  const id = randomUUID();
  stored.set("/objects/uploads/" + id, { type: "application/pdf", size: 1000, ...o });
  return "https://storage.googleapis.com/b/private/uploads/" + id;
};
const folder = async (name: string, parentId: string | null = null, role = "pm") => (await call(root + "/folders", role, { communityId: home, parentId, name }, 201)).id as string;
const file = async (o: object = {}, role = "pm") => (await call(root + "/files", role, { communityId: home, folderId: null, name: "Bylaws.pdf", url: put(), ...o }, 201)).id as string;
const page = (role = "pm", id = home) => call(`${root}?communityId=${id}`, role);

before(async () => {
  assert.notEqual(process.env.NODE_ENV, "production");
  process.env.STRICT_UPLOAD_URL_VALIDATION = "false";
  client = await pool.connect();
  await sql("begin");
  mock.method(db, "transaction", fixtureDb(client).transaction);
  mock.method(pool, "query", client.query.bind(client));
  mock.method(ObjectStorageService.prototype, "normalizeObjectEntityPath", (url: string) => (url.startsWith("/") ? url : "/objects/uploads/" + url.split("/").pop()));
  mock.method(ObjectStorageService.prototype, "getObjectEntityFile", async (path: string) => {
    const s = stored.get(path);
    assert.ok(s, "no stored file at " + path);
    return {
      path, getMetadata: async () => [{ contentType: s.type, size: s.size, timeCreated: new Date(Date.now() - (s.days ?? 0) * 86400000).toISOString(), metadata: s.owner ? { "custom:aclPolicy": JSON.stringify({ owner: s.owner, visibility: "private" }) } : {} }],
    };
  });
  mock.method(ObjectStorageService.prototype, "claimObjectForCaller", async function (this: ObjectStorageService, url: string, owner: string) {
    const path = this.normalizeObjectEntityPath(url);
    stored.get(path)!.owner = owner;
    return path;
  });
  mock.method(ObjectStorageService.prototype, "deleteObject", async (path: string) => void deleted.push(path));
  mock.method(ObjectStorageService.prototype, "downloadObject", async (_: unknown, res: express.Response) => { res.setHeader("Cache-Control", "public, max-age=3600"); res.setHeader("Content-Type", "application/json"); res.setHeader("Content-Length", 13); setTimeout(() => res.headersSent || res.end('{"file":true}'), 20); });
  await sql("insert into communities(id,name) values($1,'Home'),($2,'Other')", [home, other]);
  for (const [name, role] of [["admin", "admin"], ["pm", "property_manager"], ["hoa", "hoa_admin"], ["board", "hoa_member"], ["crew", "contractor"], ["am", "contractor_manager"], ["outsider", "property_manager"], ["client", "client_admin"], ["creator", "map_creator"]]) {
    const uid = (people[name] = randomUUID());
    await sql("insert into users(id,username,password,display_name,role,hoa_community_id) values($1::varchar,$1::varchar,'test','Tester',$2,$3)", [uid, role, role.startsWith("hoa") ? home : null]);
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

it("1. The right people look, and only the right people change things", async () => {
  const f = await folder("Access"), d = await file({ folderId: f });
  for (const role of ["admin", "pm", "hoa", "board"]) {
    const p = await page(role);
    assert.equal(p.canEdit, role !== "board");
    assert.ok(p.files.some((x: { id: string }) => x.id === d));
    assert.deepEqual(await call(`${root}/files/${d}`, role), { file: true });
  }
  for (const role of ["crew", "am", "outsider", "client", "creator"]) {
    await call(`${root}?communityId=${home}`, role, undefined, 403);
    await call(`${root}/files/${d}`, role, undefined, 403);
  }
  for (const role of ["pm", "hoa", "board"]) await call(`${root}?communityId=${other}`, role, undefined, 403);
  await call(`${root}?communityId=${home}`, "", undefined, 401);
  await call(root, "pm", undefined, 400);
  for (const role of ["board", "crew", "am", "outsider", "client", "creator"]) {
    await call(root + "/folders", role, { communityId: home, name: "No" }, 403);
    await call(root + "/files", role, { communityId: home, name: "No.pdf", url: put() }, 403);
    for (const path of [`/folders/${f}`, `/files/${d}`]) {
      await call(root + path, role, { name: "No" }, 403, "PATCH");
      await call(root + path, role, undefined, 403, "DELETE");
    }
  }
  assert.deepEqual((await page()).folders.map((x: { name: string }) => x.name), ["Access"]);
});

it("2. A file from somewhere else in the app can't be added", async () => {
  const before = (await page()).files.length;
  const someoneElses = put({ owner: people.hoa }), usedAlready = put({ owner: people.pm }), old = put({ days: 3 });
  for (const url of [someoneElses, usedAlready, old, "/objects/uploads/" + someoneElses.split("/").pop()])
    await call(root + "/files", "pm", { communityId: home, name: "Taken.pdf", url }, 403);
  const url = put();
  await call(root + "/files", "pm", { communityId: home, name: "Once.pdf", url }, 201);
  await call(root + "/files", "pm", { communityId: home, name: "Twice.pdf", url }, 403);
  assert.equal((await page()).files.length, before + 1);
  process.env.STRICT_UPLOAD_URL_VALIDATION = "true";
  await call(root + "/files", "pm", { communityId: home, name: "Taken.pdf", url: "/objects/uploads/" + randomUUID() }, 400);
  process.env.STRICT_UPLOAD_URL_VALIDATION = "false";
});

it("3. Size and type come from the stored file", async () => {
  assert.match((await call(root + "/files", "pm", { communityId: home, name: "Big.pdf", url: put({ size: 51 * 1024 * 1024 }) }, 400)).error, /50 MB/);
  assert.match((await call(root + "/files", "pm", { communityId: home, name: "None.pdf", url: put({ size: 0 }) }, 400)).error, /empty/);
  const id = await file({ name: "  Budget\n2027.xlsx ", url: put({ type: "application/vnd.ms-excel; x=1", size: 86 }) });
  const f = (await page()).files.find((x: { id: string }) => x.id === id);
  assert.deepEqual([f.name, f.mime, f.size, f.addedBy, f.folderId], ["Budget 2027.xlsx", "application/vnd.ms-excel", 86, "Tester", null]);
});

it("4. PDFs and pictures open. Everything else downloads", async () => {
  const see = async (o: object, path = "") => {
    const r = await raw(`${root}/files/${await file(o)}${path}`, "board");
    assert.equal(r.headers.get("cache-control"), "private, no-store");
    return r.headers.get("content-disposition")!;
  };
  assert.match(await see({ name: "Bylaws.pdf" }), /^inline; filename="Bylaws.pdf"/);
  assert.match(await see({ name: "Bylaws.pdf" }, "?download=1"), /^attachment;/);
  assert.match(await see({ name: "a.jpg", url: put({ type: "image/jpeg" }) }), /^inline;/);
  assert.match(await see({ name: "x.html", url: put({ type: "text/html" }) }), /^attachment;/);
  assert.match(await see({ name: "x.svg", url: put({ type: "image/svg+xml" }) }), /^attachment;/);
  assert.equal(await see({ name: 'Señor "A".pdf' }), `inline; filename="Se_or _A_.pdf"; filename*=UTF-8''Se%C3%B1or%20%22A%22.pdf`);
});

it("5. Rename and move, but never a folder into itself or onto a name in use", async () => {
  const a = await folder("Minutes"), b = await folder("2026", a), c = await folder("Board", b);
  assert.match((await call(root + "/folders", "pm", { communityId: home, name: "minutes" }, 409)).error, /already a folder called minutes/);
  await folder("Minutes", b);
  for (const to of [a, b, c]) assert.match((await call(`${root}/folders/${a}`, "pm", { folderId: to }, 400, "PATCH")).error, /inside itself/);
  await call(`${root}/folders/${c}`, "hoa", { folderId: null, name: "Board notes" }, 200, "PATCH");
  await call(`${root}/folders/${c}`, "hoa", { name: "MINUTES" }, 409, "PATCH");
  await call(`${root}/folders/${c}`, "hoa", { name: "BOARD NOTES" }, 200, "PATCH");
  await call(`${root}/folders/${c}`, "hoa", {}, 400, "PATCH");
  const d = await file();
  await call(`${root}/files/${d}`, "hoa", { folderId: b }, 200, "PATCH");
  await call(`${root}/files/${d}`, "hoa", { name: "By laws.pdf" }, 200, "PATCH");
  await call(`${root}/files/${d}`, "hoa", { name: " " }, 400, "PATCH");
  const p = await page();
  assert.deepEqual(p.files.filter((x: { id: string }) => x.id === d).map((x: { name: string; folderId: string }) => [x.name, x.folderId]), [["By laws.pdf", b]]);
  assert.deepEqual(p.folders.filter((x: { id: string }) => x.id === c).map((x: { name: string; parentId: string }) => [x.name, x.parentId]), [["BOARD NOTES", null]]);
  // Another property's folder is not a place to put things.
  const away = (await call(root + "/folders", "admin", { communityId: other, name: "Away" }, 201)).id;
  await call(`${root}/files/${d}`, "admin", { folderId: away }, 404, "PATCH");
  await call(`${root}/folders/${c}`, "admin", { folderId: away }, 404, "PATCH");
  await call(root + "/folders", "admin", { communityId: home, parentId: away, name: "X" }, 404);
  await call(root + "/files", "admin", { communityId: home, folderId: away, name: "X.pdf", url: put() }, 404);
  await call(root + "/folders", "admin", { communityId: randomUUID(), name: "X" }, 404);
});

it("6. A folder must be empty to delete, and a deleted file is gone from storage", async () => {
  const f = await folder("Roofing"), inner = await folder("Photos", f), url = put(), d = await file({ folderId: inner, url });
  await call(`${root}/folders/${f}`, "pm", undefined, 409, "DELETE");
  await call(`${root}/folders/${inner}`, "pm", undefined, 409, "DELETE");
  await call(`${root}/files/${d}`, "pm", undefined, 200, "DELETE");
  assert.deepEqual(deleted, ["/objects/uploads/" + url.split("/").pop()]);
  await call(`${root}/files/${d}`, "pm", undefined, 404);
  await call(`${root}/files/${d}`, "pm", undefined, 404, "DELETE");
  await call(`${root}/folders/${inner}`, "pm", undefined, 200, "DELETE");
  await call(`${root}/folders/${f}`, "pm", undefined, 200, "DELETE");
  // Older rows could share one stored file. It stays until the last one goes.
  const rows = [];
  for (const name of ["a", "b"]) rows.push((await sql("insert into drive_files(community_id,name,file_ref,uploaded_by) values($1,$2,'/objects/uploads/shared',$3) returning id", [home, name, people.pm])).rows[0].id);
  await call(`${root}/files/${rows[0]}`, "pm", undefined, 200, "DELETE");
  assert.equal(deleted.includes("/objects/uploads/shared"), false);
  await call(`${root}/files/${rows[1]}`, "pm", undefined, 200, "DELETE");
  assert.equal(deleted.includes("/objects/uploads/shared"), true);
});

it("7. All properties shows counts for their properties only", async () => {
  await sql("insert into drive_files(community_id,name,file_ref,uploaded_by) values($1,'z','/objects/uploads/z',$2)", [other, people.admin]);
  const all = (await call(root + "/counts", "admin")).counts;
  assert.equal(all[other], 1);
  for (const role of ["pm", "hoa", "board"]) assert.deepEqual((await call(root + "/counts", role)).counts, { [home]: all[home] });
  assert.deepEqual((await call(root + "/counts", "outsider")).counts, {});
  await call(root + "/counts", "am", undefined, 403);
});

it("8. The old documents API is gone", async () => {
  for (const [path, method] of [[`/api/drive?communityId=${home}`, "GET"], ["/api/drive/files", "POST"], ["/api/drive/files/x/download", "GET"]])
    assert.equal((await raw(path, "admin", method === "POST" ? {} : undefined, method)).status, 404);
});
