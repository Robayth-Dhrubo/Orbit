# ORBIT — AI collaboration log

Records of AI-assisted work on ORBIT, one section per contributor. Each section was written by or for that contributor and describes their own work.

## Robayth — AI collaboration and Phase 2 integration

Date: **2026-11-12**. Repository: `Robayth-Dhrubo/Orbit`. AI assistant: OpenAI Codex. Authorized task: finish Phase 2 authentication, API documentation and integration; review teammate branches; run the complete milestone checks; merge only verified work while preserving the architecture and assignment scope.

### Contributions retained

| Contributor | Source branch / PR | Responsibility |
|---|---|---|
| Yousef | `feature/5-atomic-booking`, PR #9 | Atomic booking/cancellation, idempotency, locking and race tests |
| Azmain | `feature/8-postgresql-data-layer`, PR #10 | PostgreSQL schema, migrations, repositories and seed/setup; builds on #9 |
| Mehjabin | `feature/core-booking-api`, PR #11 | Core routes/controllers, domain services and unit/HTTP tests |
| Robayth, with Codex assistance | `6-authentication`, `integration/phase2-20261112` | Authentication, authorization, contract, adapters, complete verification and documentation |

At the start of this continuation, the Desktop checkout's integration branch already contained Yousef's, Azmain's and Mehjabin's source history through commits `d2c6b08` and `0ea2149`. Robayth's `6-authentication` branch held an integration package under a nested directory rather than a standalone runnable service. A separate older worktree contained unfinished edits. Both were inspected as sources; the older worktree's uncommitted work was preserved.

The active integration work used a local clone inside the task workspace. No teammate author identity was substituted and no history was rewritten. During the initial preparation, teammate branches were retained. The user subsequently requested cleanup of current `main` and deletion of completed old branches after verification; the final execution record distinguishes branch deletion from source-history preservation.

### Earlier ChatGPT package preparation

Before this continuation, Robayth asked ChatGPT to inspect issues #5–#8 and PRs #9–#11 and prepare the assigned authentication, authorization, OpenAPI and demo work. That assistant produced an integration overlay, TypeScript JWT routes/middleware, an application entry point, adapters, a contract and authentication tests. The package was prepared without direct GitHub write access and was only syntax-checked; it was not proof of a working integrated database service.

The overlay copied the original `backend/src` modules into `apps/api/src/team-api`, connected their time fields to the PostgreSQL repositories, and kept Yousef's transaction-safe booking/cancellation paths. It used bcrypt and one-hour HS256 JWTs with issuer/audience validation, a current database role check and trusted request identity. Its separate AI collaboration record has been consolidated here so the original assistance and verification limits remain documented.

### Assistance and corrections

Codex inspected repository history, live issues #4–8, source modules, test coverage and earlier integration material. Parallel reviews examined authentication/contract, domain/data behavior, and documentation/requirements. The work addressed:

- password hashing, credential validation, JWT issuance/verification and current database identity/role checks;
- the connection between core controllers/services and concrete repositories/atomic operations;
- missing runnable scripts and documentation, and duplicated core code that could diverge;
- a published OpenAPI contract aligned with actual responses and meaningful contract checks;
- migrations, repeatable setup/seed/reset, database constraints, persistence and concurrency verification;
- a complete test command, continuous integration checks and a reproducible presentation procedure.

After current `main` incorporated the earlier integration and nested package, the user requested a controlled cleanup. The final layout retains one runnable package under `apps/api`: the reviewed core modules in `src/team-api`, original core tests in `test/core`, one lockfile and one complete check command. Redundant `backend/`, `ORBIT-Phase2-Integration/`, the obsolete package-application guide, and the duplicate integration workflow were removed. These changes consolidate the same layered design rather than replacing it.

The prior documentation described planned architecture and pending module integration. It was replaced with current setup instructions and an explicit separation between Phase 2 and final-project scope. The earlier demo used `accessToken`; the current auth response uses `token`, so the instructions were corrected. The current `/docs` page is an offline contract viewer; the demo uses HTTP commands rather than assuming an interactive Swagger console.

The operative requirement source for this run was the repository issues. No original instructor handout was present in the inspected ORBIT directories. Foreign-service email/outbox, frontend, full deployment and final-report work are not represented as completed by the backend milestone.

AI-generated changes were reviewed and exercised where recorded. This log does not itself certify passing tests or a delivered classroom presentation. Every teammate remains responsible for understanding and explaining the submitted code.

### Robayth — Phase 3 learning, project management, and hardening (December 2026)

In Phase 3, I used AI assistants (ChatGPT, Codex, and GitHub Copilot) mainly as a learning partner, code reviewer, and project-management helper rather than letting them blindly generate code for me. Whenever I was unsure about a design choice—such as backward-compatible OpenAPI evolution, PostgreSQL row locking, or SMTP failure semantics—I asked AI to explain the trade-offs and point out edge cases, then tested and decided what actually belonged in ORBIT.

#### 1. Project management and scoping GitHub issues (#22, #25, #27, #28, #37)
- **How I used AI:** With four teammates working on migrations, the email worker, tutor slot APIs, and the React UI at the same time, I used AI to help break the Phase 3 rubric into clear GitHub issues, acceptance criteria, dependency order, and PR review checklists so our branches would integrate cleanly.
- **What I changed and why:** Early issue drafts tried to mix database migrations, email sending, and UI tasks into overlapping issues and treated Railway cloud hosting as mandatory. I split the work along strict layer boundaries (Azmain on Migration 003 and Compose, Yousef on the outbox worker, Mehjabin on the frontend, and myself on auth, tutor endpoints, integration, and release), and explicitly marked Railway as an optional bonus so billing limits would not risk the core Docker submission.

#### 2. Learning backward-compatible contract design (`0.2.0` → `0.3.0`) and tutor slot locking
- **How I used AI:** Before adding `GET /tutors/me/appointments`, `PATCH /tutors/{tutorId}/slots/{slotId}`, and `DELETE /tutors/{tutorId}/slots/{slotId}`, I talked through OpenAPI compatibility rules and concurrency hazards with AI to understand how a tutor cancelling a slot could race against a student booking that same slot.
- **What I verified and adjusted:** Instead of relying on route-level checks or separate queries, I made sure role and profile ownership checks stay inside `team-api/services/tutors.service.ts` while `tutors/service.ts` acquires the exact same `SELECT ... FOR UPDATE` row lock that Yousef's booking service uses. I kept `user.tutorProfileId` and appointment `startTime`/`endTime`/`tutorDisplayName` strictly optional so `0.2.0` clients keep working, and verified everything with HTTP contract tests and a 20-round book-vs-cancel race test.

#### 3. Catching subtle layering and data-integrity edge cases during final review
- **How I used AI:** Before code freeze, I walked through the codebase and course rubric with AI to audit where our implementation still had small gaps or architectural rough edges.
- **What I changed and why:** The review highlighted three concrete improvements I wanted to understand and fix properly: (1) extracting validation, bcrypt, JWT verification, and DB role checks out of `auth/auth.ts` into a dedicated `auth/service.ts` so HTTP handlers only translate requests/responses; (2) adding Migration `004_preserve_appointment_slot_times.sql` so a student's cancelled appointment history keeps its originally booked window even if the tutor later reschedules that unbooked slot; and (3) re-checking a rescheduled slot's proposed `startTime` against PostgreSQL's `clock_timestamp()` after acquiring the slot lock, plus sanitizing `500` error logs into structured JSON without dumping raw error objects.

#### 4. Operator recovery for permanently failed emails and honest SMTP limits
- **How I used AI:** I asked AI to help me evaluate whether marking an outbox row `failed` after 6 attempts was enough for the specification's "defined action when the foreign call ultimately fails" requirement, and how SMTP retries behave under crash scenarios.
- **What I built and why:** Learning why standard SMTP can only provide *at-least-once* delivery (if a worker crashes between SMTP acceptance and `markSent`) made me document that limitation honestly instead of claiming exactly-once delivery. I added `listFailedNotifications`, `requeueFailedNotification`, and the `npm run emails:recover` operator CLI (`--list` / `--requeue <id>`), which resets a failed row in place so its UUID—and therefore its original `Message-ID: <id@orbit.local>`—is preserved, backed by a regression test in `test/notifications.test.ts` and expanded GitHub Actions CI covering both the frontend build and four-container worker delivery.

## Azmain — AI Collaboration Record (Phase 2 and Phase 3)

For both Phase 2 and Phase 3 of ORBIT, I worked with ChatGPT to develop, review, test, and document my assigned parts of the project. My main responsibilities involved the PostgreSQL database, migrations, repositories, transaction support, and deployment configuration.

I used AI mainly to assist with implementation, troubleshooting, and reviewing code. I was involved in understanding the requirements, deciding what needed to be included, reviewing the results, working with the GitHub branches, performing local tests, and making sure my work could be integrated with the rest of the team.

### Phase 2 — PostgreSQL Database and Repositories (Issue #8)

#### 1. Database Schema and Design

**AI assistance:** ChatGPT helped prepare the initial SQL migration and the database constraints for users, tutors, availability slots, appointments, and idempotency records. It also explained how primary keys, foreign keys, and constraints would work together.

**My involvement and changes:** I worked through the database requirements and checked that the proposed structure matched our project. An important decision was to prevent overlapping tutor availability using a PostgreSQL exclusion constraint instead of only checking whether two slots started at the same time. We also kept the database work within the Phase 2 requirements and left the email notification tables for Phase 3.

#### 2. Repository Functions and Transactions

**AI assistance:** ChatGPT helped prepare repository functions for users, tutors, availability slots, appointments, and idempotency records. It also assisted with the shared transaction helper and row-locking support.

**My involvement and changes:** I focused on making sure the database layer followed the project's existing structure rather than creating a separate implementation. We kept SQL operations in repositories and made the transaction helper reusable by the booking service. I also worked on understanding why transactions, rollback handling, and row locking were necessary to prevent inconsistent bookings.

#### 3. Seed Data and Database Safety

**AI assistance:** ChatGPT helped prepare the seed and reset scripts, including hashed passwords and repeatable demo data. During review, a problem was identified in the initial reset logic because it could remove a reserved slot before confirming its ownership.

**My involvement and changes:** I continued with the safer approach, where ownership is checked before deleting any existing records. The corrected design also uses a transaction so that an unsuccessful reset does not leave the database partially changed. This was important because our demonstration needed to be repeatable without accidentally affecting unrelated records.

#### 4. Testing and Team Integration

**AI assistance:** ChatGPT helped prepare database tests covering constraints, transactions, overlapping availability, ownership, and persistence. It also helped adjust the booking tests to use the actual database migration instead of separate copied table definitions.

**My involvement and changes:** I worked through the testing and integration requirements, prepared my changes for GitHub, and submitted my PostgreSQL work for team review through PR #10. I also coordinated the database responsibilities with the booking and API work assigned to the other members. Some initial checks were AI-assisted, so I treated full team integration as a separate verification step rather than assuming everything had already been tested.

### Phase 3 — Database Migration and Deployment (Issue #23)

#### 1. Migration 003 and Notification Outbox

**Task given to ChatGPT (paraphrased):** Review Issue #23 and prepare the next database migration and database tests for cancelled availability and the notification outbox, without rewriting existing migrations or implementing the email worker.

**AI assistance:** ChatGPT helped prepare Migration 003, which added `cancelled_at` to availability slots, updated the overlapping-slot constraint, and created the `notification_outbox` table. It also helped prepare the corresponding database tests.

**My involvement and changes:** I reviewed the requirements and kept the implementation focused on my assigned database responsibilities. We preserved Migrations 001 and 002 because they were already part of the existing database history. I also made sure the migration supported the email worker without duplicating Yousef's responsibility for actually sending notifications. I applied the implementation to my branch and submitted it through PR #32.

#### 2. Docker Configuration and Local Deployment

**Task given to ChatGPT (paraphrased):** Configure the Phase 3 Docker services and help diagnose why PostgreSQL rejected the API connection during local startup, while preserving the existing database volume.

**AI assistance:** ChatGPT helped prepare the Docker configuration, environment settings, and deployment instructions. During local testing, it also helped diagnose a PostgreSQL authentication error.

**My involvement and changes:** I ran the Docker commands myself and investigated the error with ChatGPT. We found that the existing PostgreSQL volume was using a different password from the newly created `.env` file. I updated the database user's password instead of deleting the volume, because preserving the existing data was the safer solution.

After correcting the configuration, I successfully started PostgreSQL, the API, and Mailpit. I kept the email worker out of this particular local test because its implementation was still on Yousef's separate branch.

#### 3. Testing, Verification, and Debugging

**Task given to ChatGPT (paraphrased):** Guide the local Docker smoke test, verify booking and idempotency persistence across API and PostgreSQL restarts, and distinguish infrastructure checks from full worker integration testing.

**AI assistance:** ChatGPT guided me through checking the Docker configuration, API readiness, booking persistence, idempotency, and Mailpit. It also helped me interpret the errors and successful test results.

**My involvement and changes:** I personally ran the verification script twice on my Mac. Both runs passed and confirmed that bookings and idempotency records remained saved after restarting the API and PostgreSQL containers.

I also checked the Mailpit interface and confirmed that it returned HTTP 200. These tests helped me verify my database and deployment work locally. The complete email notification workflow still required the integration of Yousef's worker. The three-service test was therefore reported as a database/infrastructure check, not as proof of email delivery through the final four-service Compose stack.


### Overall Reflection

Using ChatGPT helped me complete technical tasks more efficiently, especially when working with PostgreSQL, Docker, database constraints, and testing.

My involvement included interpreting the assignment requirements, deciding what changes were needed, working with the project branches, reviewing proposed solutions, resolving local setup problems, running verification tests, and revising the documentation.

ChatGPT assisted with generating implementation code, preparing tests and suggesting fixes. I then worked with those outputs through the project's GitHub, testing, and documentation process.


### Historical Phase 2 implementation record (retained for context)

The following earlier notes are retained to preserve the original implementation history; they are not additional Phase 3 examples.

#### Scope and existing work

The baseline is Yousef's PR #9, commit
`809d04de84fbb1814ef6aa82cc3f9054d64bb1fb`. Its booking/cancellation service,
router, race script, and original tests remain Yousef's contribution. This task
adds the migration, user/tutor repositories, owner-scoped appointment reads,
shared database setup, demo seed/reset commands, and database acceptance tests.
The existing transaction helper was extracted into a shared module with a
compatibility re-export. The booking fixture now uses the real migration.

#### Representative AI collaboration

1. Fit the data layer to the existing booking implementation

Request: implement the PostgreSQL work assigned in #8 and keep it compatible
with the connected teammates' work.

AI output: an initial migration, typed repository functions, and a migration
runner. The implementation was compared with the existing booking SQL and
fixture to preserve UUIDs, timestamp types, the idempotency tuple, and the exact
`one_confirmed_appointment_per_slot` index name used by conflict handling.

Correction/decision: the broader proposal includes outbox data and multiple
migrations, but issue #8 explicitly excludes those final-phase additions.
This implementation contains only the initial Phase 2 migration. Overlap safety
uses a database exclusion constraint rather than a unique start time.

2. Review the repeatable demo reset

Request: create Student A, Student B, a tutor, two future slots, and 20 race
accounts, with hashed passwords and a repeatable seed/reset sequence.

Initial AI output: a targeted reset deleted known demo slot IDs and checked slot
ownership afterward. Review found that a reserved ID already owned by another
tutor could therefore be removed before the check.

Correction: lock existing reserved slot rows and validate their tutor before any
deletion, inside the same transaction. A regression test checks rejection,
rollback, and preservation of the unrelated slot, booking, and retry record.
Normal seeding preserves bookings; explicit reset removes only fixture-owned
work. Each account receives its own salted bcrypt hash.

3. Test the migration that teammates will actually use

Request: verify the database invariants and compatibility with Yousef's booking
work using PostgreSQL, including rollback, locking, ownership, and repeatable setup.

AI output: isolated-schema database tests and extensions to the existing booking
workflow. Review replaced the booking fixture's copied table definitions with
the actual migration, so the existing booking suite and 20-request races test
the real schema too. Tests reopen application connections to check persistence
and verify owner scoping and overlapping intervals with different start times.

Validation status must be taken from the latest CI run for this branch. A
TypeScript pass alone is not evidence that PostgreSQL behavior passed. Test JWTs
in the booking harness are not Robayth's production authentication integration.

## Mehjabin Rahman Mowrin — AI Collaboration Log

1. REST API Implementation
- Prompt: Help implementing six REST API endpoints using Express and TypeScript.
- AI Assistance: Suggested routes, controllers, validation, and error handling.
- Changes: Adapted the idea to implement the code into the existing architecture and integrated authentication and database components.
- Verification: The functionality was evaluated through the team's API and integration testing workflow.

2. Concurrency and Booking Conflicts
-Prompt: How to prevent double-booking during simultaneous requests?
- AI Assistance: Explained the idea of PostgreSQL locking, unique constraints, and conflict handling.
- Changes: Applied the guidance to understand backend concurrency requirements.
- Verification: The recorded concurrency test produced one successful booking and nineteen rejected requests from twenty simultaneous booking attempts. I also tested a booking conflict using two student sessions.

3. Feature Selection and Planning
- Prompt: Suggest suitable features for the ORBIT Tutor Appointment Booking System that would improve usability and remain achievable within the project's scope.
- AI Assistance: Recommended tutor search, filtering, sorting, appointment statistics, and tutor management.
- Changes: Reviewed the suggested features and implemented tutor search, availability filtering, sorting, appointment statistics, and tutor management interface improvements using React and TypeScript.
- Verification: Manually tested new features and confirmed existing booking functionality remained operational.


#### Original team integration handoff

- Robayth: wire credential lookup/bcrypt comparison into authentication and align
  the published API/error contract; incorporate tested setup instructions.
- Mehjabin: use the tutor/slot and appointment repositories in the real routes.
- Yousef: review compatibility and rerun the race through the combined team API.
- Azmain: review these files and the explanation, and record the verified branch
  and tests accurately in the contribution statement.

## Yousef Bisharah (Phase 3)

1. I asked Codex to test two workers picking up the same email. It used `Promise.withResolvers()`, which our TypeScript setup rejected. Codex switched to regular promises so the test could hold the first worker in place and check that the second one skipped the email.

2. I asked Codex to test what happens if the worker stops mid-send. The test failed because Node returned an extra `undefined` with the acknowledgement. Codex changed the assertion to check the message itself. The rerun showed that the worker saved the retry before exiting.

3. I asked Codex to test the email feature while the migration was pending. It passed locally with a temporary schema, but CI failed because `cancelled_at` was missing. We kept the temporary schema out of the PR and documented which migration it needed.
