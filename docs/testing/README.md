# Testing and evaluation

This maintained category contains the proposed verification strategy, test cases, evaluation plans, and requirement traceability. Plans and traceability describe intended evidence; they do not establish that tests ran or passed.

Browser suites live under `tests/e2e/`. Backend HTTP and database suites live under `apps/api/test/jest/<feature>/`. Backend unit tests stay beside the services they exercise.

## Running the staff-session browser test

From the project root, run `pnpm install` and `pnpm exec playwright install --only-shell chromium` on first setup. Use a migrated development database, generate the Prisma client, and start PostgreSQL and Redis as described in the [project setup](../../README.md).

Run `pnpm test:e2e`. Playwright starts and stops Vite on localhost:4173 and the API on localhost:4200. The test creates a temporary staff account and uses the web API client from a real Chromium page to sign in, read the profile, sign out, and confirm that profile access is denied. Teardown removes the account and its session records. The test covers browser cookie behavior; the login form can be exercised once it is implemented.

## Classroom Management Playwright API tests

From the project root, use the local development or test PostgreSQL database and Redis configured for the API. Run the project setup, Prisma generation, migrations and development seed first. The fixture requires an active `TCH` role. Port 4210 must be free. The suite starts its own Nest instance with development Swagger enabled and temporary signing keys. It uses Playwright's HTTP request context, so these tests can run without Vite or a browser installation.

```sh
pnpm test:api
pnpm exec playwright show-report playwright-report/classroom-api
```

The HTML report is generated locally at `playwright-report/classroom-api/index.html`. Each test provisions two teachers, one granted test scope, an active profile with a version, and a second profile without a version. Teardown removes the fixture users, sessions, classrooms, scope, profiles and versions. The QA run does not provision a permanent profile for manual Swagger sessions.

### Verification on 12 December 2026

**9 passed, 0 failed, 0 skipped** against the local Nest API with PostgreSQL and Redis. The suite is in [classroom-management.spec.ts](../../tests/api/classroom-management.spec.ts).

| Swagger step | Verified through HTTP |
| --- | --- |
| 1. Authentication | Valid teacher profile and role, protected access and refresh cookies, invalid password, anonymous access denied. |
| 2. Options | The owner can list the granted scope. Another teacher cannot list or use it. The versioned profile appears and the versionless profile is excluded. |
| 3. Create | Creation returns 201 both with and without a profile. A fresh GET confirms the initial states and profile selection. Capacities 1 and 150 succeed. Capacities 0 and 151 and unknown or unversioned profiles are rejected without creating a classroom. |
| 4. List | The owner sees the classroom without the raw join code or its hash. A second teacher sees an empty list. |
| 5. Details | The owner can read details. A missing ID and a different teacher's classroom produce the same 404. Anonymous access returns 401, and the second teacher cannot edit or cancel the classroom. |
| 6. Edit | The five documented editable fields persist across a fresh GET. A PATCH containing `scopeId`, an invalid capacity, or an empty body returns 400. |
| 7. Cancel | DELETE returns 204 with an empty body. A fresh GET shows ENDED and its timestamp. A guest using the original code gets 409 CLASS_ENDED, the classroom has zero participants, and its scope becomes available again. |

**Findings and limits.** Swagger previously omitted `additionalProperties: false` from the PATCH request schema even though the API rejected unknown fields. The schema now states the runtime rule and is checked by the suite. The temporary versioned profile resolves the automated test-data blocker. Selecting a profile at creation does not apply a network policy. Adapter enforcement, per-scope policy approval, and restoration require separate verification. The join URL matched the configured non-loopback web origin and original join code. Opening that URL from a second device on the deployed LAN still requires a reachable host, DNS or IP configuration, and a device test.

## Recommended reading order

- [Testing strategy](testing-strategy.md)
- [Test catalogue](test-catalogue.md)
- [Performance evaluation](performance-evaluation.md)
- [Security testing](security-testing.md)
- [User acceptance testing](user-acceptance-testing.md)
- [Requirements traceability](traceability.md)

Start with the strategy, then the relevant test/evaluation plan and catalogue. Use traceability to connect requirements to planned checks. Record execution results only when supported by actual evidence.

## API PostgreSQL e2e isolation

Every API Jest e2e suite (`pnpm --filter @classroomcast/api test:e2e`) runs in its own disposable PostgreSQL schema, never in the configured `public` schema. The Jest global setup reads `DATABASE_URL` (or `apps/api/.env`), refuses non-local hosts, and chooses a unique `cc_e2e_<run>_` prefix. Before each test file loads, it creates `cc_e2e_<run>_<file>` and applies the repository migrations with the repository Prisma CLI. The global teardown drops only that run's schemas, one per transaction. Concurrent runs and parallel workers do not share tables. The database user needs permission to create and drop schemas. If a run is killed before teardown, its `cc_e2e_*` schemas remain; drop them by their exact run prefix once no run is using them. The Playwright browser suites under `tests/e2e/` are not covered: they start the API against the configured database.

## Policy PostgreSQL integration tests

The policy lease and enforcement integration suites create a separate PostgreSQL schema for each test, apply the repository migrations to that schema, verify the final lease and ownership state, and remove only that disposable schema. They use a fake AdGuard adapter and do not modify AdGuard Home. Supply `DATABASE_URL` for an authorized local development or test database; the database user needs permission to create and drop schemas. The suites reject non-local database hosts and require `POLICY_E2E_ALLOW_SCHEMA_DDL=1` explicitly.

From `apps/api`, run:

```sh
POLICY_E2E_ALLOW_SCHEMA_DDL=1 pnpm test:e2e --runInBand --runTestsByPath test/jest/policy/policy-lease-snapshots.e2e-spec.ts test/jest/policy/policy-enforcement.e2e-spec.ts
```

An unresolved target is checked before its isolated schema is removed; the tests never clear ownership in a shared schema. These checks do not establish live AdGuard or LAN client behavior.

### Affected-client probe (T16.82 Phase 2)

- `src/adapters/adguard/client-probe-correlation.spec.ts` — query-log correlation of a probe hostname against the lease's applied block rules, and the device result table.
- `src/modules/policy-enforcement/affected-client-probe.service.spec.ts` — round selection (at most 10 devices), one challenge and one report per device, expiry, lease changes, and that no policy record is written.
- `src/modules/realtime/realtime.server.spec.ts` — probe requests reach only the selected guests' sockets.
- `test/jest/policy/affected-client-probe-fake-adguard.e2e-spec.ts` — full app with PostgreSQL, Redis and the fake AdGuard: a real APPLY, a probe from an admitted guest, confirmation from the query log, unchanged lease, operation, ownership and audit records, then RESTORE; bypass, opened-on-device, not-blocked, filter-list, ambiguous and unavailable outcomes; access control for unselected, pending, removed and staff callers; and the one-round limit.
- `apps/web/src/features/guest/policy-probe.test.ts` — the guest browser fetches only the server's probe address, without cookies or navigation, and reports silently.

```bash
POLICY_E2E_ALLOW_SCHEMA_DDL=1 pnpm test:e2e --runInBand --runTestsByPath test/jest/policy/affected-client-probe-fake-adguard.e2e-spec.ts
```

The fake AdGuard records one query-log entry per probe query; these tests do not show how a real phone or laptop resolves the probe hostname on the classroom network.

### D04 restricted Start (teacher APPLY, verification, opening gate)

- `test/jest/policy/classroom-teacher-start.e2e-spec.ts` — the restricted Start orchestration: S6 authorization and ownership (including changes after the pre-check), the pinned and approved profile, unverifiable profiles, the server-generated operation ID, APPLY failure, verification failure, uncertain outcome, opening refused after verification, Cancel before opening and during APPLY, concurrent Starts, Start racing Cancel, restore failures, the derived restriction status, and the controller with approval simulated (realtime room refresh). The API Start itself still refuses restricted classes.
- `test/jest/policy/classroom-opening-gate.e2e-spec.ts` — the opening gate and the guards that keep an `OPEN` class's restrictions (manual RESTORE, restoring RECONCILE, recovery), lease expiry.
- `test/jest/policy/affected-client-probe-fake-adguard.e2e-spec.ts`, test 33 — a probe round on a class opened through Start.

```bash
POLICY_E2E_ALLOW_SCHEMA_DDL=1 pnpm test:e2e --runInBand --runTestsByPath test/jest/policy/classroom-teacher-start.e2e-spec.ts test/jest/policy/classroom-opening-gate.e2e-spec.ts
```

The live check on a test LAN is the [D04 LAN acceptance procedure](d04-teacher-start-lan-test.md) (prepared, not run).

## Guest playback (T13.83)

Use the browser prerequisites above and start LiveKit. The API needs the matching LiveKit URL and signing credentials. These tests use a browser on the same computer, so `LIVEKIT_NODE_IP=127.0.0.1` in `infrastructure/docker/.env` is enough. A passing HTTP health check alone does not verify WebRTC connectivity.

Run from the repository root.

```sh
TEST_LIVEKIT=1 pnpm test:e2e --workers=1 --grep T13.83
```

This opt-in test uses a synthetic screen and audio track, a teacher account and a separate guest browser at 390 px. It opens a classroom and sets broadcast states through test fixtures. The guest joins through the API, receives teacher approval, opens the lesson and plays the stream through the production guest player. The test checks video frames, audio controls, pause, resume and the disconnected participant record after leaving. It does not exercise the OS screen picker or a second physical device.
