import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { Pool } from "pg";
import { createOrbitApp } from "../src/app.js";
import { startDatabaseFixture } from "./database-fixture.js";

const secret = "only-for-orbit-readiness-test-not-for-deployment";

test("liveness and database readiness are different, and readiness fails closed", async () => {
  let state: "ready" | "missing_migrations" | "disconnected" = "ready";
  const pool = {
    async query(sql: string) {
      assert.match(sql, /schema_migrations/);
      if (state === "disconnected") throw new Error("database connection terminated");
      return { rows: [{ ready: state === "ready" }] };
    },
  } as unknown as Pool;
  const server = createOrbitApp(pool, secret).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const good = await fetch(`${base}/ready`);
    assert.equal(good.status, 200);
    assert.deepEqual(await good.json(), { status: "ready" });

    state = "missing_migrations";
    const missing = await fetch(`${base}/ready`);
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), { status: "not_ready" });

    state = "disconnected";
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const down = await fetch(`${base}/ready`);
    assert.equal(down.status, 503);
    assert.deepEqual(await down.json(), { status: "not_ready" });
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

// The mock above checks HTTP behavior; this test also executes the real SQL.
// Its schema is isolated, so changing it cannot alter another team's database.
test("readiness requires migration 003 and the notification schema", {
  skip: !process.env.TEST_DATABASE_URL,
  timeout: 30000,
}, async () => {
  const fixture = await startDatabaseFixture(process.env.TEST_DATABASE_URL!);
  // Exclude public so a renamed fixture table cannot fall back to a real table.
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.searchParams.set("options", `-c search_path=${fixture.schema} -c statement_timeout=8000`);
  const readinessPool = new Pool({ connectionString: url.href, max: 1, connectionTimeoutMillis: 5000 });
  const server = createOrbitApp(readinessPool, secret).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function expectReady(ready: boolean) {
    const response = await fetch(`${base}/ready`);
    assert.equal(response.status, ready ? 200 : 503);
    assert.deepEqual(await response.json(), { status: ready ? "ready" : "not_ready" });
  }

  try {
    await expectReady(true);
    await fixture.pool.query("UPDATE schema_migrations SET name = 'missing_003.sql' WHERE version = 3");
    await expectReady(false);
    await fixture.pool.query("UPDATE schema_migrations SET name = '003_phase3_notifications.sql' WHERE version = 3");
    await expectReady(true);

    await fixture.pool.query("ALTER TABLE notification_outbox RENAME TO temporarily_unavailable_outbox");
    await expectReady(false);
    await fixture.pool.query("ALTER TABLE temporarily_unavailable_outbox RENAME TO notification_outbox");
    await expectReady(true);

    await fixture.pool.query("ALTER TABLE availability_slots RENAME COLUMN cancelled_at TO temporarily_unavailable_cancelled_at");
    await expectReady(false);
    assert.equal((await fetch(`${base}/health`)).status, 200);
    await fixture.pool.query("ALTER TABLE availability_slots RENAME COLUMN temporarily_unavailable_cancelled_at TO cancelled_at");
    await expectReady(true);

    await fixture.pool.query("ALTER TABLE appointments RENAME COLUMN booked_starts_at TO temporarily_unavailable_booked_starts_at");
    await expectReady(false);
    await fixture.pool.query("ALTER TABLE appointments RENAME COLUMN temporarily_unavailable_booked_starts_at TO booked_starts_at");
    await expectReady(true);
  } finally {
    try {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    } finally {
      try {
        await readinessPool.end();
      } finally {
        await fixture.close();
      }
    }
  }
});
