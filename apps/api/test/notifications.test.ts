import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { bookAppointment, cancelAppointment } from "../src/appointments/service.js";
import { resetDemo, seedDemo } from "../src/database/seed.js";
import type { NotificationEmail } from "../src/notifications/mailer.js";
import {
  enqueueNotification,
  listFailedNotifications,
  requeueFailedNotification,
} from "../src/notifications/outbox.js";
import { processEmailBatch } from "../src/worker/email-worker.js";
import { startBookingFixture } from "./booking-fixture.js";

const studentEmail = "notification-student@orbit.test";
const startTime = "2099-03-01T13:00:00.000Z";
const endTime = "2099-03-01T14:00:00.000Z";
const topic = "Calculus";

async function fixtureFor(t: TestContext) {
  assert.ok(process.env.TEST_DATABASE_URL, "Set TEST_DATABASE_URL to a disposable PostgreSQL database.");
  const fixture = await startBookingFixture({ databaseUrl: process.env.TEST_DATABASE_URL });
  t.after(fixture.close);
  const { pool } = fixture;
  const { rows: [student] } = await pool.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, 'test-only', 'student') RETURNING id",
    [studentEmail],
  );
  const { rows: [slot] } = await pool.query<{ id: string }>(`
    WITH tutor AS (
      INSERT INTO users (email, password_hash, role) VALUES ('notification-tutor@orbit.test', 'test-only', 'tutor')
      RETURNING id
    ), profile AS (
      INSERT INTO tutor_profiles (user_id, display_name) SELECT id, 'Test Tutor' FROM tutor RETURNING id
    )
    INSERT INTO availability_slots (tutor_id, starts_at, ends_at)
    SELECT id, $1, $2 FROM profile RETURNING id
  `, [startTime, endTime]);

  function book() {
    return bookAppointment(pool, student.id, { slotId: slot.id, topic }, "notification-test");
  }

  return { ...fixture, studentId: student.id, slotId: slot.id, book };
}

test("booking replay and repeated cancellation generate one email per transition", async (t) => {
  const { pool, studentId, book } = await fixtureFor(t);
  const booking = await book();
  assert.equal(booking.status, 201);
  assert.deepEqual(await book(), booking);
  const queued = await pool.query("SELECT kind, status FROM notification_outbox");
  assert.deepEqual(queued.rows, [{ kind: "booking_confirmed", status: "pending" }]);
  const { appointmentId } = booking.body;
  await Promise.all([
    cancelAppointment(pool, studentId, appointmentId),
    cancelAppointment(pool, studentId, appointmentId),
  ]);

  const { rows } = await pool.query(
    "SELECT id, kind, recipient_email, appointment_id, payload FROM notification_outbox ORDER BY kind",
  );
  assert.deepEqual(rows.map(row => row.kind), ["booking_cancelled", "booking_confirmed"]);
  for (const row of rows) {
    assert.equal(row.recipient_email, studentEmail);
    assert.equal(row.appointment_id, appointmentId);
    assert.equal(row.payload.topic, topic);
    assert.equal(row.payload.tutorDisplayName, "Test Tutor");
    assert.equal(new Date(row.payload.startTime).toISOString(), startTime);
    assert.equal(new Date(row.payload.endTime).toISOString(), endTime);
  }

  const deliveries: NotificationEmail[] = [];
  const options = {
    mailer: { send: async (email: NotificationEmail) => { deliveries.push(email); } },
    maxAttempts: 3,
    log: () => {},
  };
  assert.equal(await processEmailBatch(pool, options), 2);
  assert.equal(await processEmailBatch(pool, options), 0);
  const cancelled = deliveries.find(email => email.messageId === `<${rows[0].id}@orbit.local>`);
  const confirmed = deliveries.find(email => email.messageId === `<${rows[1].id}@orbit.local>`);
  assert.ok(cancelled && confirmed);
  assert.equal(cancelled.subject, "Your ORBIT session was cancelled");
  assert.equal(confirmed.subject, "Your ORBIT session is booked");
  assert.equal(confirmed.to, studentEmail);
  assert.equal(confirmed.text, [
    "Tutor: Test Tutor",
    "Time (UTC): 2099-03-01T13:00:00.000Z to 2099-03-01T14:00:00.000Z",
    "Topic: Calculus",
    `Reference: ${appointmentId.slice(0, 8)}`,
  ].join("\n"));
  const sent = await pool.query("SELECT id FROM notification_outbox WHERE status = 'sent' AND sent_at IS NOT NULL");
  assert.equal(sent.rowCount, 2);
});

test("a database error after enqueue rolls back both the booking and email", async (t) => {
  const { pool, book } = await fixtureFor(t);
  await pool.query(`
    CREATE FUNCTION reject_idempotency() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'forced failure after enqueue'; END $$;
    CREATE TRIGGER reject_idempotency BEFORE INSERT ON idempotency_records
      FOR EACH ROW EXECUTE FUNCTION reject_idempotency();
  `);
  await assert.rejects(book, /forced failure after enqueue/);
  for (const table of ["appointments", "notification_outbox", "idempotency_records"]) {
    assert.equal((await pool.query(`SELECT 1 FROM ${table}`)).rowCount, 0);
  }
});

test("an enqueue error rolls back a student cancellation", async (t) => {
  const { pool, studentId, book } = await fixtureFor(t);
  const { body: { appointmentId } } = await book();
  await pool.query("ALTER TABLE notification_outbox ADD CHECK (kind <> 'booking_cancelled')");
  await assert.rejects(cancelAppointment(pool, studentId, appointmentId), { code: "23514" });
  const { rows: [appointment] } = await pool.query("SELECT status FROM appointments WHERE id = $1", [appointmentId]);
  assert.equal(appointment.status, "confirmed");
  const { rows } = await pool.query("SELECT kind FROM notification_outbox");
  assert.deepEqual(rows, [{ kind: "booking_confirmed" }]);
});

test("a cancelled future slot returns HTTP 409 and queues no email", async (t) => {
  const { pool, baseUrl, tokenFor, studentId, slotId } = await fixtureFor(t);
  await pool.query("UPDATE availability_slots SET cancelled_at = now() WHERE id = $1", [slotId]);
  const response = await fetch(baseUrl + "/appointments", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + tokenFor(studentId, "student"),
      "Content-Type": "application/json",
      "Idempotency-Key": "cancelled-slot",
    },
    body: JSON.stringify({ slotId, topic }),
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.code, "SLOT_ALREADY_BOOKED");
  assert.equal((await pool.query("SELECT 1 FROM appointments")).rowCount, 0);
  assert.equal((await pool.query("SELECT 1 FROM notification_outbox")).rowCount, 0);
});

test("a retry stays pending until due and reuses its Message-ID on recovery", async (t) => {
  const { pool, book } = await fixtureFor(t);
  await book();
  const now = new Date();
  const deliveries: NotificationEmail[] = [];
  const logs: unknown[] = [];
  const options = {
    mailer: { send: async (email: NotificationEmail) => {
      deliveries.push(email);
      if (deliveries.length === 1) throw Object.assign(new Error("private SMTP details"), { code: "ECONNECTION" });
    } },
    maxAttempts: 3,
    now: () => now,
    random: () => 0.5,
    log: (entry: unknown) => { logs.push(entry); },
  };
  assert.equal(await processEmailBatch(pool, options), 1);
  const { rows: [pending] } = await pool.query(
    "SELECT id, appointment_id, status, attempts, next_attempt_at, last_error FROM notification_outbox",
  );
  assert.equal(pending.status, "pending");
  assert.equal(pending.attempts, 1);
  assert.equal(pending.next_attempt_at.getTime(), now.getTime() + 5_500);
  assert.equal(pending.last_error, "ECONNECTION");
  assert.equal(await processEmailBatch(pool, options), 0);
  await pool.query("UPDATE notification_outbox SET next_attempt_at = now()");
  assert.equal(await processEmailBatch(pool, options), 1);
  assert.equal(await processEmailBatch(pool, options), 0);
  assert.equal(deliveries.length, 2);
  assert.deepEqual(deliveries[1], deliveries[0]);
  assert.equal(deliveries[0].messageId, `<${pending.id}@orbit.local>`);
  const logFields = { outboxId: pending.id, appointmentId: pending.appointment_id, kind: "booking_confirmed" };
  assert.deepEqual(logs, [
    { ...logFields, attempt: 1, result: "retry", delayMs: 5_500 },
    { ...logFields, attempt: 2, result: "sent" },
  ]);
  const { rows: [sent] } = await pool.query("SELECT status, sent_at FROM notification_outbox");
  assert.equal(sent.status, "sent");
  assert.ok(sent.sent_at instanceof Date);
});

test("retry delay caps at five minutes plus jitter and exhausted rows stay failed", async (t) => {
  const { pool, book } = await fixtureFor(t);
  await book();
  await pool.query("UPDATE notification_outbox SET attempts = 6");
  const now = new Date();
  const options = {
    mailer: { send: async () => { throw new Error(studentEmail); } },
    maxAttempts: 8,
    now: () => now,
    random: () => 0.9999,
    log: () => {},
  };
  assert.equal(await processEmailBatch(pool, options), 1);
  const { rows: [pending] } = await pool.query("SELECT status, attempts, next_attempt_at FROM notification_outbox");
  assert.equal(pending.status, "pending");
  assert.equal(pending.attempts, 7);
  assert.equal(pending.next_attempt_at.getTime(), now.getTime() + 301_000);
  await pool.query("UPDATE notification_outbox SET next_attempt_at = now()");
  assert.equal(await processEmailBatch(pool, options), 1);
  const { rows: [failed] } = await pool.query("SELECT status, attempts, sent_at, last_error FROM notification_outbox");
  assert.deepEqual(failed, { status: "failed", attempts: 8, sent_at: null, last_error: "Email delivery failed" });
  assert.equal(await processEmailBatch(pool, options), 0);
});

test("a second worker skips a row while the first worker holds its lock", { timeout: 15_000 }, async (t) => {
  const { pool, book } = await fixtureFor(t);
  await book();
  let signalClaimed!: () => void;
  let release!: () => void;
  const claimed = new Promise<void>(resolve => { signalClaimed = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  const first = processEmailBatch(pool, {
    mailer: { send: async () => {
      signalClaimed();
      await released;
    } },
    maxAttempts: 3,
    log: () => {},
  });
  try {
    await Promise.race([claimed, first.then(() => { throw new Error("First worker did not hold a claim."); })]);
    const second = processEmailBatch(pool, {
      mailer: { send: async () => { assert.fail("A second worker delivered the locked email."); } },
      maxAttempts: 3,
      log: () => {},
    });
    const timeout = sleep(3_000, undefined, { ref: false }).then(() => {
      throw new Error("Second worker blocked on the lock.");
    });
    assert.equal(await Promise.race([second, timeout]), 0);
  } finally {
    release();
    assert.equal(await first, 1);
  }
});

test("tutor cancellation uses the shared outbox and demo reset clears only its own mail", async (t) => {
  const { pool, book } = await fixtureFor(t);
  const { body: { appointmentId } } = await book();
  const client = await pool.connect();
  try {
    await enqueueNotification(client, { kind: "slot_cancelled", appointmentId });
  } finally {
    client.release();
  }
  const password = "fixture-password-only";
  const demo = await seedDemo(pool, { password });
  await bookAppointment(pool, demo.studentA.id, { slotId: demo.slotIds[0], topic }, "demo-reset-notification");
  await resetDemo(pool, { password });

  const { rows } = await pool.query("SELECT kind, appointment_id FROM notification_outbox ORDER BY kind");
  assert.deepEqual(rows, [
    { kind: "booking_confirmed", appointment_id: appointmentId },
    { kind: "slot_cancelled", appointment_id: appointmentId },
  ]);
  const deliveries: NotificationEmail[] = [];
  assert.equal(await processEmailBatch(pool, {
    mailer: { send: async (email) => { deliveries.push(email); } },
    maxAttempts: 3,
    log: () => {},
  }), 2);
  assert.ok(deliveries.some(email => email.subject === "Your tutor cancelled your ORBIT session"));
});

test("operator recovery lists and requeues permanently failed emails while preserving Message-ID", async (t) => {
  const { pool, book } = await fixtureFor(t);
  await book();
  await pool.query("UPDATE notification_outbox SET attempts = 5");

  let failSend = true;
  const deliveries: NotificationEmail[] = [];
  const options = {
    mailer: {
      send: async (email: NotificationEmail) => {
        deliveries.push(email);
        if (failSend) throw Object.assign(new Error("SMTP down"), { code: "ETIMEDOUT" });
      },
    },
    maxAttempts: 6,
    log: () => {},
  };

  assert.equal(await processEmailBatch(pool, options), 1);
  const failed = await listFailedNotifications(pool);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].attempts, 6);
  assert.equal(failed[0].last_error, "ETIMEDOUT");

  const requeued = await requeueFailedNotification(pool, failed[0].id);
  assert.ok(requeued);
  assert.equal(requeued.id, failed[0].id);
  assert.equal(await listFailedNotifications(pool).then(rows => rows.length), 0);
  assert.equal(await requeueFailedNotification(pool, failed[0].id), undefined, "only failed rows can be requeued");

  failSend = false;
  assert.equal(await processEmailBatch(pool, options), 1);
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[1].messageId, deliveries[0].messageId, "requeued email must keep its original Message-ID");
  assert.equal(deliveries[1].messageId, `<${failed[0].id}@orbit.local>`);

  const { rows: [sent] } = await pool.query("SELECT status, attempts, sent_at FROM notification_outbox WHERE id = $1", [failed[0].id]);
  assert.equal(sent.status, "sent");
  assert.equal(sent.attempts, 0);
  assert.ok(sent.sent_at instanceof Date);
});
