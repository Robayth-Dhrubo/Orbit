# Member 2 — Phase 3 evidence and handoff

**Recorded:** December 2, 2026. **Owner:** Azmain (`azmainj26`).

## Scope and revision

[Issue #22](https://github.com/Robayth-Dhrubo/Orbit/issues/22) assigns Azmain the data/migrations, deployment/observability and how-to-run report sections, plus his own AI examples. [Issue #23](https://github.com/Robayth-Dhrubo/Orbit/issues/23) assigns the database/email infrastructure implementation. No additional application feature is assigned to Member 2 after #23.

The implementation is [PR #32](https://github.com/Robayth-Dhrubo/Orbit/pull/32), head `2ac7311e88de89fdbdbd27527ec4ed2980bd1257`, based on main `3396cb32bc48bc74f7cbdd1dc4322808dd526a78`. When checked, the PR was open, CI passed and Robayth was the requested reviewer. Review/merge is separate from these results.

## Checks actually observed

| Check | Result and scope | Evidence |
| --- | --- | --- |
| Published Task #23 API checks | **75 tests passed; 0 failed; 0 skipped.** TypeScript and OpenAPI checks also passed separately. | [CI `phase2` job](https://github.com/Robayth-Dhrubo/Orbit/actions/runs/46911714668/job/143568636622). |
| Booking races | Two separate 20-request runs; each recorded 1 HTTP 201, 19 HTTP 409, no transport errors and exactly 1 confirmed appointment. | Same CI job. |
| Real Docker startup | `db`, `api` and Mailpit built/started; Mailpit inbox responded. | [CI `compose-smoke` job](https://github.com/Robayth-Dhrubo/Orbit/actions/runs/46911714668/job/143568637545). |
| Docker persistence | A real booking and saved idempotency response survived API restart and then PostgreSQL restart. | Same Compose job and [verification script](../../scripts/verify-compose.mjs). |
| Earlier native Task #23 checks | 75 tests passed, with separate type/OpenAPI checks and two races. | [Structured evidence](evidence/member2-phase3-checks.json). |
| Earlier combined backend check | 96 tests passed, separate type/OpenAPI checks and two races, with tutor and email changes combined in a temporary checkout. | Structured evidence and source revisions below. |
| Real SMTP integration | Eight native checks passed: readiness/inbox, delivery, Mailpit outage, recovery, idempotent replay, tutor cancellation/reuse, database outage and database restart persistence. | Structured evidence; native processes, not four Docker containers. |

The native environment used Node.js 22.23.5, PostgreSQL 17.7 and Mailpit 1.34.1. Its tests used `node --import tsx` because the `tsx` CLI needed a Unix socket unavailable in that environment. GitHub CI subsequently ran the normal `npm run test:phase2` command. These are assistant-run and CI-run results; they are not presented as tests Azmain personally executed on his Mac.

The three-service Compose result does not establish full email-worker container behavior. Verify the four-service stack and frontend on the team's actual merged revision before tagging `final`. PR #32's earlier description still says Docker/CI are pending; the later Actions results linked here supersede that historical status.

## Teammate integration and ownership

The temporary backend check used:

| Contributor / PR | Exact source revision | Integration boundary |
| --- | --- | --- |
| Azmain / #32 | `2ac7311e88de89fdbdbd27527ec4ed2980bd1257` | Schema, readiness, tests, Compose and configuration. |
| Robayth / #27 | `8df913e5490ae95f962a4012fd2348e725d3b26b` | Tutor API and optional response fields. |
| Robayth / #28 | `da8cbd2856ce29458adb0df7c666114af42cfbc2` | Tutor slot editing/cancellation; includes #27. |
| Yousef / #31 | `1c14e8ce931521bd75f1036a530734a0e192c9eb` | Transactional outbox insertion, SMTP worker and retry handling. |

Task #23 was tested as local file changes before Azmain created its final commits; those nine files match the PR head. Three existing conflicts between the tutor and email branches were resolved only in the temporary integration copy: keep both new test suites in `package.json`; retain both the slot cancellation flag and cancellation update result in the appointment repository; retain the cancelled-slot check and outbox insertion inside the booking transaction. These teammate merge resolutions are not part of Azmain's application-code PR. Robayth must review the actual combined merge.

Mehjabin owns the frontend and slides under [Issue #26](https://github.com/Robayth-Dhrubo/Orbit/issues/26). The native backend tests did not certify the final frontend. Robayth owns final README/PDF assembly, integration and the `final` tag under [Issue #25](https://github.com/Robayth-Dhrubo/Orbit/issues/25).

## Contribution paragraph for Robayth

Azmain was responsible for the PostgreSQL/data layer and deployment setup. Building on the Phase 2 schema, migrations, repositories and readiness/persistence work, his Phase 3 contribution adds migration 003 for cancelled availability and the notification outbox; corresponding database/readiness tests; production-mode API/worker configuration; pinned Mailpit and worker services; email environment examples; CI inbox verification; and Docker setup instructions. He also supplied the data/migrations, deployment/observability and how-to-run report sections and validation evidence. The Phase 3 AI collaboration log now contains three representative examples in `docs/ai-collaboration.md`: Migration 003, Docker configuration and local deployment troubleshooting, and persistence/readiness verification. Implementation, tests and documentation were prepared with ChatGPT assistance. Azmain applied the files, committed/published PR #32 under his account and requested review. Yousef retains credit for booking/concurrency and notification processing, Robayth for authentication/tutor API and release integration, and Mehjabin for the core interface/frontend and slides. The student's explanation and live-change preparation remain individual responsibilities.

## Final infrastructure handoff (Issue #34) — December 3, 2026

The source and documentation review was performed against PR #32 (`phase3/task-1-database-email`) and PR #33 (`phase3/member2-report`), not an already merged final release. GitHub Actions for PR #32's published head passed. The two PRs still require Robayth's review and integration; no new application changes are required by this handoff. Railway ownership was transferred to Robayth under [Issue #37](https://github.com/Robayth-Dhrubo/Orbit/issues/37).

- Migrations: `001_initial.sql` creates the core schema, `002_booking_payload_bounds.sql` enforces topic/notes bounds, and `003_phase3_notifications.sql` adds cancelled-slot tracking, the active-slot exclusion constraint, and the outbox with its pending-message index. The migration runner applies pending files in order under an advisory transaction lock and rejects changed applied checksums.
- Local configuration: preserve the existing `postgres_data` volume and matching `POSTGRES_PASSWORD`; use a private `JWT_SECRET`. Compose supplies `DATABASE_URL` to both API and worker, and the worker uses `SMTP_HOST=mailpit`, `SMTP_PORT=1025`, `MAIL_FROM`, `EMAIL_TIMEOUT_MS`, `EMAIL_MAX_ATTEMPTS`, and `WORKER_POLL_MS`. `ORBIT_DB_PORT` and `ORBIT_API_PORT` control host port mappings. `TEST_DATABASE_URL` is for disposable test databases, not production.
- Before the worker is integrated, use `docker compose up --build -d --wait db api mailpit`. Once PR #31 and the other required work are integrated, use `docker compose up --build -d --wait` and verify the four-service stack plus the frontend.
- The optional local demo seed in PR #33 uses `-e NODE_ENV=development` for its one-off container; this is necessary because the seed script refuses production mode. Retain this change when combining the Docker guide edits from PRs #32 and #33. Never seed or reset production data.
- The submitted report and validation evidence identify the tested revisions. They do not claim that the final merged stack or online deployment has been tested. Robayth should keep the limitations at the end of this document in the assembled report.

## Reproduce Member 2's local demonstration

Use a local demo database and the [Docker guide](../setup/docker.md). Commands below run from the repository root. If you changed the API host port, use that port in the URLs.

### 1. Inspect the installed schema

```sh
docker compose exec -T db psql -U orbit -d orbit -c "SELECT version, name FROM schema_migrations ORDER BY version;"
docker compose exec -T db psql -U orbit -d orbit -c "SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'availability_slots'::regclass AND conname = 'availability_slots_no_overlap';"
docker compose exec -T db psql -U orbit -d orbit -c "SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'notification_outbox_due_idx';"
```

Expect migrations 1, 2 and 3. The exclusion predicate must apply only to active slots, and the due-message index only to pending notifications. These read-only queries inspect definitions; database tests verify actual acceptance/rejection of data.

### 2. Prove restart persistence

With the three infrastructure services already running and host Node.js 22+ installed:

```sh
node --env-file=.env scripts/verify-compose.mjs --already-up
```

The script creates fresh local accounts, a slot and a confirmed booking, then checks the appointment and same-key replay after API and database restarts. Expect `PASS: Member 2 Compose/readiness/persistence smoke check`. It adds demo data and restarts local services, so do not run it against a shared deployment.

### 3. Explain liveness versus readiness

```sh
docker compose stop db
curl -i http://127.0.0.1:3000/health
curl -i http://127.0.0.1:3000/ready
docker compose start db
```

While the API remains running, expect `/health` HTTP 200 and `/ready` HTTP 503. Recheck `/ready` after PostgreSQL starts; it should return 200. This check does not test email health.

### 4. Show email failure with Yousef's integrated worker

After the worker is integrated and all four services are running:

1. Run `docker compose stop mailpit` and create a new booking normally.
2. Show that the booking succeeds and the worker remains running: `docker compose ps worker`.
3. Inspect delivery state:

   ```sh
   docker compose logs --tail=40 worker
   docker compose exec -T db psql -U orbit -d orbit -c "SELECT kind, status, attempts, next_attempt_at, sent_at FROM notification_outbox ORDER BY created_at DESC LIMIT 5;"
   ```

4. Run `docker compose start mailpit` while the row is still pending. Allow its scheduled retry, then show the captured email and the row's `sent` status. A row already marked `failed` has exhausted its attempts; restarting Mailpit does not reset it.

### 5. Run automated checks separately from demo data

Use a separate disposable PostgreSQL 17 test database with schema-creation permission and `btree_gist` available. The test scripts do not automatically load the root `.env`:

```sh
npm --prefix apps/api ci
export TEST_DATABASE_URL='postgresql://USER:PASSWORD@127.0.0.1:5432/orbit_test'
npm --prefix apps/api run test:phase2
```

Replace the connection URL with the test database's values. The `--prefix apps/api` part is required when running from the repository root. Stop the local demo normally with `docker compose stop`; no volume deletion is needed.

## Oral defense preparation (personal rehearsal)

Be ready to explain the actual files: `database/migrations/`, `apps/api/src/database/migrate.ts`, `apps/api/src/database/transaction.ts`, `apps/api/src/database/readiness.ts`, `apps/api/src/app.ts`, `apps/api/Dockerfile`, `compose.yaml`, and both environment examples. Explain the primary/foreign keys, the partial unique confirmed-booking index, and the GiST exclusion constraint (`[start, end)` permits adjacent slots). Explain why the outbox is durable in PostgreSQL and why the worker does not depend on Mailpit being healthy. The migration runner uses one transaction and an advisory transaction lock; the repository transaction helper commits or rolls back and releases the connection. `/health` is process liveness, while `/ready` checks database access and required schema objects and returns 503 when not ready.

For a safe live-change rehearsal, use a disposable local checkout and change `WORKER_POLL_MS` in its private `.env` from 2000 to 3000 after the worker is integrated. Recreate only the local worker (`docker compose up -d worker`) and explain why this changes the delay between checks without changing the database schema or booking transaction. Restore the old value and recreate the worker again. Do not commit secrets or rehearse against shared/production infrastructure. This is a proposed exercise, not a claim that the student has performed it or completed the oral defense.

## Limits to retain in the final report

- This is local container deployment, not evidence of public hosting, HTTPS or a tested backup/restore procedure.
- `/ready` checks required database objects/history, not every invariant, the worker or SMTP.
- The outbox guarantees durable work when the transaction commits; SMTP can still duplicate delivery after a send-before-status-update crash.
- Mailpit's inbox storage is not persistent here. PostgreSQL's volume persists until it is deliberately removed or its storage fails.
- Routine request/worker logs omit message bodies and credentials, but the API's unexpected-error handler still logs raw error objects.
- These results identify the revisions tested. They do not prove an untested later merge, the final tag or successful individual oral defense.
