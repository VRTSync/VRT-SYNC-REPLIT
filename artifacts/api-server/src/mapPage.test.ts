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
import { registerRoutes } from "./routes/routes";
import { todayInDenver } from "./scheduleDates";
import { mapItems } from "./mapItems";
import { actorFromUser } from "./policy";
import { getUserById } from "./storage";

let client: pg.PoolClient, server: Server, base: string;
const home = randomUUID(),
  other = randomUUID(),
  company = randomUUID(),
  layer = randomUUID();
const root = `/api/communities/${home}`,
  map = root + "/map-items",
  suggest = root + "/map-suggestions",
  hub = `/api/synchub/communities/${home}`;
const people: Record<string, string> = {};
const year = Number(todayInDenver().slice(0, 4));
const sql = (text: string, values: unknown[] = []) => client.query(text, values);
async function call(path: string, role = "admin", body?: object, status = 200, method = body ? "POST" : "GET") {
  const r = await fetch(base + path, {
    method,
    headers: { "x-user": people[role] ?? "", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const raw = await r.text();
  assert.equal(r.status, status, `${path} ${role} ${raw.slice(0, 160)}`);
  return JSON.parse(raw);
}
const ring = (width: number, offset = 0) => [
  [offset, offset],
  [offset + width, offset],
  [offset + width, offset + width],
  [offset, offset + width],
  [offset, offset],
];
const polygon = { type: "Polygon", coordinates: [ring(0.001)] };
const geo = JSON.stringify({
  type: "FeatureCollection",
  features: [
    { id: "a", geometry: polygon },
    {
      properties: { featureId: "b" },
      geometry: { type: "Polygon", coordinates: [ring(0.001), ring(0.0005, 0.0002)] },
    },
    { geometry: { type: "MultiPolygon", coordinates: [[ring(0.001)], [ring(0.001, 0.002)]] } },
    { id: "a", geometry: null },
  ].map((x) => ({ type: "Feature", properties: {}, ...x })),
});
const ids = Array.from({ length: 8 }, () => randomUUID());
const [first, lawn, multi, orphan, plow, shovel, foreign, tree] = ids;
before(async () => {
  assert.notEqual(process.env.NODE_ENV, "production");
  client = await pool.connect();
  await sql("begin");
  await sql(`create temp table notifications(like public.notifications including defaults);
 create temp table push_tokens(like public.push_tokens including defaults);
 create temp sequence hub_item_number_seq start 90000000;`);
  for (const table of ["hub_items", "hub_events", "hub_item_companies", "hub_alert_bundles"]) {
    await sql(`create temp table ${table}(like public.${table} including all)`);
  }
  await sql(`alter table hub_items alter column number set default nextval('hub_item_number_seq')`);
  mock.method(db, "transaction", fixtureDb(client).transaction);
  mock.method(pool, "query", client.query.bind(client));
  await sql(`insert into communities(id,name) values($1,'Home'),($2,'Other')`, [home, other]);
  await sql(
    `insert into companies(id,name,normalized_name,kind,crew_features) values($1::varchar,'Crew',$1::varchar,'contractor',true)`,
    [company],
  );
  for (const role of [
    "admin",
    "property_manager",
    "hoa_admin",
    "hoa_member",
    "contractor",
    "contractor_manager",
    "map_creator",
    "outsider",
    "client_admin",
    "commercial_viewer",
  ]) {
    const uid = (people[role] = randomUUID());
    await sql(
      `insert into users(id,username,password,display_name,role,hoa_community_id,company_id) values($1::varchar,$1::varchar,'test','Tester',$2,$3,$4)`,
      [
        uid,
        role === "outsider" ? "property_manager" : role,
        role.startsWith("hoa") ? home : null,
        role.startsWith("contractor") ? company : null,
      ],
    );
    if (role !== "outsider")
      await sql("insert into community_members(user_id,community_id) values($1,$2)", [uid, home]);
  }
  await sql(
    `insert into map_layers(id,community_id,layer_key,sub_layer_key,display_name,geojson_data) values($1,$2,'community','bluegrass_area','Lawns',$3)`,
    [layer, home, geo],
  );
  for (const [i, id] of ids.entries())
    await sql(
      `insert into assets(id,community_id,asset_type,label,map_layer_id,feature_ref,latitude,longitude,created_at) values($1,$2,$3,$4,$5,$6,40,-105,now()+$7::int*interval '1 second')`,
      [
        id,
        i === 6 ? other : home,
        [
          "bluegrass_area",
          "bluegrass_area",
          "bluegrass_area",
          "landscape_bed",
          "plow",
          "hand_shovel",
          "tree",
          "tree",
        ][i],
        ["Untitled polygon", "  unTITLED lawn", "", "", "Plow", "Walk", "Other", "Oak"][i],
        i < 4 ? layer : null,
        ["a", "b", "auto_2", "gone"][i] ?? null,
        i,
      ],
    );
  await sql(`insert into asset_properties(asset_id,key,value) values($1,'sqFt','123')`, [orphan]);
  const org = randomUUID();
  await sql(`insert into organizations(id,name) values($1,'Example')`, [org]);
  await sql("update communities set organization_id=$1 where id=$2", [org, home]);
  await sql("update users set organization_id=$1 where id in ($2,$3)", [
    org,
    people.client_admin,
    people.commercial_viewer,
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = { userId: req.header("x-user") } as typeof req.session;
    next();
  });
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

it("1. Signed out, own property, other property and conditional reads", async () => {
  await call(map, "", undefined, 401);
  for (const role of Object.keys(people).filter((x) => x !== "outsider")) {
    await call(map, role);
    await call(map.replace(home, other), role, undefined, role === "admin" ? 200 : 403);
  }
  const headers = { "x-user": people.admin };
  const r = await fetch(base + map, { headers });
  await r.text();
  assert.equal(r.headers.get("cache-control"), "private, no-cache");
  const tag = r.headers.get("etag");
  assert.ok(tag);
  const cached = await fetch(base + map, { headers: { ...headers, "if-none-match": tag }, cache: "force-cache" });
  assert.equal(cached.status, 304);
});
it("2. Map capabilities by role", async () => {
  for (const role of Object.keys(people).filter((x) => x !== "outsider")) {
    const body = await call(map, role);
    const staff = role === "admin";
    assert.deepEqual(
      body.can,
      {
        createWork: ["admin", "hoa_admin", "contractor_manager", "property_manager"].includes(role),
        seeSchedule: [
          "admin",
          "hoa_member",
          "hoa_admin",
          "property_manager",
          "contractor_manager",
          "commercial_viewer",
          "client_admin",
        ].includes(role),
        suggest: !["client_admin", "commercial_viewer"].includes(role),
        edit: staff,
        review: staff,
        present: role !== "contractor",
      },
      role,
    );
    assert.equal(body.openSuggestions, staff ? 0 : null);
    const oak = body.items.find((r: { id: string }) => r.id === tree);
    assert.deepEqual(oak.missing, staff || role === "contractor_manager" ? ["species"] : []);
  }
});
const inventory = async () => (await call(map)).items;
it("3. Archived numbers stay reserved and labels stay untouched", async () => {
  assert.deepEqual(
    (await inventory()).slice(0, 4).map((x: any) => [x.name, x.named]),
    [
      ["Lawn 1", false],
      ["Lawn 2", false],
      ["Lawn 3", false],
      ["Landscape bed 1", false],
    ],
  );
  await sql("update assets set is_archived=true where id=$1", [first]);
  const rows = await inventory();
  assert.equal(rows[0].name, "Lawn 2");
  assert.equal(rows[0].id, lawn);
  await sql("update assets set is_archived=false where id=$1", [first]);
});
it("4. First duplicate wins, featureId, auto index and missing geometry", async () => {
  const rows = await inventory();
  assert.deepEqual(
    rows.slice(0, 4).map((r: any) => r.feature),
    [...[0, 1, 2].map((index) => ({ layerId: layer, index })), null],
  );
  assert.equal(rows[3].sqFt, 123);
  assert.equal(rows[3].lat, 40);
  await sql(`update map_layers set version=version+1,geojson_data=null where id=$1`, [layer]);
  assert.equal((await inventory())[0].feature, null);
  await sql("update map_layers set version=version+1,geojson_data=$2 where id=$1", [layer, geo]);
});
it("5. Polygon area, hole and multipolygon in square feet", async () => {
  const [a, b, c] = await inventory();
  assert.ok(Math.abs(a.sqFt - 133088) < 20);
  assert.ok(Math.abs(b.sqFt - a.sqFt * 0.75) < 1);
  assert.ok(Math.abs(c.sqFt - 2 * a.sqFt) <= 1);
});
it("6. Equal query counts for 10 and 400 items", async () => {
  const actor = actorFromUser((await getUserById(people.admin))!);
  const q = mock.method(client, "query");
  async function measure(add: number, n: number) {
    await sql(
      `insert into assets(community_id,asset_type,label) select $1,'tree','Elm' from generate_series(1,$2)`,
      [home, add],
    );
    const before = q.mock.callCount();
    assert.equal((await mapItems(actor, home))!.items.length, n);
    return q.mock.callCount() - before;
  }
  try {
    const ten = await measure(3, 10),
      many = await measure(390, 400);
    assert.ok(ten > 2);
    assert.equal(ten, many);
    console.log("Map statements including savepoint:", ten, many);
  } finally {
    q.mock.restore();
  }
});
it("7. Crew scope, prices, Denver year edges, former contractors and no spot", async () => {
  const path = hub + "/map";
  for (const [i, status] of [
    "submitted",
    "completed",
    "handled_outside",
    "cancelled",
    "declined",
    "submitted",
  ].entries()) {
    const row = await sql(
      `insert into hub_items(number,community_id,type,category,title,created_side,created_by,status,contractor_company_id,crew_user_id,price_cents,asset_id,completed_at,outside_at) values(nextval('hub_item_number_seq'),$1,'extra_work','tree',$2,'hoa',$3,$4,$5,$6,123456,$7,$8,$9) returning id`,
      [
        home,
        i === 5 ? "Hidden" : "Cut $150",
        people.hoa_admin,
        status,
        company,
        i === 5 ? null : people.contractor,
        i === 0 ? null : tree,
        `${year}-01-01 06:59`,
        `${year}-01-01 07:00`,
      ],
    );
    await sql(`insert into hub_item_companies(item_id,company_id,removed_at) values($1,$2,now())`, [
      row.rows[0].id,
      company,
    ]);
  }
  const now = await call(path, "contractor");
  assert.equal(now.open.length, 1);
  assert.equal(now.noSpot, 1);
  assert.equal(now.done.length, 1);
  assert.equal(now.done[0].lat, 40);
  assert.equal(now.done[0].finishedOn, year + "-01-01");
  assert.doesNotMatch(JSON.stringify(now), /Hidden|:123456\b|\$150|priceCents/i);
  assert.equal((await call(path + "?year=" + (year - 1), "contractor")).done[0].finishedOn, `${year - 1}-12-31`);
  await sql(`update hub_items set completed_on=$1 where status='completed'`, [`${year}-02-03`]);
  await sql(`update hub_items set outside_done_on=$1 where status='handled_outside'`, [`${year-1}-11-15`]);
  assert.deepEqual((await call(path, "contractor")).done.map((r: any) => r.finishedOn), [`${year}-02-03`]);
  assert.deepEqual((await call(`/api/assets/${tree}/work`, "contractor_manager")).items, []);
  assert.deepEqual((await call(path, "contractor_manager")).open, []);
  await call(path + "?year=" + (year - 3), "admin", undefined, 400);
  await call(path, "outsider", undefined, 403);
  await sql(`update companies set crew_features=false where id=$1`, [company]);
  assert.deepEqual(await call(path, "contractor"), { crewFeaturesOff: true, open: [], done: [], noSpot: 0 });
  await sql(`update companies set crew_features=true where id=$1`, [company]);
});
it("8. Asset-only work, detail and history, invalid links and legacy input", async () => {
  const create = (fields: object, status = 201) =>
    call(
      hub + "/items",
      "hoa_admin",
      {
        type: "service_request",
        title: "Check",
        category: "tree",
        clientKey: randomUUID(),
        routeTo: "hold",
        ...fields,
      },
      status,
    );
  const row = await create({ assetId: lawn });
  assert.deepEqual(row.asset, { id: lawn, name: "Lawn 2" });
  assert.equal(row.location.lat, 40);
  assert.equal(row.location.text, "Lawn 2");
  assert.equal((await call(`/api/synchub/items/${row.id}`)).asset.id, lawn);
  assert.equal((await call(`/api/assets/${lawn}/work`)).items[0].id, row.id);
  await create({ assetId: foreign }, 400);
  await sql("update assets set is_archived=true where id=$1", [first]);
  await create({ assetId: first }, 400);
  await create({}, 400);
  assert.equal((await create({ locationText: "By the gate" })).asset, null);
  await sql(`insert into hub_items(community_id,type,category,title,created_side,created_by,status,asset_id,created_at)
    select $1,'service_request','tree','Order '||n,'hoa',$2,'needs_routing',$3,now()+n*interval '1 second'
    from generate_series(1,51) n`, [home,people.hoa_admin,lawn]);
  const history = (await call(`/api/assets/${lawn}/work`)).items;
  assert.equal(history.length, 50);
  assert.equal(history[0].title, "Order 51");
  assert.equal(history[49].title, "Order 2");
});
it("9. Service coverage survives legacy saves and refuses unknown types", async () => {
  const contract = (
    await sql(
      `insert into contracts(community_id,contract_type,start_date,end_date) values($1,'Test','2026-01-01','2026-12-31') returning id`,
      [home],
    )
  ).rows[0].id;
  const save = (fields: object, status = 200) =>
    call(
      `/api/contracts/${contract}/schedule`,
      "admin",
      {
        services: [{ name: "Trim", kind: "on_request", category: "tree", sortOrder: 0, windows: [], ...fields }],
        rates: [],
      },
      status,
      "PUT",
    );
  const s = (await save({ covers: ["tree"] })).contracts[0].services[0];
  assert.deepEqual(s.covers, ["tree"]);
  assert.deepEqual((await save({ id: s.id })).contracts[0].services[0].covers, ["tree"]);
  await save({ id: s.id, covers: ["unknown_key"] }, 400);
});
it("10. Staff replaces snow steps atomically", async () => {
  const save = (steps: string[], status = 200, role = "admin") =>
    call(
      root + "/snow-order",
      role,
      { steps: steps.map((assetId) => ({ assetId, when: "Morning" })) },
      status,
      "PUT",
    );
  await save([plow, shovel]);
  const props = async (id: string) => (await inventory()).find((r: any) => r.id === id).props;
  assert.deepEqual(await props(shovel), { clearOrder: "2", clearWhen: "Morning" });
  await save([tree], 400);
  await save([plow, plow], 400);
  await save([], 403, "property_manager");
  assert.equal((await props(plow)).clearOrder, "1");
  await save([shovel]);
  assert.deepEqual(await props(plow), {});
  assert.equal((await props(shovel)).clearOrder, "1");
});
it("Printed words are shared by the property, and only those who run it can change them", async () => {
  const print = root + "/map-print",
    words = { callout: "Ramps first", notes: "Clear the shaded areas.\nCall first." };
  assert.deepEqual(await call(print, "hoa_member"), { canSave: false, maps: {} });
  for (const role of ["admin", "property_manager", "contractor_manager"])
    assert.equal((await call(print, role)).canSave, true, role);
  assert.deepEqual(await call(print + "/snow", "property_manager", words, 200, "PUT"), words);
  await call(print + "/snow", "contractor_manager", { ...words, callout: "  Stairs first " }, 200, "PUT");
  await call(print + "/water", "admin", { callout: "", notes: "" }, 200, "PUT");
  assert.deepEqual((await call(print, "hoa_member")).maps, {
    snow: { ...words, callout: "Stairs first" },
    water: { callout: "", notes: "" },
  });
  for (const role of ["hoa_admin", "hoa_member", "contractor", "outsider"])
    await call(print + "/snow", role, words, 403, "PUT");
  await call(print, "outsider", undefined, 403);
  await call(print + "/roads", "admin", words, 400, "PUT");
  await call(print + "/snow", "admin", { ...words, notes: "x".repeat(601) }, 400, "PUT");
  await call(print + "/snow", "admin", { ...words, callout: "x".repeat(121) }, 400, "PUT");
});
it("11. Photos are read only for members", async () => {
  const path = `/api/assets/${tree}/attachments`;
  await sql(
    `insert into asset_attachments(asset_id,community_id,file_ref,url,uploaded_by,idempotency_key) values($1,$2,'photo','photo',$3,'one')`,
    [tree, home, people.admin],
  );
  const [photo] = await call(path, "hoa_member");
  assert.equal(photo.url, "photo");
  await call(path, "outsider", undefined, 403);
  await call(path, "hoa_member", {}, 403);
  await call(path + "/" + photo.id, "hoa_member", undefined, 403, "DELETE");
});
it("12. Suggestions, quota, retries, sender scope, decisions and transactional bell alerts", async () => {
  const send = (kind: string, key: string, status = 201) =>
    call(
      suggest,
      "hoa_member",
      {
        kind,
        clientKey: key,
        ...(kind === "missing" ? { assetType: "other" } : { assetId: tree }),
        latitude: 40,
        longitude: -105,
      },
      status,
    );
  await call(
    suggest,
    "hoa_member",
    {
      kind: "missing",
      assetType: "tree",
      latitude: 40,
      longitude: -105,
      clientKey: "bad",
      uploadURL: "https://example.org/not-an-upload",
    },
    400,
  );
  await call(suggest, "client_admin", { kind: "gone", assetId: tree, clientKey: "commercial" }, 403);
  await call(suggest, "hoa_member", { kind: "moved", assetId: tree, clientKey: "no-spot" }, 400);
  const missing = await send("missing", "one");
  assert.equal((await send("missing", "one", 200)).id, missing.id);
  const moved = await send("moved", "two");
  assert.equal(moved.itemName, "Oak");
  await send("gone", "three");
  await send("details", "four");
  await call(suggest, "contractor", undefined, 403);
  await call(suggest, "hoa_member", { kind: "gone", assetId: foreign, clientKey: "foreign" }, 400);
  assert.equal((await call(suggest + "?status=open"))[0].sender.role, "hoa_member");
  assert.deepEqual(await call(suggest + "/mine", "hoa_admin"), []);
  for (let i = 4; i < 20; i++) await send("gone", String(i));
  await send("gone", "over", 429);
  await send("missing", "one", 200);
  assert.equal((await call(map)).openSuggestions, 20);
  const decide = (id: string, body: object, status = 200) =>
    call(`/api/map-suggestions/${id}/decide`, "admin", body, status);
  await call(`/api/map-suggestions/${missing.id}/decide`, "hoa_admin", { status: "fixed" }, 403);
  // Force notification failure inside the savepoint. Neither write may survive it.
  await sql(`alter table notifications add constraint no_decisions check (type <> 'map.suggestion_fixed')`);
  await decide(missing.id, { status: "fixed" }, 500);
  await sql(`alter table notifications drop constraint no_decisions`);
  assert.equal((await call(map)).openSuggestions, 20);
  await decide(missing.id, { status: "declined" }, 400);
  await decide(missing.id, { status: "declined", reason: "Not here" });
  await decide(missing.id, { status: "fixed" }, 409);
  await decide(moved.id, { status: "fixed" });
  assert.equal(
    (await call(suggest + "/mine", "hoa_member")).find((r: any) => r.id === missing.id).reason,
    "Not here",
  );
  const alerts = async (role: string) =>
    (
      await sql(
        `select type,body from notifications where recipient_user_id=$1 and type like 'map.%' order by type`,
        [people[role]],
      )
    ).rows;
  assert.equal((await alerts("admin")).length, 20);
  assert.deepEqual(
    (await alerts("hoa_member")).map((r) => r.type),
    ["map.suggestion_declined", "map.suggestion_fixed"],
  );
  assert.equal((await alerts("hoa_member"))[0].body, "Not here");
});
it("13. Run migration twice on existing rows with foreign key deletion", async () => {
  const migration = readFileSync(new URL("../../../lib/db/migrations/0036_map.sql", import.meta.url), "utf8");
  const schema = "mp_" + randomUUID().replaceAll("-", "");
  await sql(
    `savepoint migration;create schema ${schema};set local search_path to ${schema},pg_temp;create table communities(id varchar primary key);create table assets(id varchar primary key);create table users(id varchar primary key);create table hub_items(id varchar);create table contract_services(id varchar);insert into contract_services values ('old');insert into hub_items values ('old')`,
  );
  try {
    await sql(migration);
    await sql(migration);
    assert.deepEqual((await sql("select covers,asset_id from contract_services cross join hub_items")).rows, [
      { covers: [], asset_id: null },
    ]);
    await sql(`insert into assets values ('linked');update hub_items set asset_id='linked';delete from assets`);
    assert.equal((await sql("select asset_id from hub_items")).rows[0].asset_id, null);
  } finally {
    await sql("rollback to migration");
  }
});
