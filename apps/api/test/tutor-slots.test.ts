/**
 * Tutor slot cancel and edit, end to end over HTTP against real PostgreSQL.
 * Includes a race between a student booking a slot and its tutor cancelling it.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { createOrbitApp } from "../src/app.js";
import { rescheduleTutorSlot } from "../src/tutors/service.js";
import { startDatabaseFixture } from "./database-fixture.js";

const secret = "tutor-slot-test-secret-with-more-than-32-bytes";
const password = "Orbit-slot-tests-2026!";

test("tutors cancel and edit their own slots safely", { timeout: 180_000 }, async (t) => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a disposable PostgreSQL database.");
  const fixture = await startDatabaseFixture(databaseUrl);
  const server: Server = createOrbitApp(fixture.pool, secret).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await fixture.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const pool = fixture.pool;

  let n = 0;
  async function call(method: string, path: string, token?: string, body?: unknown, key?: string) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : undefined };
  }
  async function register(role: "student" | "tutor") {
    const result = await call("POST", "/auth/register", undefined, {
      email: `slot-${role}-${++n}-${Date.now()}@orbit.test`, password, role,
      ...(role === "tutor" ? { displayName: `Tutor ${n}` } : {}),
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return result.body as { token: string; user: { id: string; email: string; tutorProfileId?: string } };
  }
  let hour = 24;
  function times(offsetHours = ++hour) {
    const start = new Date(Date.now() + offsetHours * 3_600_000);
    return { startTime: start.toISOString(), endTime: new Date(start.getTime() + 3_600_000).toISOString() };
  }
  async function publish(tutor: { token: string; user: { tutorProfileId?: string } }, body = times()) {
    const result = await call("POST", `/tutors/${tutor.user.tutorProfileId}/slots`, tutor.token, body);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return result.body as { id: string; startTime: string; endTime: string };
  }
  async function outboxFor(appointmentId: string) {
    const { rows } = await pool.query<{ kind: string; recipient_email: string }>(
      "SELECT kind, recipient_email FROM notification_outbox WHERE appointment_id = $1 ORDER BY created_at", [appointmentId]);
    return rows;
  }

  const tutor = await register("tutor");
  const otherTutor = await register("tutor");
  const student = await register("student");
  const tutorId = tutor.user.tutorProfileId!;
  assert.ok(tutorId);

  await t.test("cancelling a booked slot cancels the booking and queues one email to the student", async () => {
    const slot = await publish(tutor);
    const booked = await call("POST", "/appointments", student.token, { slotId: slot.id, topic: "Limits" }, `k-${slot.id}`);
    assert.equal(booked.status, 201);
    const path = `/tutors/${tutorId}/slots/${slot.id}`;

    assert.equal((await call("DELETE", path, otherTutor.token)).status, 403);
    assert.equal((await call("DELETE", path, student.token)).status, 403);
    assert.equal((await call("DELETE", path)).status, 401);

    assert.equal((await call("DELETE", path, tutor.token)).status, 204);
    assert.equal((await call("DELETE", path, tutor.token)).status, 204, "repeating the cancel is safe");

    const mine = await call("GET", "/appointments", student.token);
    assert.equal(mine.body.find((a: { appointmentId: string }) => a.appointmentId === booked.body.appointmentId).status, "cancelled");
    const emails = (await outboxFor(booked.body.appointmentId)).filter(row => row.kind === "slot_cancelled");
    assert.deepEqual(emails, [{ kind: "slot_cancelled", recipient_email: student.user.email }], "exactly one email, to the student");

    const open = await call("GET", `/tutors/${tutorId}/slots`);
    assert.equal(open.body.some((s: { id: string }) => s.id === slot.id), false, "cancelled slots are hidden");
    const sessions = await call("GET", "/tutors/me/appointments", tutor.token);
    assert.equal(sessions.body.some((s: { slotId: string }) => s.slotId === slot.id), false);
    const rebook = await call("POST", "/appointments", student.token, { slotId: slot.id, topic: "Again" }, `again-${slot.id}`);
    assert.equal(rebook.status, 409, "a cancelled slot can't be booked");

    // The tutor can publish a new slot at the same time once the old one is cancelled.
    await publish(tutor, { startTime: slot.startTime, endTime: slot.endTime });
  });

  await t.test("cancelling an open slot needs no email; unknown slots are 404", async () => {
    const slot = await publish(tutor);
    assert.equal((await call("DELETE", `/tutors/${tutorId}/slots/${slot.id}`, tutor.token)).status, 204);
    const { rows } = await pool.query("SELECT 1 FROM notification_outbox o JOIN appointments a ON a.id = o.appointment_id WHERE a.slot_id = $1", [slot.id]);
    assert.equal(rows.length, 0);
    assert.equal((await call("DELETE", `/tutors/${tutorId}/slots/10000000-0000-4000-8000-999999999999`, tutor.token)).status, 404);
    // A real slot under the wrong tutor path is 404 too: the slot must belong to that profile.
    const others = await publish(otherTutor);
    assert.equal((await call("DELETE", `/tutors/${tutorId}/slots/${others.id}`, tutor.token)).status, 404);
  });

  await t.test("editing moves an open slot but refuses booked, overlapping or foreign slots", async () => {
    const slot = await publish(tutor);
    const path = `/tutors/${tutorId}/slots/${slot.id}`;
    const moved = times();
    const result = await call("PATCH", path, tutor.token, moved);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.startTime, moved.startTime);
    assert.equal((await call("PATCH", path, otherTutor.token, times())).status, 403);

    const blocker = await publish(tutor);
    const overlap = await call("PATCH", path, tutor.token, { startTime: blocker.startTime, endTime: blocker.endTime });
    assert.equal(overlap.status, 409);
    assert.equal(overlap.body.error.code, "SLOT_OVERLAP");

    const booked = await call("POST", "/appointments", student.token, { slotId: slot.id, topic: "Series" }, `k-${slot.id}`);
    assert.equal(booked.status, 201);
    const refused = await call("PATCH", path, tutor.token, times());
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, "SLOT_BOOKED");
  });

  await t.test("preserves historical appointment times when a cancelled slot is later rescheduled and validates new start time under lock", async () => {
    const slot = await publish(tutor);
    const booked = await call("POST", "/appointments", student.token, { slotId: slot.id, topic: "History check" }, `hist-${slot.id}`);
    assert.equal(booked.status, 201);
    assert.equal((await call("DELETE", `/appointments/${booked.body.appointmentId}`, student.token)).status, 204);

    // The slot is unbooked again, so the tutor can reschedule it to a new window.
    const moved = times();
    const patched = await call("PATCH", `/tutors/${tutorId}/slots/${slot.id}`, tutor.token, moved);
    assert.equal(patched.status, 200);
    assert.equal(patched.body.startTime, moved.startTime);

    // The student's cancelled historical appointment must still show the originally booked time.
    const mine = await call("GET", "/appointments", student.token);
    const historical = mine.body.find((a: { appointmentId: string }) => a.appointmentId === booked.body.appointmentId);
    assert.equal(historical.status, "cancelled");
    assert.equal(historical.startTime, slot.startTime);
    assert.equal(historical.endTime, slot.endTime);

    // Rescheduling directly with a past proposed start time is also rejected after acquiring the slot lock.
    const pastStart = new Date(Date.now() - 60_000);
    const pastEnd = new Date(Date.now() + 3_540_000);
    assert.equal(await rescheduleTutorSlot(pool, tutorId, slot.id, pastStart, pastEnd), "past_start");
  });

  await t.test("race: a student booking and the tutor cancelling the same slot never both win", async () => {
    const rounds = 20;
    const outcomes = { bookedThenCancelled: 0, cancelledFirst: 0 };
    for (let round = 0; round < rounds; round++) {
      const slot = await publish(tutor);
      const [booking, cancel] = await Promise.all([
        call("POST", "/appointments", student.token, { slotId: slot.id, topic: `Race ${round}` }, `race-${slot.id}`),
        call("DELETE", `/tutors/${tutorId}/slots/${slot.id}`, tutor.token),
      ]);
      assert.equal(cancel.status, 204);
      const { rows } = await pool.query<{ status: string; id: string }>(
        "SELECT id, status FROM appointments WHERE slot_id = $1", [slot.id]);
      if (booking.status === 201) {
        // Booking won the lock: the tutor's cancel then cancelled it and queued one email.
        assert.deepEqual(rows.map(row => row.status), ["cancelled"]);
        const emails = (await outboxFor(rows[0].id)).filter(row => row.kind === "slot_cancelled");
        assert.equal(emails.length, 1);
        outcomes.bookedThenCancelled++;
      } else {
        // Cancel won the lock: the booking was refused and nothing was created.
        assert.equal(booking.status, 409, JSON.stringify(booking.body));
        assert.equal(rows.length, 0);
        outcomes.cancelledFirst++;
      }
    }
    console.log(`Race over ${rounds} rounds: booking won ${outcomes.bookedThenCancelled}, cancel won ${outcomes.cancelledFirst}; never both.`);
    const { rows } = await pool.query(
      "SELECT 1 FROM appointments a JOIN availability_slots s ON s.id = a.slot_id " +
        "WHERE a.status = 'confirmed' AND s.cancelled_at IS NOT NULL");
    assert.equal(rows.length, 0, "no confirmed booking on a cancelled slot");
  });
});
