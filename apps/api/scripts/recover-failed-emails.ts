/**
 * Controlled operator recovery CLI for permanently failed outbox notifications.
 *
 * Usage:
 *   npm run emails:recover -- --list
 *   npm run emails:recover -- --requeue <outbox-uuid>
 *
 * Re-queuing updates the original notification_outbox row in place, preserving
 * its UUID and therefore its deterministic SMTP Message-ID (<id@orbit.local>).
 * Operators should verify SMTP health and check whether delivery already
 * occurred before requeuing (SMTP provides at-least-once delivery semantics).
 */
import { createDatabasePool } from "../src/database/pool.js";
import { listFailedNotifications, requeueFailedNotification } from "../src/notifications/outbox.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usage(): string {
  return [
    "Usage:",
    "  emails:recover -- --list",
    "  emails:recover -- --requeue <outbox-uuid>",
  ].join("\n");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const mode = args[0];

  if (mode !== "--list" && mode !== "--requeue") {
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  if (mode === "--requeue") {
    const id = args[1];
    if (!id || !UUID.test(id)) {
      console.error("Provide a valid failed notification UUID.\n" + usage());
      process.exitCode = 1;
      return;
    }
  }

  const pool = createDatabasePool();
  try {
    if (mode === "--list") {
      const failed = await listFailedNotifications(pool);
      const summary = failed.map(row => ({
        id: row.id,
        messageId: `<${row.id}@orbit.local>`,
        kind: row.kind,
        recipientEmail: row.recipient_email,
        appointmentId: row.appointment_id,
        attempts: row.attempts,
        lastError: row.last_error,
        createdAt: row.created_at.toISOString(),
      }));
      console.log(JSON.stringify({ failedCount: summary.length, notifications: summary }, null, 2));
      return;
    }

    const id = args[1]!;
    const requeued = await requeueFailedNotification(pool, id);
    if (!requeued) {
      console.error(`No failed notification found with id ${id}.`);
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify({
      requeued: true,
      id: requeued.id,
      messageId: `<${requeued.id}@orbit.local>`,
      kind: requeued.kind,
      recipientEmail: requeued.recipient_email,
      appointmentId: requeued.appointment_id,
      note: "Row reset to status='pending' with attempts=0; the email worker will deliver it on the next poll.",
    }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed email recovery command failed.");
  process.exitCode = 1;
});
