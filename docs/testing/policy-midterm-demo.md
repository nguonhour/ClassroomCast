# Policy Midterm Demo Walkthrough (`T18.04`)

**Status:** Maintained · **Owner:** Dyhengmesa · **Sprint:** Sprint 02

Live walkthrough demonstrating restriction profile selection, verified network enforcement (blocked domain + working exception + local connectivity intact), and verified restoration at class end against the authorized local AdGuard Home enforcement target.

## Prerequisites

1. **Docker services running** (PostgreSQL, Redis, LiveKit):
   ```sh
   docker compose --env-file infrastructure/docker/.env \
     -f infrastructure/docker/docker-compose.yml up -d
   pnpm db:migrate:deploy
   ```
2. **Local AdGuard Home test enforcement target running:**
   ```sh
   pnpm adguard:dev
   ```
   Confirm `apps/api/.env` points `ADGUARD_URL` (`http://localhost:8081`), `ADGUARD_USERNAME`, `ADGUARD_PASSWORD`, `ADGUARD_DNS_PORT=53`, and `ADGUARD_DNS_HOST` at the **LAN IP** printed by `pnpm adguard:dev` (not `127.0.0.1`, because `adguard:dev` binds DNS to the LAN interface).
3. **API server running** (and web app if demonstrating through the browser UI):
   ```sh
   pnpm --filter @classroomcast/api dev
   ```

## Option A — Automated Live API Walkthrough Script

Run the repeatable walkthrough script against the running API and live AdGuard Home:

```sh
pnpm --filter @classroomcast/api demo:policy
```

Optional overrides:

```sh
pnpm --filter @classroomcast/api demo:policy -- --blocked example.com --allowed wikipedia.org --keep
```

The script executes and prints live evidence for all five presenter milestones, then cleans up its throwaway accounts, scope, profile, and class unless `--keep` is passed.

## Option B — Live Presenter Walkthrough Sequence

Use this order during the midterm review (in the browser UI once `apps/web` is running, or side-by-side with the terminal DNS checks):

### 1. Pre-flight: Enforcement health & baseline DNS

- Confirm `GET /api/enforcement/health` returns `status: "up"`, `protectionEnabled: true`, `filteringEnabled: true`.
- From the demo client / host targeting the AdGuard DNS IP, run baseline DNS queries to prove **before restriction** both domains resolve normally:
  ```sh
  dig @<ADGUARD_DNS_HOST> example.com +short
  dig @<ADGUARD_DNS_HOST> wikipedia.org +short
  ```
- Note any pre-existing campus/IT custom rule in AdGuard Home so reviewers can verify later that restoration preserves it.

### 2. Profile creation, validation & scope approval

- As **SYS**, create a restriction profile (e.g., _Midterm Exam Policy_) blocking `example.com` with exception `wikipedia.org`.
- _(Optional quick validation callout)_ Show that an invalid domain (`*.example.com`), a conflicting rule, or a protected local path (`localhost` / `.local`) is rejected with `INVALID_POLICY_RULES` without saving.
- As **NET**, approve version `v1` of the profile for the authorized portable kit scope.

### 3. Profile selection & safety guard before verification

- As **TCH**, create a classroom on that authorized scope and select the approved profile.
- Point out that **selecting** a profile does not yet modify the network (`uiStatus: DESIRED`).
- Show that pressing **Start class** (`POST /api/sessions/:id/start`) before policy verification is refused (`409`) so an unverified restricted class cannot open silently.

### 4. Verified restriction during class

- As **NET**, apply the policy (`POST /api/scopes/:scopeId/policy-operations`):
  - Backend reads and saves baseline configuration (`originalConfiguration`) and records owned changes (`ownedChanges`).
  - Backend writes rules to AdGuard Home, reads them back (`readBack.passed: true`), and verifies DNS behavior (`blockedDomainCheck.passed: true`, `allowedExceptionCheck.passed: true`).
  - Operation transitions to `VERIFIED` (never assumed from HTTP `200` alone).
- As **TCH**, open the class (`POST /api/sessions/:id/start`) → `classroomState: OPEN`, `networkState: VERIFIED`.
- Live proof on the test network:
  - `dig @<ADGUARD_DNS_HOST> example.com +short` → returns `0.0.0.0` / blocked.
  - `dig @<ADGUARD_DNS_HOST> wikipedia.org +short` → resolves normally (working exception).
  - ClassroomCast join/controls remain reachable (protected local paths untouched).

### 5. Verified restoration at class end

- As **TCH**, click **End class** (`POST /api/sessions/:id/end`):
  - Show **separate** outcomes for class (`classroomState: ENDED`), media closure (`mediaClosureUnresolved: false`), and network restoration (`networkState: RESTORED`).
- Confirm `GET /api/scopes/:scopeId/status` shows `uiStatus: RESTORED` with `restoreBaselineMatched: true`.
- Live proof on the test network:
  - `dig @<ADGUARD_DNS_HOST> example.com +short` → resolves normally again.
  - Pre-existing unrelated AdGuard rules remain intact.

## Recovery Fallback During the Demo

If AdGuard Home is interrupted mid-demo:

- Restoration will report `UNRESOLVED` / `RESTORE_FAILED` rather than falsely claiming `RESTORED`.
- Restart AdGuard Home (`pnpm adguard:dev`), then run safe reconciliation (`POST /api/scopes/:scopeId/reconcile` with `{ "retry": true }`) to finish removing only owned changes and reach `RESTORED`.

## Live Automated Verification Command (`T17.06`)

To run the automated live-AdGuard E2E test before presenting:

```sh
ADGUARD_DNS_HOST=<LAN_IP_FROM_ADGUARD_DEV> TEST_ADGUARD=1 \
  pnpm --filter @classroomcast/api test:e2e -- t17-06-policy-apply-restore
```
