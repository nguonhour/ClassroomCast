# ClassroomCast documentation

`docs/` is the **only canonical location for actively maintained ClassroomCast project documentation**. Create new project documents here, in the category that owns their subject, and update the canonical copy when implementation or approved decisions make it inaccurate. The root [README](../README.md) is the project introduction and development quickstart; this file is the documentation index.

## Document status and authority

- **Maintained** identifies the document's location and maintenance responsibility; it does not mean approved.
- **Proposed** means a design or plan has not been approved.
- **Approved** requires explicit acceptance by the responsible project authority, recorded in the maintained decision record.
- **Implemented** requires evidence in the repository; a proposed design or test plan is not implementation evidence.
- **Historical** identifies preserved original sources, review snapshots, or dated submissions.
- **Unresolved** identifies a decision that still needs confirmation.

Do not infer approval from a document's age, presence in a submission package, or reference in another proposal. Do not report planned features as implemented or planned tests as run.

The repository currently implements the development foundation and health checks, not the classroom, admission, broadcasting, or network-enforcement features described in the proposed design documents.

## Start here

For a new developer or contributor:

1. Read the root [development quickstart](../README.md).
2. Read [development architecture](development/development-architecture.md) for runtime boundaries and service communication. Use the [development HTTPS guide](development/development-https.md) to test from phones and other laptops. See the [Ubuntu media deployment guide](development/production-media.md) for the separate production stack.
3. Read the [project overview and scope](project/overview-and-scope.md).
4. Review the [SRS index](requirements/software-requirements-specification.md), then the relevant [functional requirements](requirements/functional-requirements.md), [business rules](requirements/business-rules.md), roles, and use cases.
5. Read the relevant proposed [system architecture](architecture/01-system-architecture.md), [workflow](architecture/02-system-workflows.md), and [database design](database/README.md).
6. Consult [testing and traceability](testing/README.md) and the [project decision log and open questions](project-management/README.md) before implementing or claiming completion.

Before changing a feature, consult its canonical document in `docs/` and update that document when implementation changes make it inaccurate.

## Documentation areas

- [Member sprint tracker](sprints/README.md) — preparation, sprint assignments, progress evidence and next actions.

- [Project](project/README.md) — project purpose, scope, objectives, feasibility, risks, and milestones.
- [Requirements](requirements/README.md) — requirement registers, roles, business rules, and use cases.
- [Architecture](architecture/README.md) — proposed product system, workflows, APIs, security, infrastructure, and UI/UX.
- [Database](database/README.md) — canonical conceptual and logical model, ERDs, and historical database review.
- [Development](development/development-architecture.md) — implemented local/Docker development topology and developer operations, with a separate [HTTPS guide](development/development-https.md) for LAN devices.
- [Testing](testing/README.md) — planned test approach, cases, evaluation, and traceability; execution status must be evidenced separately.
- [Project management](project-management/README.md) — planning, team responsibilities, decisions, and unresolved questions.
- [Sources](sources/README.md) — supplied-source provenance and conflict records.

Each category index describes its documents and reading order where useful. Do not create another copy of a document in a different category; link to the canonical document instead.

## Preserved project history

The historical folders below are preserved in place. Their contents remain useful as source evidence and context, but historical status does not mean they are automatically wrong or irrelevant. They are not maintained copies and should not be edited during routine documentation updates:

- [ClassroomCast v1](classroomcast_v1/): original project sources and planning material.
- [ClassroomCast v2 docs](classroomCast_v2/docs/README.md): original v2 review documents and their original paths.
- [Dated submission materials](classroomCast_v2/docs/submission-2026-11-10/README.md) and [generated PDFs](classroomCast_v2/docs/output/pdf/submission-2026-11-10/): frozen submission copies.
- [Teacher submission](classroomCast_v2/teacher_submission/ClassroomCast_Project_Scope_and_Teacher_Summary.pdf): preserved teacher-review deliverables, not evidence of approval.

The v2 snapshot contains references to a meeting package and validation report that are not present in the repository. These remain unresolved historical references and have not been redirected to unrelated material.
