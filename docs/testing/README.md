# Testing and evaluation

This maintained category contains the proposed verification strategy, test cases, evaluation plans, and requirement traceability. Plans and traceability describe intended evidence; they do not establish that tests ran or passed.

Browser suites live under `apps/web/test/playwright/<feature>/`. Backend HTTP and database suites live under `apps/api/test/jest/<feature>/`. Backend unit tests stay beside the services they exercise.

## Running the staff-session browser test

From the project root, run `pnpm install` and `pnpm --filter @classroomcast/web exec playwright install --only-shell chromium` on first setup. Use a migrated development database, generate the Prisma client, and start PostgreSQL and Redis as described in the [project setup](../../README.md).

Run `pnpm --filter @classroomcast/web test:e2e`. Playwright starts and stops Vite on localhost:4173 and the API on localhost:4100. The test creates a temporary staff account and uses the web API client from a real Chromium page to sign in, read the profile, sign out, and confirm that profile access is denied. Teardown removes the account and its session records. The test covers browser cookie behavior; the login form can be exercised once it is implemented.

## Recommended reading order

- [Testing strategy](testing-strategy.md)
- [Test catalogue](test-catalogue.md)
- [Performance evaluation](performance-evaluation.md)
- [Security testing](security-testing.md)
- [User acceptance testing](user-acceptance-testing.md)
- [Requirements traceability](traceability.md)

Start with the strategy, then the relevant test/evaluation plan and catalogue. Use traceability to connect requirements to planned checks. Record execution results only when supported by actual evidence.
