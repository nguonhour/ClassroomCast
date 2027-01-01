# Database constraint review (T21.29)

**Prepared:** 1 January 2027 · **Status:** Maintained. Reviews the schema on `develop`. It approves nothing: open items stay with the decision that owns them.

The review compared the live PostgreSQL catalog with the [physical design](postgresql-physical-design.md) and the [decision log](../project-management/decision-log.md), and read how the API guards the rules the database leaves out.

## Result

The approved constraints were in place except two, which migration `20270101090000_restrict_policy_fks_and_require_guest_name` adds:

| Rule                                                | Before                                                                                                            | Now                                                  |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Every foreign key restricts delete and update (D28) | The four keys of `policy_profile_scopes` and `policy_version_approvals` had `ON UPDATE CASCADE`, Prisma's default | All four are `ON DELETE RESTRICT ON UPDATE RESTRICT` |
| A guest needs a name (D32)                          | Only the API checked it. The database accepted a missing or blank name                                            | `participant_display_name_present_ck` refuses both   |

**Old rows without a name.** The new check is `NOT VALID`, so the migration runs even if a development database has such rows. They stay readable, but any update to one fails until it has a name. Find them with `SELECT id FROM participants WHERE display_name IS NULL OR btrim(display_name) = '';`. The API has always required a name, so only hand-made or test rows can be affected.

## Rules only the API enforces

The database accepts data that breaks these rules. The API prevents it by locking a row first, so a script or a manual edit is not protected.

| Rule                                                         | Guard in the API                             | Why there is no constraint                         |
| ------------------------------------------------------------ | -------------------------------------------- | -------------------------------------------------- |
| One active broadcast per class                               | Class row lock, `broadcast.service.ts`       | Waits for the state names (D27)                    |
| One active policy lease per network scope                    | Scope row lock, `policy-lease.service.ts`    | Waits for the state names (D27)                    |
| Class, broadcast, lease and operation states use known names | Fixed values in code                         | Waits for D27                                      |
| An ended class has an end time                               | Set together in code                         | Waits for D27                                      |
| One participant per browser in a class                       | Advisory lock, `pending-request.service.ts`  | Waits for student identity (D03)                   |
| Usernames differing only in capitals are the same            | None: `Teacher` and `teacher` can both exist | Waits for login normalisation (D27)                |
| Seats never exceed the class capacity                        | Class row lock, `seat-allocation.service.ts` | A row check cannot count other rows                |
| A guest counts for one expected student                      | Class row lock, `attendance-sync.ts`         | The index would need the roster row's `removed_at` |
| Policy versions and audit events are never edited            | No code updates them                         | Database privileges are deployment work (D24)      |

## For the team to decide

- **A lease can name a different network from its class.** The API checks that they match, and a class cannot change network. A foreign key from `policy_leases (classroom_session_id, scope_id)` to `classroom_sessions (id, scope_id)` would guarantee it. It is not in the approved design, so it is not added.
- **D27 is the decision that unblocks the most.** Once the state names are agreed, five of the rules above can move into the database.

## Checking it again

Run `pnpm db:test` after `pnpm db:migrate`. All changes are rolled back. Besides the rule-by-rule checks it now:

- fails if any foreign key, including one in a new table, does not restrict delete and update;
- warns `not tested: ...` for each CHECK or UNIQUE rule that no check covers.

[PR #89](https://github.com/nguonhour/ClassroomCast/pull/89) adds recovery tables. With its migrations applied as well, every check passes, and the warning lists 21 new rules that have no check in this file.
