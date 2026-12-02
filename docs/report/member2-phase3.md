# Member 2 — Phase 3 report sections

**Contributor:** Azmain (`azmainj26`) · **Prepared:** December 2, 2026.

**Assembly note for Robayth:** These are the three sections assigned to Azmain in [Issue #22](https://github.com/Robayth-Dhrubo/Orbit/issues/22). They form one contribution to the team's 5–7-page report. The schema and deployment description includes [PR #32](https://github.com/Robayth-Dhrubo/Orbit/pull/32); email behavior additionally requires Yousef's [PR #31](https://github.com/Robayth-Dhrubo/Orbit/pull/31), and tutor cancellation requires Robayth's [PR #28](https://github.com/Robayth-Dhrubo/Orbit/pull/28). These PRs were still open when checked. Use the report text below after integrating the relevant work, and retain the stated limitations. Detailed evidence and contribution boundaries are in [Member 2 validation](member2-validation.md).

<!-- REPORT TEXT START -->
## Data model and migrations

ORBIT uses PostgreSQL for persistent data. UUID primary keys identify records, while foreign keys preserve relationships between users, tutor profiles, slots, bookings and notifications. [1]

| Table | Purpose and principal rule |
| --- | --- |
| `users` | Normalized unique email, password hash and student/tutor role. |
| `tutor_profiles` | Tutor details; at most one profile per user. |
| `availability_slots` | Tutor time intervals; active intervals cannot overlap. |
| `appointments` | Student bookings; at most one confirmed booking per slot. |
| `idempotency_records` | Request fingerprint and saved response; unique user/operation/key. |
| `notification_outbox` | Durable email work, appointment reference and delivery/retry state. |
| `schema_migrations` | Applied migration versions, filenames, checksums and timestamps. |

Two constraints prevent different conflicts. The exclusion constraint prevents overlapping active availability for one tutor; half-open `[start, end)` intervals allow adjacent slots. The partial unique index permits at most one confirmed appointment for a slot, while retaining cancelled appointments as history. Migration 002 rejects empty or whitespace-only topics, limits topics to 200 characters and notes to 4,000 characters. Foreign keys verify that referenced records exist; service-layer checks additionally enforce roles and ownership. [1]

The migration runner orders SQL files, records their SHA-256 checksums and verifies that applied history is an unchanged prefix of those files. Re-running migrations skips already applied SQL. A transaction-scoped advisory lock serializes cooperating migration runners. All pending schema changes and history records commit together on one database connection; failure rolls them back. [2]

Migration 003 preserves 001 and 002. It adds nullable `availability_slots.cancelled_at` and replaces the existing `availability_slots_no_overlap` constraint with the same rule restricted by `WHERE (cancelled_at IS NULL)`. Existing slots remain active; cancellation retains history while allowing reuse of the interval. The integrated services must also hide cancelled slots and reject attempts to book them. [1, 3]

The new outbox accepts `booking_confirmed`, `booking_cancelled` and `slot_cancelled` events. Status is restricted to `pending`, `sent` or `failed`; failed-attempt counts cannot be negative. A partial index on `next_attempt_at` for pending rows supports due-message lookup. Yousef's notification code inserts the email work in the same transaction as the booking/cancellation change. A separate worker sends it afterward. This makes the database change and notification record atomic, but does not guarantee exactly-once SMTP delivery: a crash after email acceptance and before recording success can cause another send. [1, 4]

Booking row locks and the confirmed-slot index handle competing bookings. Persistent idempotency handles retries: an identical request/key replays its saved successful response; a changed payload with the same key is rejected. Member 2 supplies the database foundation; Yousef supplies the booking/notification workflow and Robayth the tutor API integration. [2–4]

## Deployment and observability

Docker Compose defines PostgreSQL 17, a Node.js 22 API, Mailpit v1.34.1 and a separate email worker. API and worker share an image and database, with different startup commands and `NODE_ENV=production`. The API applies pending migrations before serving requests. The worker depends on a healthy database, not Mailpit, so an email outage does not prevent it from running and retrying. Mailpit captures demonstration mail rather than delivering to real recipients. [4, 5]

Default host bindings are local: API port 3000, PostgreSQL 5432 and Mailpit inbox 8025. SMTP stays inside Compose at `mailpit:1025`. Environment variables supply the database password and JWT secret. Worker defaults are 5,000 ms for each SMTP connection/greeting/socket timeout, six failed attempts and a 2,000 ms polling interval. The named `postgres_data` volume preserves database records across container restarts/recreation; Mailpit's displayed inbox has no persistent volume. [4, 5]

`GET /health` reports API liveness. `GET /ready` additionally checks database access, required migration records, application tables and the cancellation column; failure returns HTTP 503. It does not test SMTP delivery or re-audit every database constraint. Routine request logs record correlation ID, method, status, duration and outcome without request bodies or credentials. Worker logs record notification identifiers and delivery attempts. The unexpected-error handler can still log raw error objects, so complete log sanitization remains a limitation. [4, 6]

GitHub Actions verified the API suite and actual `db`/`api`/`mailpit` startup, inbox response, booking persistence and API/database restarts. Full four-container email verification remains necessary on the final integrated revision. This is a local deployment; public hosting, TLS termination and backup/restore testing are not claimed. [7]

## How to run

Use a reviewed checkout containing the Phase 3 changes, Docker Engine and Docker Compose. Host Node.js 22+ and npm are needed for the browser client and verification script. From the repository root, preserve an existing `.env`, or create one:

```sh
test -f .env || cp .env.example .env
```

For a fresh database, replace the example `POSTGRES_PASSWORD` and `JWT_SECRET` locally using values generated by `openssl rand -hex 24` and `openssl rand -hex 32`. Keep an existing database's password when reusing its volume. Never commit `.env`. [5]

After the worker code is integrated:

```sh
docker compose up --build -d --wait
curl -i http://127.0.0.1:3000/ready
npm --prefix apps/web ci
npm --prefix apps/web run dev
```

Expect readiness HTTP 200 with `{"status":"ready"}`. Open the browser test client at `http://localhost:5173`, the API contract at `http://127.0.0.1:3000/docs`, and Mailpit at `http://127.0.0.1:8025`. Register fresh tutor/student accounts; seeding is optional. The Vite client expects API port 3000 and is a development server. Before the worker is integrated, start `docker compose up --build -d --wait db api mailpit`; email delivery is unavailable at that stage. Stop local services with `docker compose stop`. [5, 8]

<!-- REPORT TEXT END -->

## Sources for the report

1. [Migrations at Task #23's published head](https://github.com/Robayth-Dhrubo/Orbit/tree/2ac7311e88de89fdbdbd27527ec4ed2980bd1257/database/migrations).
2. [Migration runner](../../apps/api/src/database/migrate.ts), [transaction helper](../../apps/api/src/database/transaction.ts), and [booking service](../../apps/api/src/appointments/service.ts).
3. [Tutor API and slot-management integration, PR #28](https://github.com/Robayth-Dhrubo/Orbit/pull/28).
4. [Notification enqueueing, mailer and worker, PR #31](https://github.com/Robayth-Dhrubo/Orbit/pull/31).
5. [Compose at Task #23's head](https://github.com/Robayth-Dhrubo/Orbit/blob/2ac7311e88de89fdbdbd27527ec4ed2980bd1257/compose.yaml), [Dockerfile](../../apps/api/Dockerfile), and [Docker setup guide](../setup/docker.md).
6. [Phase 3 readiness](https://github.com/Robayth-Dhrubo/Orbit/blob/2ac7311e88de89fdbdbd27527ec4ed2980bd1257/apps/api/src/database/readiness.ts) and [request/error logging](../../apps/api/src/app.ts).
7. [GitHub Actions run 46911714668](https://github.com/Robayth-Dhrubo/Orbit/actions/runs/46911714668); detailed scope in [Member 2 validation](member2-validation.md).
8. [Browser scripts](../../apps/web/package.json), [Vite proxy configuration](../../apps/web/vite.config.ts), and [Compose persistence check](../../scripts/verify-compose.mjs).
