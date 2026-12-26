# ClassroomCast API module map

The API runs in one Nest application. [main.ts](../../apps/api/src/main.ts) owns HTTP bootstrap and shutdown hooks. [AppModule](../../apps/api/src/app.module.ts) composes feature modules. The Prisma schema, migrations and shared wire types remain in their existing locations.

## Dependencies

Arrows show direct feature dependencies. Shared infrastructure imports are listed below to keep the diagram readable.

```mermaid
flowchart TD
  App --> Health & Auth & Classroom & Admission & Broadcast & Realtime & Participants
  Health --> LiveKit
  Classroom --> ClassroomCode & Auth & Broadcast & Realtime & NetworkScopes & RestrictionProfiles
  Admission --> AdmissionCore & Auth & Participants & Realtime & LiveKit
  AdmissionCore --> ClassroomCode & Participants
  Realtime --> Auth & Participants & AdmissionCore
  Broadcast --> Auth & Participants & LiveKit & Realtime
  Broadcast -.-> Audit[Audit helper]
```

- ConfigurationModule validates the environment once and exports Nest configuration explicitly. SecurityModule registers the staff JWT configuration once and shares origin checks and security events. Auth owns staff login, role checks, teacher identity and session cleanup.
- DatabaseModule owns Prisma and Redis. Each application has one of each, one RealtimeServer and one StaffSessionCleanupService. The [lifecycle test](../../apps/api/test/jest/architecture/module-lifecycle.e2e-spec.ts) checks startup, initial cleanup and shutdown.
- ParticipantsModule registers the participant cookie middleware on all routes and owns the admitted guest guard. Controllers retain their guard order.
- AdmissionCoreModule exposes admission services to HTTP and realtime. The HTTP controllers can publish events without making realtime depend on the controllers. ClassroomCodeModule similarly isolates code checks from classroom orchestration.
- Classroom owns the existing HTTP routes, transactions and capacity rules. NetworkScopes supplies the teacher grant filter. RestrictionProfiles validates selections on the caller's transaction. Admission owns seat allocation and the teacher's participant reads, removal and blocking; removal asks LiveKit to disconnect the student.
- Broadcast owns media authorization, locking, streaming and closure. The audit helper uses the caller's transaction. LiveKit room operations, token issuance and health probes live under adapters. Health aggregates dependency status.
- Broadcast state notices go to the classroom's admitted-guest room and its owner's staff room. Staff session, role, and ownership are checked before delivery; clients reconcile notices with API state.
- Future feature directories are omitted until they own code. AdGuard remains outside this API.

## Migration inventory

Paths are relative to `apps/api`. Previously the source root contained health, database and security services alongside the entry points. Feature code lived in auth, classroom, media and realtime, with production checks under config.

### File moves

| Previous path                                                   | Current path                                                    |
| --------------------------------------------------------------- | --------------------------------------------------------------- |
| `src/modules/media/livekit-room.service.spec.ts`                | `src/adapters/livekit/livekit-room.service.spec.ts`             |
| `src/modules/media/livekit-room.service.ts`                     | `src/adapters/livekit/livekit-room.service.ts`                  |
| `src/modules/media/livekit-token.service.spec.ts`               | `src/adapters/livekit/livekit-token.service.spec.ts`            |
| `src/modules/media/livekit-token.service.ts`                    | `src/adapters/livekit/livekit-token.service.ts`                 |
| `src/config/production-security.spec.ts`                        | `src/common/config/production-security.spec.ts`                 |
| `src/config/production-security.ts`                             | `src/common/config/production-security.ts`                      |
| `src/prisma.service.ts`                                         | `src/common/database/prisma.service.ts`                         |
| `src/redis.service.spec.ts`                                     | `src/common/database/redis.service.spec.ts`                     |
| `src/redis.service.ts`                                          | `src/common/database/redis.service.ts`                          |
| `src/modules/auth/request-origin.guard.spec.ts`                 | `src/common/guards/request-origin.guard.spec.ts`                |
| `src/modules/auth/request-origin.guard.ts`                      | `src/common/guards/request-origin.guard.ts`                     |
| `src/modules/auth/jwt-security.ts`                              | `src/common/security/jwt-security.ts`                           |
| `src/security-events.service.ts`                                | `src/common/security/security-events.service.ts`                |
| `src/modules/classroom/admission-approval.service.ts`           | `src/modules/admission/admission-approval.service.ts`           |
| `src/modules/classroom/join-eligibility.service.ts`             | `src/modules/admission/join-eligibility.service.ts`             |
| `src/modules/classroom/participant-action.controller.ts`        | `src/modules/admission/participant-action.controller.ts`        |
| `src/modules/classroom/pending-request.service.ts`              | `src/modules/admission/pending-request.service.ts`              |
| `src/modules/classroom/seat-allocation.service.ts`              | `src/modules/admission/seat-allocation.service.ts`              |
| `src/modules/classroom/student-admission.controller.ts`         | `src/modules/admission/student-admission.controller.ts`         |
| `src/modules/classroom/student-admission.service.ts`            | `src/modules/admission/student-admission.service.ts`            |
| `src/modules/classroom/student-join.service.ts`                 | `src/modules/admission/student-join.service.ts`                 |
| `src/modules/classroom/classroom-audit.ts`                      | `src/modules/audit/classroom-audit.ts`                          |
| `src/modules/media/teacher-session.guard.spec.ts`               | `src/modules/auth/teacher-session.guard.spec.ts`                |
| `src/modules/media/teacher-session.guard.ts`                    | `src/modules/auth/teacher-session.guard.ts`                     |
| `src/modules/media/broadcast.controller.spec.ts`                | `src/modules/broadcast/broadcast.controller.spec.ts`            |
| `src/modules/media/broadcast.controller.ts`                     | `src/modules/broadcast/broadcast.controller.ts`                 |
| `src/modules/media/broadcast.service.spec.ts`                   | `src/modules/broadcast/broadcast.service.spec.ts`               |
| `src/modules/media/broadcast.service.ts`                        | `src/modules/broadcast/broadcast.service.ts`                    |
| `src/modules/media/media-closure.controller.spec.ts`            | `src/modules/broadcast/media-closure.controller.spec.ts`        |
| `src/modules/media/media-closure.controller.ts`                 | `src/modules/broadcast/media-closure.controller.ts`             |
| `src/modules/media/media-closure.service.spec.ts`               | `src/modules/broadcast/media-closure.service.spec.ts`           |
| `src/modules/media/media-closure.service.ts`                    | `src/modules/broadcast/media-closure.service.ts`                |
| `src/modules/media/media-token.controller.spec.ts`              | `src/modules/broadcast/media-token.controller.spec.ts`          |
| `src/modules/media/media-token.controller.ts`                   | `src/modules/broadcast/media-token.controller.ts`               |
| `src/modules/media/media-token.service.spec.ts`                 | `src/modules/broadcast/media-token.service.spec.ts`             |
| `src/modules/media/media-token.service.ts`                      | `src/modules/broadcast/media-token.service.ts`                  |
| `src/modules/media/student-stream.controller.spec.ts`           | `src/modules/broadcast/student-stream.controller.spec.ts`       |
| `src/modules/media/student-stream.controller.ts`                | `src/modules/broadcast/student-stream.controller.ts`            |
| `src/modules/media/student-stream.service.spec.ts`              | `src/modules/broadcast/student-stream.service.spec.ts`          |
| `src/modules/media/student-stream.service.ts`                   | `src/modules/broadcast/student-stream.service.ts`               |
| `src/modules/media/with-classroom-lock.ts`                      | `src/modules/broadcast/with-classroom-lock.ts`                  |
| `src/app.controller.spec.ts`                                    | `src/modules/health/health.controller.spec.ts`                  |
| `src/app.controller.ts`                                         | `src/modules/health/health.controller.ts`                       |
| `src/health.service.ts`                                         | `src/modules/health/health.service.ts`                          |
| `src/modules/media/admitted-participant.guard.spec.ts`          | `src/modules/participants/admitted-participant.guard.spec.ts`   |
| `src/modules/media/admitted-participant.guard.ts`               | `src/modules/participants/admitted-participant.guard.ts`        |
| `src/modules/classroom/participant-credential.ts`               | `src/modules/participants/participant-credential.ts`            |
| `src/modules/classroom/participant-session.middleware.ts`       | `src/modules/participants/participant-session.middleware.ts`    |
| `src/modules/classroom/participant-session.service.spec.ts`     | `src/modules/participants/participant-session.service.spec.ts`  |
| `src/modules/classroom/participant-session.service.ts`          | `src/modules/participants/participant-session.service.ts`       |
| `test/jest/classroom/classroom-fixtures.ts`                     | `test/fixtures/classroom-fixtures.ts`                           |
| `test/jest/classroom/admission-approval.e2e-spec.ts`            | `test/jest/admission/admission-approval.e2e-spec.ts`            |
| `test/jest/classroom/join-eligibility.e2e-spec.ts`              | `test/jest/admission/join-eligibility.e2e-spec.ts`              |
| `test/jest/classroom/last-seat-race.e2e-spec.ts`                | `test/jest/admission/last-seat-race.e2e-spec.ts`                |
| `test/jest/classroom/participant-action.e2e-spec.ts`            | `test/jest/admission/participant-action.e2e-spec.ts`            |
| `test/jest/classroom/pending-request.e2e-spec.ts`               | `test/jest/admission/pending-request.e2e-spec.ts`               |
| `test/jest/classroom/rejected-and-expired-requests.e2e-spec.ts` | `test/jest/admission/rejected-and-expired-requests.e2e-spec.ts` |
| `test/jest/classroom/seat-allocation.e2e-spec.ts`               | `test/jest/admission/seat-allocation.e2e-spec.ts`               |
| `test/jest/classroom/student-admission.e2e-spec.ts`             | `test/jest/admission/student-admission.e2e-spec.ts`             |
| `test/jest/classroom/student-join.e2e-spec.ts`                  | `test/jest/admission/student-join.e2e-spec.ts`                  |
| `test/jest/media/media-termination.e2e-spec.ts`                 | `test/jest/broadcast/media-termination.e2e-spec.ts`             |
| `test/jest/media/teacher-media-auth.e2e-spec.ts`                | `test/jest/broadcast/teacher-media-auth.e2e-spec.ts`            |

### Added files

- `src/adapters/livekit/livekit-health.service.ts`
- `src/adapters/livekit/livekit.module.ts`
- `src/common/config/configuration.module.ts`
- `src/common/config/env.validation.ts`
- `src/common/database/database.module.ts`
- `src/common/openapi/error-body.ts`
- `src/common/security/security.module.ts`
- `src/modules/admission/admission-core.module.ts`
- `src/modules/admission/admission.module.ts`
- `src/modules/auth/auth.module.ts`
- `src/modules/broadcast/broadcast.module.ts`
- `src/modules/classroom/classroom-code.module.ts`
- `src/modules/classroom/classroom.module.ts`
- `src/modules/health/health.module.ts`
- `src/modules/network-scopes/network-scopes.module.ts`
- `src/modules/network-scopes/network-scopes.service.ts`
- `src/modules/participants/participants.module.ts`
- `src/modules/realtime/realtime.module.ts`
- `src/modules/restriction-profiles/restriction-profiles.module.ts`
- `src/modules/restriction-profiles/restriction-profiles.service.ts`
- `test/jest/architecture/module-lifecycle.e2e-spec.ts`

### Updated in place

- `src/app.module.ts`
- `src/modules/auth/staff-auth.controller.ts`
- `src/modules/auth/staff-auth.guard.ts`
- `src/modules/auth/staff-auth.openapi.ts`
- `src/modules/auth/staff-credentials.service.spec.ts`
- `src/modules/auth/staff-credentials.service.ts`
- `src/modules/auth/staff-role.guard.spec.ts`
- `src/modules/auth/staff-role.guard.ts`
- `src/modules/auth/staff-session-cleanup.service.ts`
- `src/modules/auth/staff-sessions.service.ts`
- `src/modules/classroom/classroom-code.service.ts`
- `src/modules/classroom/classroom-management.controller.ts`
- `src/modules/classroom/classroom-management.service.ts`
- `src/modules/realtime/realtime.server.ts`
- `test/jest/auth/session-persistence.e2e-spec.ts`
- `test/jest/auth/staff-auth.e2e-spec.ts`
- `test/jest/classroom/classroom-code.e2e-spec.ts`
- `test/jest/classroom/classroom-management.e2e-spec.ts`
- `test/jest/health/app.e2e-spec.ts`
- `test/jest/policy/policy-baseline-snapshot.e2e-spec.ts`
- `test/jest/policy/policy-isolated-restore.e2e-spec.ts`
- `test/jest/realtime/socket.e2e-spec.ts`

## Verification on 16 December 2026

Baseline commit `8d08037` and the migrated branch used the same local services. The API build, type check and lint passed before and after. Workspace build, lint, type checks and the API test TypeScript project also passed after migration.

| Suite                           | Baseline passed | Final passed |
| ------------------------------- | --------------: | -----------: |
| Jest unit                       |             164 |          164 |
| Jest integration                |             240 |          241 |
| Playwright API                  |               9 |            9 |
| Playwright browser with LiveKit |              20 |           20 |
| Phase 6                         |               4 |            4 |

The extra integration case checks application lifecycles. Its first version closed Prisma while startup cleanup was running. The test now awaits and checks that job. Both subsequent full integration runs completed without that cleanup error.

The generated OpenAPI documents matched across all 28 paths using the same test builder. A source import scan covered 87 TypeScript files and found no cycles. Each of the 32 explicitly listed providers has one registration.

### Migration sequence

| Batch | Focus                                      | Verification                              |
| ----- | ------------------------------------------ | ----------------------------------------- |
| 1     | Baseline                                   | Suites above                              |
| 2     | Database and environment                   | 6 unit, 25 integration                    |
| 3     | Health                                     | 1 unit, 1 integration                     |
| 4     | Authentication and security                | 18 unit, 57 integration                   |
| 5     | Participant identity and middleware        | 11 unit, 69 integration                   |
| 6     | LiveKit adapter                            | 22 unit, 3 integration                    |
| 7     | Broadcast and audit                        | 70 unit, 16 integration                   |
| 8     | Admission, realtime and classroom code     | 196 integration                           |
| 9     | Scope and profile queries                  | 8 integration, 9 Playwright API           |
| 10    | Application composition and test ownership | 241 integration, test type check and lint |
| 11    | Documentation and path updates             | API links checked, 1 health unit          |
| 12    | Final comparison                           | Suites above and workspace checks         |

The existing Vite server held the project lock. Both browser comparisons used a temporary Node preload to pass `--bypass-lock` to the isolated strict-port Vite process. Phase 6 used a separate temporary `PHASE6_CLOCK_FILE`. LiveKit logged peer shutdown warnings around explicit closure, and both clients disconnected. Physical LAN devices and viewer load were outside this run.
