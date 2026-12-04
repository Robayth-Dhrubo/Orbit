# ORBIT — Tutoring Appointment Platform

ORBIT is a student-built tutoring appointment platform created for **SOEN 387, Fall 2026**. Students can find tutors, book and manage appointments; tutors can publish and manage their availability and view booked sessions. The product combines a React web client with a TypeScript REST API, PostgreSQL, and an asynchronous email worker.

## Features

- Student and tutor registration and sign-in with role-based access and tab-scoped session persistence.
- Tutor directory, availability timetable, and booking flow.
- Atomic, idempotent booking: simultaneous requests cannot confirm two students for one slot.
- Student appointment history preserving originally booked tutor and session times even if a cancelled slot is later rescheduled.
- Tutor controls to publish, edit, and cancel slots, and view their booked sessions.
- Transactional email notifications for bookings and cancellations, with bounded retries, a local Mailpit inbox, and an operator CLI to inspect and requeue permanently failed emails.
- OpenAPI 0.3.0 contract, health/readiness endpoints, four ordered checksummed migrations, structured logs, and Docker Compose setup.

## Run locally

Requirements: Docker Engine with Docker Compose. Node.js 22 or newer is needed to run the web client and test suite.

From the repository root, create a local environment file and replace the example database password and JWT secret with private values:

```sh
cp .env.example .env
docker compose up --build -d --wait
curl -fsS http://localhost:3000/ready
```

Compose starts PostgreSQL, the API, Mailpit, and the email worker. The API applies migrations during startup. The API listens on port 3000, API documentation is at http://localhost:3000/docs, and Mailpit's captured-email inbox is at http://localhost:8025. Keep `.env` private; it is ignored by Git. Change `ORBIT_API_PORT` or `ORBIT_DB_PORT` in `.env` if a default port is already in use.

To run the web client, open a second terminal at the repository root:

```sh
npm --prefix apps/web ci
npm --prefix apps/web run dev
```

Open http://localhost:5173. Vite forwards `/api` requests to the local API at `http://localhost:3000`.

Stop the services without deleting the database volume:

```sh
docker compose stop
```

For environment settings, demo data, email-outage walkthroughs, and database setup, see the [Docker Compose guide](docs/setup/docker.md) and [database guide](docs/setup/database.md).

## Test

The full API suite needs Node.js 22+ and a **disposable PostgreSQL 17 test database** with schema-creation permission and the `btree_gist` extension available. Set `TEST_DATABASE_URL` to that database, then run:

```sh
npm --prefix apps/api ci
export TEST_DATABASE_URL='postgresql://USER:PASSWORD@127.0.0.1:5432/orbit_test'
npm run test:phase2
```

The suite checks TypeScript, OpenAPI, service and HTTP behavior, authentication, contract compatibility, migrations (`001`–`004`), database constraints, tutor-slot operations, notifications and failed-email recovery, integration flows, and concurrent booking. `npm run test:race` runs the 20-request booking race independently. GitHub Actions also runs the React frontend lint/build and a four-container Compose smoke test that verifies Mailpit email delivery across restarts.

To inspect or safely requeue permanently failed email jobs (preserving the original `Message-ID`):

```sh
docker compose exec api npm run emails:recover -- --list
docker compose exec api npm run emails:recover -- --requeue <OUTBOX_UUID>
```

## API overview

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/auth/register`, `/auth/login` | Register or authenticate a student or tutor |
| `GET` | `/tutors` | Browse tutor profiles |
| `GET` | `/tutors/{tutorId}/slots` | List future available slots |
| `POST` | `/tutors/{tutorId}/slots` | Publish an availability slot as its owner |
| `GET` | `/tutors/me/appointments` | List the signed-in tutor's booked sessions |
| `PATCH` | `/tutors/{tutorId}/slots/{slotId}` | Edit an unbooked slot |
| `DELETE` | `/tutors/{tutorId}/slots/{slotId}` | Cancel a slot and notify a booked student |
| `POST` | `/appointments` | Book a slot with an `Idempotency-Key` |
| `GET` | `/appointments` | View the signed-in student's appointments |
| `DELETE` | `/appointments/{appointmentId}` | Cancel the student's own appointment |

Tutor IDs are profile IDs, distinct from user IDs. Protected operations use `Authorization: Bearer <token>`. API responses use timezone-aware ISO 8601 timestamps in UTC. Booking locks and rechecks the slot in a transaction; a partial unique index also prevents multiple confirmed appointments for one slot. Repeating the same booking with the same idempotency key and input replays the saved response. The published backward-compatible API contract is [OpenAPI 0.3.0](openapi.yaml).

## Technology and architecture

- **Web:** React 19, TypeScript, Vite.
- **API:** Node.js 22+, Express 5, TypeScript.
- **Data:** PostgreSQL 17, SQL migrations, `pg`.
- **Authentication:** bcrypt password hashing and signed JWT bearer tokens.
- **Email:** PostgreSQL transactional outbox, background worker, Nodemailer, and Mailpit for local capture.
- **Delivery:** Docker Compose and GitHub Actions.

```text
React web client
       | HTTP / JWT
Express routes and services
       | transactions / repositories
PostgreSQL ── notification_outbox ──> email worker ── SMTP ──> Mailpit
```

The booking service and tutor slot cancellation share the same PostgreSQL row lock. Email jobs are written in the booking transaction and delivered afterward by the worker, so SMTP outages do not block bookings. Delivery retries use bounded exponential backoff (up to 6 total failed attempts by default); jobs that exhaust their attempts are marked `failed` for human inspection and safe re-queuing via `npm run emails:recover`.

### Online deployment (Railway — optional bonus)

ORBIT is also deployed online on **Railway** (deployed December 3, 2026, from `main` using `apps/api/Dockerfile` with repository root build context):

- **Public API (HTTPS):** https://api-production-9ff86af0.up.railway.app (`/health`, `/ready`, `/docs`)
- **Protected Mailpit Inbox (HTTPS, Basic Auth):** https://mailpit-production-926efad8.up.railway.app
- **Services:** `Postgres` (private with persistent volume), `api` (`NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `RAILWAY_DOCKERFILE_PATH`, `PORT`), `worker` (private, `npm run worker`, internal `SMTP_HOST`, `SMTP_PORT=1025`, `MAIL_FROM`, `EMAIL_TIMEOUT_MS`, `EMAIL_MAX_ATTEMPTS`, `WORKER_POLL_MS`), and `mailpit` (`axllent/mailpit:v1.34.1`, `MP_UI_AUTH` protecting `:8025`, internal SMTP on `:1025`).

### Known limitations

- Mailpit is a test capture inbox (not a commercial SMTP provider), and the React web client runs locally via Vite unless hosted separately.
- SMTP provides at-least-once delivery: reusing a deterministic `Message-ID` helps downstream deduplication, but a crash between SMTP acceptance and updating `status = 'sent'` can still resend a message.
- `/ready` checks PostgreSQL connectivity and required migrations (`001`–`004`), intentionally decoupled from SMTP/worker availability so bookings succeed during email outages.

## Project structure

```text
apps/api/       Express API, email worker, tests, and scripts
apps/web/       React + Vite client
database/       Ordered SQL migrations
docs/           Setup, demo, and collaboration documentation
docs/report/    Phase 3 report sections and validation evidence
openapi.yaml    Published API contract
compose.yaml    Local PostgreSQL, API, worker, and Mailpit services
scripts/        Compose verification
```

## Founding team

| Founder | Main contribution |
|---|---|
| Robayth Shahrin Dhrubo | Authentication, tutor API, integration, and release documentation |
| Mehjabin Rahman Mowrin | Core API and React web client |
| Azmain | PostgreSQL data layer, migrations, and deployment configuration |
| Yousef Bisharah | Atomic booking, concurrency tests, and email notification worker |

The [AI collaboration log](docs/ai-collaboration.md) records each contributor's AI-assisted work. Additional material: [Docker setup](docs/setup/docker.md), [database setup](docs/setup/database.md), [demo guide](docs/demo.md), and [Phase 3 report evidence](docs/report/member2-validation.md).
