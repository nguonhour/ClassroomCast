# Saved network settings format (T16.79, T16.87)

**Prepared:** 20 December 2026 · **Status:** Draft for Dyhengmesa's review. Not approved, not implemented.

Before a class changes AdGuard Home, ClassroomCast must save what was there and what it is about to change. After class, the restore uses that record to undo only our changes. This draft defines the two JSON documents saved on `PolicyLease`, so the adapter (T16.74, T16.78, T16.80, T16.88) and the saving code (T16.79, T16.87) can be built separately.

## Please confirm or correct

1. **Rules and services only.** Version 1 only _adds_ custom rules and blocked services. It never removes or edits an existing entry, or turns AdGuard's protection or filtering on. If either is off, the apply fails and says why. Is that enough for your adapter?
2. **The adapter makes the list of changes.** It turns a policy version into AdGuard rules, and the API saves the list before anything is sent. Do you agree with that split?
3. **Whole AdGuard per kit.** Settings apply to everyone using that AdGuard, as in the [test deployment](../../../infrastructure/adguard/README.md). Do you plan per-device rules? If so, this format needs a client field.
4. **Not saved:** safe search, upstream DNS and filter list subscriptions. Will your adapter change any of them?

## What gets saved

### `originalConfiguration`: the settings before class

```json
{
  "schemaVersion": 1,
  "adapterType": "ADGUARD_HOME",
  "adapterVersion": "v1.0.2",
  "networkSelector": "192.168.50.0/24",
  "observedAt": "2026-12-21T01:00:00.000Z",
  "protectionEnabled": true,
  "filteringEnabled": true,
  "userRules": ["# school rules", "@@||school.local^", "||malware.test^"],
  "blockedServices": {
    "ids": ["tiktok"],
    "schedule": { "time_zone": "Asia/Phnom_Penh" }
  }
}
```

| Field                             | AdGuard source                                 | Why it is saved                                            |
| --------------------------------- | ---------------------------------------------- | ---------------------------------------------------------- |
| `adapterVersion`                  | `GET /control/status` → `version`              | Explains differences after an AdGuard upgrade              |
| `networkSelector`                 | `EnforcementScope`, not AdGuard                | Keeps the value used, even if the scope is edited later    |
| `protectionEnabled`               | `GET /control/status` → `protection_enabled`   | A blocked domain still resolves when this is off           |
| `filteringEnabled`                | `GET /control/filtering/status` → `enabled`    | Same                                                       |
| `userRules`                       | `GET /control/filtering/status` → `user_rules` | Comparing and recovery; order and text kept exactly        |
| `blockedServices.ids`, `schedule` | `GET /control/blocked_services/get`            | Comparing and recovery; the schedule must be sent back too |

### `ownedChanges`: what ClassroomCast adds

```json
{
  "schemaVersion": 1,
  "changes": [
    { "kind": "USER_RULE", "value": "||distraction.test^", "applied": true },
    { "kind": "BLOCKED_SERVICE", "value": "youtube", "applied": null }
  ]
}
```

Every entry is something to add. An entry already in the original settings is not listed, because it isn't ours to remove.

| `applied` | Meaning                                           | On restore                 |
| --------- | ------------------------------------------------- | -------------------------- |
| `null`    | Saved, but not yet confirmed by reading back      | Remove it if it is present |
| `true`    | We added it and reading back showed it            | Remove it if it is present |
| `false`   | We did not add it, or reading back showed it gone | Leave it alone             |

### The intended settings (T16.79)

`PolicyLease` has no column for a separate "desired" copy, and adding one needs a schema change. None is needed: **intended settings = `originalConfiguration` + every entry in `ownedChanges`**.

## Types

```ts
export interface ObservedConfiguration {
  schemaVersion: 1;
  adapterType: 'ADGUARD_HOME';
  adapterVersion: string;
  networkSelector: string;
  observedAt: string;
  protectionEnabled: boolean;
  filteringEnabled: boolean;
  userRules: string[];
  blockedServices: { ids: string[]; schedule: Record<string, unknown> };
}

export interface OwnedChange {
  kind: 'USER_RULE' | 'BLOCKED_SERVICE';
  value: string;
  applied: boolean | null;
}

export interface OwnedChanges {
  schemaVersion: 1;
  changes: OwnedChange[];
}
```

## Who does what

| Step                                                                       | Owner      | Task           |
| -------------------------------------------------------------------------- | ---------- | -------------- |
| 1. Read the current settings as `ObservedConfiguration`                    | Dyhengmesa | T16.78         |
| 2. Turn the policy version into a list of changes, all `applied: null`     | Dyhengmesa | T16.80         |
| 3. Check both documents and save them together, before anything is sent    | Sengleang  | T16.79         |
| 4. Read again, add the missing entries, write, then read back              | Dyhengmesa | T16.80, T16.81 |
| 5. Save `applied` for each change                                          | Sengleang  | T16.87         |
| 6. Restore: read, remove only our entries, write, read back                | Dyhengmesa | T16.88, T16.89 |
| 7. After a failed apply or restore, compare AdGuard with the saved changes | Dyhengmesa | T16.90, T16.91 |

## Rules for the saving code

- The original settings are written once. A retry never overwrites them.
- A change's `kind` and `value` never change after they are saved. Only `applied` does.
- Before applying again, set `applied` back to `null` for every entry about to be sent, so a crash can't leave one of our rules marked `false`.
- A repeated apply sends the saved changes, never a new list worked out from the current settings.
- If another lease on the scope changed after the original settings started being read, don't save them. Refuse the apply and let the caller try again.
- Only the fields above are accepted. Unknown fields are refused, so passwords and tokens can't be saved by accident. Upstream DNS and filter list addresses are left out because they can contain private account IDs.
- An unknown `schemaVersion` is never guessed at. The lease stays `UNRESOLVED`.

## AdGuard behaviour the adapter must handle

I checked these on 20 December 2026 against temporary, empty `adguard/adguardhome:v1.0.2` containers on one laptop, the version the project pins. No classroom network or student device was involved.

- **Writing replaces the whole list.** `POST /control/filtering/set_rules` and `PUT /control/blocked_services/update` take the full list. Always read just before writing, and keep every entry that isn't ours.
- **Leaving out `schedule` erases it.** An update with only `ids` reset the school's schedule to an empty UTC one.
- **An empty rule list comes back as `null`**, not `[]`. Save it as `[]`.
- **Rules are kept exactly as sent,** including order, spaces and duplicates. Add ours at the end. On restore, remove one exact match, starting from the end, so a copy added by IT stays.
- **An allow rule beats our block.** With `@@||example.test^` in the list, adding `||example.test^` did not block it, and a real DNS lookup of another domain set up the same way still resolved. Reading the rule back doesn't prove the site is blocked.
- **Don't verify with `/control/filtering/check_host` alone.** It still reported a domain as blocked after filtering was turned off, while real DNS lookups with filtering off were not blocked. Use the check from a real client (T16.83).
- **One unknown service ID fails the whole update** with `422`, and nothing changes.

## Known limits

- **Simultaneous edits.** AdGuard's API definition has no version check on these writes. If IT edits the rules between our read and our write, their edit is lost. IT should not edit them while a class is starting or ending.
- **The same rule added by IT during class.** If IT sees our rule and relies on it instead of adding their own, restore removes it. We can't detect that.
- **A pause in the school's schedule.** Our blocked services follow the school's existing schedule, so a pause during class also pauses them.

## Still undecided

- **D07:** the format of `PolicyVersion.content`, and which rule wins. This affects step 2, not the two saved documents.
- **D27:** lease and operation state names.
- How long saved settings are kept after a restore.

## When this is agreed

- Put the types in `packages/shared` if the adapter runs as a separate service, as the [deployment design](../../architecture/deployment-b-mvp.md) plans.
- Replace the illustrative examples in the [physical design](../../database/postgresql-physical-design.md) with this format.
- Update the two policy tests, which use an earlier shape (`addedUserRules`, `fingerprint`, `upstreamDns`).
