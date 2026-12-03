import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import { createDatabasePool } from "../database/pool.js";
import { inTransaction } from "../database/transaction.js";
import { createSmtpMailer, type Mailer, type NotificationEmail } from "../notifications/mailer.js";
import {
  claimDueNotifications,
  markFailedAttempt,
  markGivenUp,
  markSent,
  type NotificationKind,
  type OutboxNotification,
} from "../notifications/outbox.js";

const subjects: Record<NotificationKind, string> = {
  booking_confirmed: "Your ORBIT session is booked",
  booking_cancelled: "Your ORBIT session was cancelled",
  slot_cancelled: "Your tutor cancelled your ORBIT session",
};

type AttemptLog = {
  outboxId: string;
  appointmentId: string;
  kind: NotificationKind;
  attempt: number;
  result: "sent" | "retry" | "failed";
  delayMs?: number;
};

function emailFor(notification: OutboxNotification): NotificationEmail {
  const { tutorDisplayName, startTime, endTime, topic } = notification.payload;
  return {
    to: notification.recipient_email,
    subject: subjects[notification.kind],
    text: [
      `Tutor: ${tutorDisplayName}`,
      `Time (UTC): ${new Date(startTime).toISOString()} to ${new Date(endTime).toISOString()}`,
      `Topic: ${topic}`,
      `Reference: ${notification.appointment_id.slice(0, 8)}`,
    ].join("\n"),
    messageId: `<${notification.id}@orbit.local>`,
  };
}

function safeErrorCode(error: unknown): string {
  if (error instanceof Error && "code" in error && typeof error.code === "string"
    && /^E[A-Z0-9_]{1,31}$/.test(error.code)) {
    return error.code;
  }
  return "Email delivery failed";
}

export async function processEmailBatch(
  pool: Pool,
  {
    mailer,
    maxAttempts,
    now = () => new Date(),
    random = Math.random,
    log = (attempt) => console.log(JSON.stringify(attempt)),
  }: {
    mailer: Mailer;
    maxAttempts: number;
    now?: () => Date;
    random?: () => number;
    log?: (attempt: AttemptLog) => void;
  },
): Promise<number> {
  const attempts = await inTransaction(pool, async (client) => {
    const rows = await claimDueNotifications(client, 10);
    const results: AttemptLog[] = [];
    for (const row of rows) {
      const attempt = row.attempts + 1;
      const entry = { outboxId: row.id, appointmentId: row.appointment_id, kind: row.kind, attempt };

      try {
        await mailer.send(emailFor(row));
      } catch (error) {
        const reason = safeErrorCode(error);
        if (attempt >= maxAttempts) {
          await markGivenUp(client, row.id, reason);
          results.push({ ...entry, result: "failed" });
        } else {
          const delayMs = Math.min(300_000, 5_000 * 2 ** row.attempts) + Math.floor(random() * 1_001);
          await markFailedAttempt(client, row.id, reason, new Date(now().getTime() + delayMs));
          results.push({ ...entry, result: "retry", delayMs });
        }
        continue;
      }

      // An SMTP success followed by a database failure must not be recorded as an SMTP failure.
      await markSent(client, row.id);
      results.push({ ...entry, result: "sent" });
    }
    return results;
  });
  for (const attempt of attempts) log(attempt);
  return attempts.length;
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function positiveInteger(name: string, value: string, max = 2_147_483_647): number {
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new Error(`${name} must be a positive integer up to ${max}.`);
  }
  return parsed;
}

async function run(): Promise<void> {
  const pollMs = positiveInteger("WORKER_POLL_MS", process.env.WORKER_POLL_MS ?? "2000");
  const maxAttempts = positiveInteger("EMAIL_MAX_ATTEMPTS", process.env.EMAIL_MAX_ATTEMPTS ?? "6");
  const mailer = createSmtpMailer({
    host: requiredEnvironment("SMTP_HOST"),
    port: positiveInteger("SMTP_PORT", requiredEnvironment("SMTP_PORT"), 65_535),
    from: requiredEnvironment("MAIL_FROM"),
    timeoutMs: positiveInteger("EMAIL_TIMEOUT_MS", process.env.EMAIL_TIMEOUT_MS ?? "5000"),
  });
  const pool = createDatabasePool();
  const stop = new AbortController();
  const onStop = () => stop.abort();
  process.once("SIGTERM", onStop);
  process.once("SIGINT", onStop);
  try {
    while (!stop.signal.aborted) {
      try {
        await processEmailBatch(pool, { mailer, maxAttempts });
      } catch (error) {
        console.error(JSON.stringify({ event: "email_worker_batch_failed", error: safeErrorCode(error) }));
      }
      if (!stop.signal.aborted) {
        await sleep(pollMs, undefined, { signal: stop.signal }).catch((error: unknown) => {
          if (!stop.signal.aborted) throw error;
        });
      }
    }
  } finally {
    process.removeListener("SIGTERM", onStop);
    process.removeListener("SIGINT", onStop);
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error: unknown) => {
    // Validation errors above name only the invalid setting, never its contents.
    console.error(error instanceof Error ? error.message : "Could not start the email worker.");
    process.exitCode = 1;
  });
}
