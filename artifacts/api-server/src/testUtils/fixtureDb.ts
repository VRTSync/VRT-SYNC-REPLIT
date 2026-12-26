import { drizzle } from "drizzle-orm/node-postgres";
import type { DrizzleConfig } from "drizzle-orm";
import type pg from "pg";

/** The fixture already issued BEGIN. An inner COMMIT must not persist test data. */
export function fixtureDb(client: pg.PoolClient, config: DrizzleConfig = {}) {
  const database = drizzle(client, config);
  let sequence = 0;
  database.transaction = async fn => {
    const point = `fixture_${++sequence}`;
    await client.query(`SAVEPOINT ${point}`);
    try {
      const result = await fn(database as unknown as Parameters<typeof fn>[0]);
      await client.query(`RELEASE SAVEPOINT ${point}`);
      return result;
    } catch (err) {
      await client.query(`ROLLBACK TO SAVEPOINT ${point}`);
      throw err;
    }
  };
  return database;
}
