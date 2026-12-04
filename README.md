# ORBIT — Tutoring Appointment Platform

ORBIT is a student-built tutoring appointment platform created for **SOEN 387, Fall 2026**. Students can find tutors, book and manage appointments; tutors can publish and manage their availability and view booked sessions. The product combines a React web client with a TypeScript REST API, PostgreSQL, and an asynchronous email worker.

## Features

- Student and tutor registration and sign-in with role-based access and tab-scoped session persistence.
- Tutor directory, availability timetable, and booking flow.
- Atomic, idempotent booking: simultaneous requests cannot confirm two students for one slot.
- Student appointment history preserving originally booked session times even if a cancelled booking’s slot is later rescheduled.
- Tutor controls to publish, edit, and cancel slots, and view their booked sessions.
- Transactional email notifications for bookings and cancellations, with bounded retries, a local Mailpit inbox, and an operator CLI to inspect and requeue permanently failed emails.
- OpenAPI 0.3.0 contract, health/readiness endpoints, four ordered checksummed migrations, structured logs, and Docker Compose setup.

## Run locally

Requirements: Docker Engine with Docker Compose. Node.js 22 or newer is needed to run the web client and test suite.

From the repository root, create a local environment file and replace the example database password and JWT secret with private values:

```sh
test -f .env || cp .env.example .env
docker compose up --build -d --wait
curl -fsS http://localhost:3000/ready
```

Compose starts PostgreSQL, the API, Mailpit, and the email worker. The API applies migrations during startup. The API listens on port 3000, API documentation is at http://localhost:3000/docs, and Mailpit's captured-email inbox is at http://localhost:8025. Keep `.env` private; it is ignored by Git. Change `ORBIT_API_PORT` or `ORBIT_DB_PORT` in `.env` if a default port is already in use. Preserve the password of an existing PostgreSQL volume; changing `.env` does not reset the database password.

To run the web client, open a second terminal at the repository root:

```sh
npm --prefix apps/web ci
npm --prefix apps/web run dev
```

Open http://localhost:5173. Vite forwards `/api` requests to the local API at `http://localhost:3000`. If you change the API port, update the target in `apps/web/vite.config.ts` too.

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
npm run test:phase3
```

`test:phase2` remains an alias for the complete suite. To verify the frontend after installing its dependencies, run `npm run test:web`.

The suite checks TypeScript, OpenAPI, service and HTTP behavior, authentication, contract compatibility, migrations (`001`–`004`), database constraints, tutor-slot operations, notifications and failed-email recovery, integration flows, and concurrent booking. `npm run test:race` runs the 20-request booking race independently. GitHub Actions also runs the React frontend lint/build and a four-container Compose smoke test that verifies Mailpit email delivery across restarts.

To inspect or safely requeue permanently failed email jobs (preserving the original `Message-ID`):

```sh
docker compose exec api npm run emails:recover -- --list
docker compose exec api npm run emails:recover -- --requeue 'PASTE_FAILED_OUTBOX_UUID'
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

```mermaid
flowchart TD
  UI[React client] --> HTTP[Express interface and JWT middleware]
  HTTP --> Domain[Authentication and domain services]
  Domain --> Repo[Repositories and transactions]
  Repo --> DB[(PostgreSQL and outbox)]
  Worker[Email worker] --> DB
  Worker --> Mail[Mailpit SMTP]
```

The booking service and tutor slot cancellation share the same PostgreSQL row lock. Time-dependent checks run after acquiring the lock. Publication and rescheduling serialize on the tutor profile and reject a proposed start that has passed during the wait; an exclusion constraint also rejects overlapping intervals. Email jobs are written in the booking transaction and delivered afterward by the worker, so SMTP outages do not block bookings. Delivery retries use bounded exponential backoff (up to 6 total failed attempts by default); jobs that exhaust their attempts are marked `failed` for human inspection and safe re-queuing via `npm run emails:recover`.

### Online deployment (Railway — optional bonus)

ORBIT is also deployed online on **Railway** (deployed December 3, 2026, from `main` using `apps/api/Dockerfile` with repository root build context):

- **Public API (HTTPS):** https://api-production-9ff86af0.up.railway.app (`/health`, `/ready`, `/docs`)
- **Protected Mailpit Inbox (HTTPS, Basic Auth):** https://mailpit-production-926efad8.up.railway.app
- **Services:** `Postgres` (private with persistent volume), `api` (`NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `RAILWAY_DOCKERFILE_PATH`, `PORT`), `worker` (private, `npm run worker`, internal `SMTP_HOST`, `SMTP_PORT=1025`, `MAIL_FROM`, `EMAIL_TIMEOUT_MS`, `EMAIL_MAX_ATTEMPTS`, `WORKER_POLL_MS`), and `mailpit` (`axllent/mailpit:v1.34.1`, `MP_UI_AUTH` protecting `:8025`, internal SMTP on `:1025`).

### Error model and compatibility

Errors use `{ "error": { "code", "message", "correlationId" } }`; `X-Request-Id` also carries the request identifier. Invalid input returns 400, authentication failure 401, a forbidden role or tutor operation 403, an inaccessible appointment 404 and booking conflicts 409. Unexpected failures return a generic 500 without a stack trace. Registration returns 201, login 200, booking 201 and successful cancellation 204.

Contract 0.3.0 adds tutor session listing and slot edit/cancel operations. Optional `user.tutorProfileId`, appointment timestamps and tutor name extend the earlier response shapes without removing existing fields. The contract tests exercise live HTTP responses against the published schemas.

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

## Founding team and contributions

The responsibilities below reflect the implementation history and the [AI collaboration log](docs/ai-collaboration.md). Integration work builds on the original members' modules; it does not replace their authorship.

| Founder | Implemented work and integration responsibility | Evidence |
|---|---|---|
| **Robayth Shahrin Dhrubo** | Registration/login, password validation and hashing, JWT verification and authorization integration; OpenAPI and HTTP conformance; tutor profile identity, booked-session API, slot editing/cancellation and shared-lock checks; the UI refresh (app shell, timetable styling, responsive fixes); integration adapters joining the team's modules; structured logs, final CI and regression review; migration 004 preserving appointment dates; failed-email recovery CLI; repository organization, README/demo/AI-log consolidation, final report assembly and Railway deployment. | [UI refresh #21](https://github.com/Robayth-Dhrubo/Orbit/pull/21), [tutor API #27](https://github.com/Robayth-Dhrubo/Orbit/pull/27), [slot management #28](https://github.com/Robayth-Dhrubo/Orbit/pull/28), [release fixes 9451c89](https://github.com/Robayth-Dhrubo/Orbit/commit/9451c89), [integration/deployment #37](https://github.com/Robayth-Dhrubo/Orbit/issues/37) |
| **Mehjabin Rahman Mowrin** | Core REST routes, controllers and domain-service interfaces; React student/tutor workflows, search and availability filtering, appointment views and tutor dashboard; frontend integration fixes, screenshots and member report. | [core API #7](https://github.com/Robayth-Dhrubo/Orbit/issues/7), [tutor UI #30](https://github.com/Robayth-Dhrubo/Orbit/pull/30) |
| **MD Azmain Jashim** | PostgreSQL schema, repositories, transaction support, migration/seed tools and database tests; migration 003 for cancelled slots/outbox; Docker Compose, readiness and persistence checks; infrastructure troubleshooting and report evidence. | [data layer #10](https://github.com/Robayth-Dhrubo/Orbit/pull/10), [database/email setup #32](https://github.com/Robayth-Dhrubo/Orbit/pull/32), [report #33](https://github.com/Robayth-Dhrubo/Orbit/pull/33) |
| **Yousef Bisharah** | Atomic booking/cancellation, idempotency records and 20-request race; transactional notification enqueueing, SMTP worker, retry/backoff and concurrent-worker tests; foreign-service report and AI notes. | [atomic booking #9](https://github.com/Robayth-Dhrubo/Orbit/pull/9), [email worker #31](https://github.com/Robayth-Dhrubo/Orbit/pull/31) |

AI assistance is disclosed in the collaboration log. Test execution reported by an assistant or by CI is identified separately from a contributor's manual work; commit counts alone are not used as a measure of effort.

## Submission and demo

The repository contains the published contract, four ordered migrations, backend tests, frontend, local deployment configuration, and all four founders' code history. [GitHub Actions](https://github.com/Robayth-Dhrubo/Orbit/actions/workflows/orbit-booking-checks.yml) records the checks for each published revision. The `final` tag identifies the source to be graded; verify its commit matches the intended submission after any approved update.

Follow the [final demo guide](docs/demo.md) to show booking, authorization, concurrency, tutor cancellation and an SMTP outage/recovery. The PDF report is submitted separately from the code. The live demonstration, individual oral defense and Moodle upload remain the team's submission responsibilities.

Additional material: [Docker setup](docs/setup/docker.md), [database setup](docs/setup/database.md), [AI collaboration](docs/ai-collaboration.md) and [member validation evidence](docs/report/member2-validation.md).
