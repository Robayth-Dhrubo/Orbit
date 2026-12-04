import type { Pool, PoolClient } from "pg";

export type NotificationKind = "booking_confirmed" | "booking_cancelled" | "slot_cancelled";

export type FailedOutboxNotification = {
  id: string;
  kind: NotificationKind;
  recipient_email: string;
  appointment_id: string;
  attempts: number;
  last_error: string | null;
  created_at: Date;
};

export type RequeuedOutboxNotification = {
  id: string;
  kind: NotificationKind;
  recipient_email: string;
  appointment_id: string;
};

export type OutboxNotification = {
  id: string;
  kind: NotificationKind;
  recipient_email: string;
  appointment_id: string;
  attempts: number;
  payload: {
    topic: string;
    startTime: string;
    endTime: string;
    tutorDisplayName: string;
  };
};

export async function enqueueNotification(
  client: PoolClient,
  { kind, appointmentId }: { kind: NotificationKind; appointmentId: string },
): Promise<void> {
  const result = await client.query(
    `INSERT INTO notification_outbox (kind, recipient_email, appointment_id, payload)
     SELECT $1, student.email, appointment.id, jsonb_build_object(
       'topic', appointment.topic,
       'startTime', slot.starts_at,
       'endTime', slot.ends_at,
       'tutorDisplayName', tutor.display_name
     )
     FROM appointments AS appointment
     JOIN users AS student ON student.id = appointment.student_id
     JOIN availability_slots AS slot ON slot.id = appointment.slot_id
     JOIN tutor_profiles AS tutor ON tutor.id = slot.tutor_id
     WHERE appointment.id = $2`,
    [kind, appointmentId],
  );
  if (result.rowCount !== 1) {
    throw new Error("Could not enqueue an email for the appointment.");
  }
}

export async function claimDueNotifications(client: PoolClient, limit: number): Promise<OutboxNotification[]> {
  const { rows } = await client.query<OutboxNotification>(
    `SELECT id, kind, recipient_email, appointment_id, attempts, payload
     FROM notification_outbox
     WHERE status = 'pending' AND next_attempt_at <= now()
     ORDER BY next_attempt_at, id
     LIMIT $1
     FOR UPDATE SKIP LOCKED`,
    [limit],
  );
  return rows;
}

export async function markSent(client: PoolClient, id: string): Promise<void> {
  await client.query("UPDATE notification_outbox SET status = 'sent', sent_at = now() WHERE id = $1", [id]);
}

export async function markFailedAttempt(client: PoolClient, id: string, error: string, nextAttemptAt: Date): Promise<void> {
  await client.query(
    `UPDATE notification_outbox
     SET attempts = attempts + 1, last_error = $2, next_attempt_at = $3
     WHERE id = $1`,
    [id, error, nextAttemptAt],
  );
}

export async function markGivenUp(client: PoolClient, id: string, error: string): Promise<void> {
  await client.query(
    `UPDATE notification_outbox
     SET status = 'failed', attempts = attempts + 1, last_error = $2
     WHERE id = $1`,
    [id, error],
  );
}

/** Operator recovery helper: list permanently failed outbox jobs for human inspection. */
export async function listFailedNotifications(
  db: Pool | PoolClient,
  limit = 50,
): Promise<FailedOutboxNotification[]> {
  const { rows } = await db.query<FailedOutboxNotification>(
    `SELECT id, kind, recipient_email, appointment_id, attempts, last_error, created_at
     FROM notification_outbox
     WHERE status = 'failed'
     ORDER BY created_at DESC, id
     LIMIT $1`,
    [limit],
  );
  return rows;
}

/**
 * Operator recovery helper: requeue a permanently failed notification row in place.
 * Keeping the same row UUID preserves the original deterministic Message-ID (<id@orbit.local>).
 */
export async function requeueFailedNotification(
  db: Pool | PoolClient,
  id: string,
): Promise<RequeuedOutboxNotification | undefined> {
  const { rows } = await db.query<RequeuedOutboxNotification>(
    `UPDATE notification_outbox
     SET status = 'pending', attempts = 0, next_attempt_at = now(), last_error = NULL
     WHERE id = $1 AND status = 'failed'
     RETURNING id, kind, recipient_email, appointment_id`,
    [id],
  );
  return rows[0];
}
