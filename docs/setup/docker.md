# ORBIT Docker Compose setup

Docker Compose runs ORBIT's API, PostgreSQL 17, Mailpit and the email worker. The API handles requests; the worker sends queued notifications separately, so an email outage does not need to stop a booking.

| Service | Purpose | Address |
| --- | --- | --- |
| `db` | Stores users, slots, appointments and the notification outbox | Internal `db:5432`; host `127.0.0.1:5432` by default |
| `api` | Serves the API and applies pending migrations at startup | `http://127.0.0.1:3000` by default |
| `mailpit` | Captures demo emails for inspection | Inbox: `http://127.0.0.1:8025`; SMTP: internal `mailpit:1025` |
| `worker` | Reads the outbox, sends emails and retries failures | Background process; no host port |

Mailpit is pinned to [`axllent/mailpit:v1.34.1`](https://hub.docker.com/r/axllent/mailpit/tags?name=v1.34.1), an official version tag. Only its web inbox is published, on the local computer. SMTP stays inside the Compose network. Mailpit captures messages for this demo; it does not deliver them to real email inboxes.

## Health checks and migrations

- Startup applies `001_initial.sql`, `002_booking_payload_bounds.sql`, `003_phase3_notifications.sql`, and `004_preserve_appointment_slot_times.sql` in order. Applied migrations are skipped on later starts.
- Migration checksums are immutable. Do **not** edit applied migration files.
- Migration 003 adds cancelled-slot tracking and the durable `notification_outbox`; Migration 004 snapshots booked slot times onto `appointments` so cancelled appointment history preserves original dates if an unbooked slot is later rescheduled.
- `GET /health` is *liveness*: it only means Express is running.
- `GET /ready` is *readiness*: it returns 200 when PostgreSQL is reachable and the required schema is installed, including migrations 001–004; otherwise 503 without disclosing credentials.
- Both API and worker run with `NODE_ENV=production`. The Docker image installs its locked dependencies during the build, including the TypeScript runner needed at runtime.

## Run the services locally

From the repository root, copy `.env.example` to `.env` only if you do not already have one. Replace `POSTGRES_PASSWORD` and `JWT_SECRET` with fresh hexadecimal strings generated using `openssl rand -hex 24` and `openssl rand -hex 32`. Keep `.env` private. Change `ORBIT_DB_PORT` or `ORBIT_API_PORT` if a default host port is occupied.

**While Task 2 ([PR #31](https://github.com/Robayth-Dhrubo/Orbit/pull/31)) is not merged**, start the three services supplied by Task 1:

```sh
docker compose up --build -d --wait db api mailpit
```

This works without the email worker implementation. Starting `worker` before Task 2 is present reports a missing `npm run worker` script; the configured container may restart. Task 1 does not send email by itself.

**After Task 2 is merged**, build and start all four services:

```sh
docker compose up --build -d --wait
curl -i http://127.0.0.1:3000/health
curl -i http://127.0.0.1:3000/ready
docker compose ps
```

Open **http://127.0.0.1:8025** to see the Mailpit inbox. An empty inbox before a notification is delivered is normal. Use the configured API port if different from 3000.

The API applies pending migrations before starting Express. The worker waits for a healthy database, but does not wait for Mailpit: it must remain available to retry failed emails. On a fresh database it can briefly log a batch failure while the API finishes migrations; it tries again on its next poll.

Docker keeps PostgreSQL data in the existing `postgres_data` named volume. Restarting or recreating services preserves that volume. Mailpit is a test inbox without a persistent volume here; recreating Mailpit can clear its displayed messages, while the PostgreSQL outbox remains stored.

### Email settings

Both `.env.example` files list the email settings. Compose uses internal `SMTP_HOST=mailpit` and `SMTP_PORT=1025`. The worker's remaining settings come from the root `.env`, with these defaults:

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAIL_FROM` | `ORBIT <no-reply@orbit.test>` | Sender displayed in the captured email |
| `EMAIL_TIMEOUT_MS` | `5000` | Timeout for each SMTP connection, greeting and socket wait |
| `EMAIL_MAX_ATTEMPTS` | `6` | Failed delivery attempts allowed before marking a row `failed` |
| `WORKER_POLL_MS` | `2000` | Pause between checks for due notifications |

Changing these values requires recreating the worker, for example `docker compose up -d worker`; a simple `restart` does not reload environment settings. A worker launched directly on the host needs a reachable SMTP server; the default Compose SMTP port is deliberately not published.

## Optional local demo data

If you want the existing Student A/B/Tutor fixture, set a demo password in **your local shell only** and run a one-off seed container. Never seed or reset shared/production data:

```sh
export DEMO_PASSWORD='YOUR_PRIVATE_LOCAL_DEMO_PASSWORD'
docker compose run --rm -e NODE_ENV=development -e DEMO_PASSWORD api node --import tsx scripts/db-seed.ts
```

The development setting applies only to this one-off local seed process; `db-seed.ts` intentionally refuses production mode. The running API and worker keep their configured mode. This adds demo data without resetting existing bookings. The restart test below uses new randomly named accounts and does not depend on the seed.

## Verify real appointment persistence through both restarts

From the repository root (requires Node.js 22+ on the host):

```sh
node --env-file=.env scripts/verify-compose.mjs
```

Before Task 2 is merged, start `db api mailpit` using the command above, then use `node --env-file=.env scripts/verify-compose.mjs --already-up` instead.

The script builds/starts the full stack unless `--already-up` is supplied. It creates unique test student/tutor accounts through the real API, publishes a slot, confirms a booking, restarts `api`, verifies the booking and idempotent retry, restarts `db`, and verifies both again. It does not reset or delete database volumes. The last line must be `PASS: Member 2 Compose/readiness/persistence smoke check`. The script adds test data to the local Compose database; do not point it at a shared/production system.

CI starts `db api mailpit` explicitly, checks the inbox HTTP response, and runs the same API/persistence smoke test. Email worker tests are supplied by Task 2.

## Demonstrate an email outage and recovery

This needs Task 2's booking/outbox/worker code and the full stack running.

1. Stop only the email service:

   ```sh
   docker compose stop mailpit
   ```

2. Make a new booking through ORBIT. The booking should succeed because the API saves the appointment and notification in PostgreSQL without waiting for SMTP.
3. Inspect the worker and outbox. The worker stays running; delivery failures increase `attempts` and set a later `next_attempt_at`:

   ```sh
   docker compose ps worker
   docker compose logs --tail=40 worker
   docker compose exec db psql -U orbit -d orbit -c "SELECT kind, status, attempts, next_attempt_at, sent_at FROM notification_outbox ORDER BY created_at DESC LIMIT 5;"
   ```

4. Restart Mailpit while the row is still `pending`:

   ```sh
   docker compose start mailpit
   ```

5. Wait for the scheduled retry, refresh http://127.0.0.1:8025 and rerun the query. The row should become `sent`. Recovery is not necessarily immediate because retries use backoff. Rows already marked `failed` (after 6 total failed attempts by default) are not automatically retried; inspect and safely requeue them while preserving their original `Message-ID` using:

   ```sh
   docker compose exec api npm run emails:recover -- --list
   docker compose exec api npm run emails:recover -- --requeue <OUTBOX_UUID>
   ```

The worker intentionally has **no `depends_on: mailpit`** setting. A Mailpit outage is a recoverable delivery failure, not a reason to stop accepting bookings or stop the worker.

## Inspect and stop the stack

After verification:

```sh
docker compose ps
docker compose logs --tail=80 api
docker compose logs --tail=80 db
docker compose stop
```

For outage behavior, while the API is still running, stop only PostgreSQL and check that `/health` stays 200 but `/ready` returns 503; then restart `db` and check `/ready` recovers to 200. **Never** use `docker compose down -v` on a database containing work you want to keep.
