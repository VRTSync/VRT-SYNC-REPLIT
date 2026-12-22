import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import pg from "pg";

const migration = readFileSync(new URL("../../../lib/db/migrations/0031_synchub.sql", import.meta.url), "utf8");

describe("SyncHub migration 0031", () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  let client: pg.PoolClient;
  const query = (sql: string, params?: string[]) => client.query(sql, params);
  before(async () => {
    client = await pool.connect();
    // DDL and fixtures roll back together. Never advance the application's sequence.
    const schema = `hub_test_${randomUUID().replaceAll("-", "")}`;
    await query(`BEGIN; CREATE SCHEMA ${schema}; SET LOCAL search_path TO ${schema};
      CREATE TABLE communities (id varchar PRIMARY KEY);
      CREATE TABLE companies (id varchar PRIMARY KEY);
      CREATE TABLE contracts (id varchar PRIMARY KEY);
      CREATE TABLE users (id varchar PRIMARY KEY);
      CREATE TABLE notifications (id varchar PRIMARY KEY);
      CREATE TYPE service_category AS ENUM ('landscape','irrigation','tree','snow');
      INSERT INTO communities VALUES ('property'); INSERT INTO users VALUES ('author');
      INSERT INTO companies VALUES ('company');`);
    await query(migration);
    await query(migration);
  });
  after(async () => {
    if (client) {
      await query("ROLLBACK");
      client.release();
    }
    await pool.end();
  });
  async function refused(sql: string, code: string, params?: string[]) {
    await query("SAVEPOINT invalid");
    try {
      await assert.rejects(query(sql, params), { code });
    } finally {
      await query("ROLLBACK TO invalid; RELEASE invalid");
    }
  }
  const insert = `INSERT INTO hub_items (community_id, type, category, title, created_side, created_by, status)
    VALUES ('property', $1, 'tree', 'Prune', 'hoa', 'author', $2) RETURNING *`;
  const newItem = async () => (await query(insert, ["service_request", "needs_routing"])).rows[0];
  it("runs twice and installs nine tables and seven new enums", async () => {
    assert.equal(
      (await query(`SELECT * FROM pg_tables WHERE schemaname=current_schema() AND tablename LIKE 'hub_%'`))
        .rowCount,
      9,
    );
    assert.equal(
      (
        await query(
          `SELECT * FROM pg_type WHERE typnamespace=current_schema()::regnamespace AND typtype='e' AND typname LIKE 'hub_%'`,
        )
      ).rowCount,
      7,
    );
  });
  it("defaults existing rows and prevents a negative approval limit", async () => {
    assert.deepEqual(
      (await query("SELECT approval_limit_cents, crew_features FROM communities CROSS JOIN companies")).rows,
      [{ approval_limit_cents: 50000, crew_features: false }],
    );
    await refused("UPDATE communities SET approval_limit_cents=-1", "23514");
  });
  it("numbers unrouted items from 1001 and keeps numbering on replay", async () => {
    const first = await newItem();
    assert.equal(first.number, 1001);
    assert.equal(first.require_completion_photo, true);
    await query(migration);
    assert.equal((await newItem()).number, 1002);
  });
  it("requires a routed contractor, rejects projects and negative prices", async () => {
    await refused(insert, "23514", ["service_request", "submitted"]);
    await refused(insert, "23514", ["project", "needs_routing"]);
    const { id } = await newItem();
    await refused("UPDATE hub_items SET price_cents=-1 WHERE id=$1", "23514", [id]);
    await query("UPDATE hub_items SET contractor_company_id='company',status='submitted' WHERE id=$1", [id]);
  });
  const message = `INSERT INTO hub_messages (item_id,author_user_id,body,lane,lane_company_id,client_key)
    VALUES ($1,'author','hello',$2,NULLIF($3,''),'retry') RETURNING id`;
  it("enforces lane scope and message retry uniqueness", async () => {
    const { id } = await newItem();
    await refused(message, "23514", [id, "company", ""]);
    await refused(message, "23514", [id, "everyone", "company"]);
    await query(message, [id, "company", "company"]);
    await refused(message, "23505", [id, "company", "company"]);
  });
  it("refuses direct edits and deletes of history", async () => {
    const { id } = await newItem();
    await query("INSERT INTO hub_events (item_id,kind) VALUES ($1,'sent')", [id]);
    await refused("UPDATE hub_events SET kind='other' WHERE item_id=$1", "P0001", [id]);
    await refused("DELETE FROM hub_events WHERE item_id=$1", "P0001", [id]);
    assert.deepEqual((await query("SELECT kind FROM hub_events WHERE item_id=$1", [id])).rows, [{ kind: "sent" }]);
  });
  it("cascades item deletion to history, files, messages and reads", async () => {
    const { id } = await newItem();
    await query("INSERT INTO hub_events (item_id,kind) VALUES ($1,'sent')", [id]);
    const msg = (await query(message, [id, "everyone", ""])).rows[0];
    const file = `INSERT INTO hub_files (item_id,message_id,kind,object_path,content_type,uploaded_by,idempotency_key)
      VALUES ($1,$2,'message_photo','photo','image/jpeg','author','retry')`;
    await query(file, [id, msg.id]);
    await refused(file, "23505", [id, msg.id]);
    await query("INSERT INTO hub_reads VALUES ('author',$1,'everyone',now())", [id]);
    await query("DELETE FROM hub_items WHERE id=$1", [id]);
    for (const table of ["hub_events", "hub_messages", "hub_files", "hub_reads"]) {
      assert.equal((await query(`SELECT 1 FROM ${table} WHERE item_id=$1`, [id])).rowCount, 0, table);
    }
  });
});
