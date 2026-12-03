# Member 2 — Phase 3 report sections

**Contributor:** Azmain (`azmainj26`) · **Prepared:** December 2, 2026.

**Assembly note for Robayth:** These are the three sections assigned to Azmain in [Issue #22](https://github.com/Robayth-Dhrubo/Orbit/issues/22). They form one contribution to the team's 5–7-page report. The schema and deployment description includes [PR #32](https://github.com/Robayth-Dhrubo/Orbit/pull/32); email behavior additionally requires Yousef's [PR #31](https://github.com/Robayth-Dhrubo/Orbit/pull/31), and tutor cancellation requires Robayth's [PR #28](https://github.com/Robayth-Dhrubo/Orbit/pull/28). These PRs were still open when checked. Use the report text below after integrating the relevant work, and retain the stated limitations. Detailed evidence and contribution boundaries are in [Member 2 validation](member2-validation.md).

<!-- REPORT TEXT START -->
## Data Model and Migrations

ORBIT uses PostgreSQL as its main database to store user accounts, tutor information, availability slots, appointments, and booking-related records. The main application tables use UUID primary keys to identify records and foreign keys to maintain relationships between tables; the migration history uses an integer version as its primary key. This allows the application to store information consistently and preserve it even when the backend is restarted. [1]

The main database tables and their responsibilities are shown below.

| Table | Purpose |
|---|---|
| `users` | Stores student and tutor accounts, including unique email addresses, password hashes, and user roles. |
| `tutor_profiles` | Stores tutor information and connects each tutor profile to its user account. |
| `availability_slots` | Stores the time periods when tutors are available, while preventing overlapping active slots. |
| `appointments` | Stores student bookings and ensures only one confirmed appointment exists for each slot. |
| `idempotency_records` | Stores booking request keys and responses to handle repeated requests safely. |
| `notification_outbox` | Stores pending email notifications and tracks their delivery status and retry attempts. |
| `schema_migrations` | Keeps track of completed database migrations so they are not applied repeatedly. |

One of the most important parts of our database design is preventing scheduling conflicts. We use a PostgreSQL exclusion constraint to stop tutors from creating overlapping active availability slots. We also use a partial unique index on the appointments table to ensure that only one confirmed booking can exist for a particular slot. These constraints provide protection at the database level, even when multiple requests are processed at the same time. [1]

For booking concurrency, Yousef's booking service uses PostgreSQL row locking with `SELECT FOR UPDATE`. This ensures that two students trying to book the same slot cannot complete conflicting bookings. Our shared transaction helper also ensures that related database operations are either committed together or rolled back if an error occurs. This helps maintain data consistency. [2]

We also support idempotency, which is important when users retry a booking request because of a network issue or repeated clicks. The `idempotency_records` table stores the request key, a fingerprint of the request, and the original response. If the same request is submitted again with the same key, the application can return the saved result instead of creating another appointment. [2]

Database changes are managed using numbered SQL migrations. Migration 001 creates the original tables and constraints. Migration 002 adds validation rules for booking topics and notes, including maximum text lengths. The migration runner checks which migrations have already been applied and records their checksums. At startup, the runner rejects missing, reordered, or modified applied migrations rather than silently applying an inconsistent schema. [1, 2]

For Phase 3, we introduced Migration 003 to support tutor slot cancellation and email notifications. This migration adds a nullable `cancelled_at` column to the `availability_slots` table. When a tutor cancels a slot, the original record remains stored, but the database allows another active slot to be created during that time. This is done by updating the overlap constraint so that it applies only to slots where `cancelled_at IS NULL`. [1, 3]

Migration 003 also creates the `notification_outbox` table. This table stores email notification jobs for booking confirmations, booking cancellations, and tutor slot cancellations. It includes information such as the appointment reference, recipient email, notification status, number of attempts, and next scheduled attempt. Database constraints ensure that only valid notification types and statuses are stored. [1]

The notification system follows the **transactional outbox pattern**. When a booking or cancellation occurs, Yousef's service records the required notification in the same database transaction. A separate worker processes the notification and sends the email afterward. This separates email delivery from the booking request, so a temporary email service failure does not have to interrupt the booking process. However, email delivery can still be repeated in rare failure situations, so the outbox does not guarantee exactly-once email delivery. [4]

Overall, my database work provides the data structure, constraints, migrations, and transaction support required by the rest of the application. It connects with Robayth's authentication and tutor-management services, Mehjabin's API functionality, and Yousef's booking and notification logic.

## Deployment and Observability

We used Docker and Docker Compose to make ORBIT easier to set up, run, and test consistently across different development environments. Instead of manually starting every backend component, Docker Compose manages the services and their connections.

Our Phase 3 deployment configuration includes PostgreSQL 17, a Node.js 22 backend API, Mailpit v1.34.1, and a separate email worker. The API and worker use the same application image but run different commands because they have different responsibilities. The API handles HTTP requests, while the worker processes email notifications stored in the database. [4, 5]

Mailpit is used as a local email testing service. It receives messages through SMTP and provides a web interface where we can inspect the emails generated by ORBIT without sending them to actual users.

An important design decision was to keep the worker independent of Mailpit's availability. The worker requires PostgreSQL to be healthy, but it does not require Mailpit to be running before it can start. If Mailpit becomes unavailable, the worker can continue operating and retry the pending notifications according to its retry settings. [4, 5]

The deployment uses environment variables for database credentials, JWT secrets, and email configuration rather than storing sensitive values directly in the application code. Compose reads `POSTGRES_PASSWORD` and `JWT_SECRET` from the private root `.env` and supplies `DATABASE_URL` to the API and worker. The worker uses internal `SMTP_HOST=mailpit` and `SMTP_PORT=1025`; `MAIL_FROM`, `EMAIL_TIMEOUT_MS`, `EMAIL_MAX_ATTEMPTS`, and `WORKER_POLL_MS` configure delivery and retries. The worker configuration includes a 5-second email timeout, a maximum of six failed attempts, and a 2-second polling interval. [5]

For data persistence, we configured a Docker volume named `postgres_data`. This volume stores PostgreSQL data independently of the application containers. As a result, users, appointments, and other saved records remain available after normal container restarts or recreation, as long as the volume is preserved. Mailpit's inbox does not use the same persistent storage. [5]

We also implemented health and readiness checks to monitor whether the application is functioning properly.

- **`GET /health`:** Checks whether the backend process is running.
- **`GET /ready`:** Checks whether PostgreSQL is accessible and whether the required database tables, migrations, and Phase 3 schema changes are available.

For example, if PostgreSQL becomes unavailable while the backend is still running, `/health` may continue returning HTTP 200, while `/ready` returns HTTP 503. This distinction helps identify whether the application is simply running or actually ready to handle database operations. [6]

For observability, ORBIT produces structured request logs containing information such as the correlation ID, HTTP method, response status, and request duration. These logs help us trace requests and investigate failures. The email worker also records notification processing and delivery attempts. Full sanitization of unexpected error logs remains an area for improvement. [4, 6]

We used GitHub Actions for automated verification. The Phase 3 database and deployment changes passed the API test suite, database constraint tests, booking concurrency tests, and readiness checks. The CI workflow also successfully started PostgreSQL, the API, and Mailpit, verified the Mailpit inbox, and confirmed that appointments and idempotency records survived API and PostgreSQL container restarts. [7]

The final integrated application still requires verification after all teammates' Phase 3 branches are merged, especially for the complete email-worker workflow. Our deployment is intended for local testing and demonstration; public hosting, HTTPS deployment, and backup recovery were not part of the verified setup.

## How to Run ORBIT

ORBIT can be run locally using the source code from GitHub. The main requirements are Docker Engine with Docker Compose and Node.js 22 or newer for the frontend and verification tools.

First, the user opens the project folder and prepares the environment configuration. If a `.env` file does not already exist, it can be created using:

```bash
test -f .env || cp .env.example .env
```

For a fresh database, the example `POSTGRES_PASSWORD` and `JWT_SECRET` values must be replaced with secure values. Existing database credentials should be preserved when reusing an existing PostgreSQL volume. The `.env` file contains private configuration and should not be committed to GitHub. [5]

After the complete Phase 3 code, including the email worker, has been integrated, the backend services can be started using:

```bash
docker compose up --build -d --wait
```

This builds and starts the services defined in Docker Compose and waits for their health checks where applicable.

To verify that the backend and database are ready, run:

```bash
curl -i http://127.0.0.1:3000/ready
```

A successful result returns HTTP 200 with `{"status":"ready"}`.

If the email-worker code has not yet been integrated, the database, API, and Mailpit can instead be started using:

```bash
docker compose up --build -d --wait db api mailpit
```

This starts the available infrastructure without attempting to run the unfinished worker. Email delivery through the worker is not available in this setup. [5]

The React frontend runs separately. From the project root, the following commands install its dependencies and start the development server:

```bash
npm --prefix apps/web ci
npm --prefix apps/web run dev
```

Once the application is running, the main interfaces are available at:

| Address | Purpose |
|---|---|
| `http://localhost:5173` | ORBIT frontend website |
| `http://localhost:3000/docs` | Published API documentation |
| `http://localhost:8025` | Mailpit email testing inbox |

Through the frontend, students can register, log in, browse tutors, view availability, and book or cancel appointments. Tutors can manage their available slots and view appointment information through the features included in the integrated version.

We also provide automated tests and a Docker verification script to check important application behavior, including database constraints, concurrency protection, readiness, and persistence after restarts. These checks help confirm that the application is functioning correctly before it is demonstrated or submitted. [5, 7, 8]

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
