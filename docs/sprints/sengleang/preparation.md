# Preparation — Sengleang

Database, REST APIs, admission and attendance

**Planned window** · 29 November–2 December 2026  
**Team goal** · Review design decisions and establish the local development environment.  
**Assignments** · 6 individual and 3 shared. [Shared checklist](../README.md#shared-preparation)

## Design closure

Prerequisite from the roadmap — T6-T8.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T9.04 | Update ERD | Update the database diagram so reviewers can see how users, classrooms, guests and sessions relate. | M / Must | Planned | — |
| T9.05 | Update admission contracts | Describe the data exchanged when a guest requests entry and the teacher approves or rejects it. | M / Must | Planned | — |
| T9.06 | Confirm attendance matching and timing | Ask which roster entry a guest can match and which timestamp determines lateness; record the decision. | M / Must | Planned | — |

## Repository and tools

Prerequisite from the roadmap — T9 scope baseline.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.11 | Initialize PostgreSQL | Start a local database that the API can reach with the configured credentials. | M / Must | Planned | — |
| T11.12 | Initialize Prisma | Connect Prisma to PostgreSQL so the API can define, migrate and query its tables. | M / Must | Planned | — |
| T11.13 | Verify migration and connection | Apply the migration to a development database and verify the API can read the resulting schema. | M / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
