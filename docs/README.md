# ClassroomCast documentation

This is the maintained documentation home for ClassroomCast. The root `README.md` covers the current hybrid developer setup; the documents below describe the project scope and proposed product design.

## Important status distinction

The repository currently implements the development foundation and health checks, not the classroom, admission, broadcasting, or network-enforcement features described in the design documents. Requirements and design decisions should be treated as project documentation and review drafts unless explicitly approved in the relevant decision record. Test plans and traceability do not imply that product tests have been run.

## Suggested reading order

1. [Project overview and scope](project/overview-and-scope.md)
2. [Software requirements specification](requirements/software-requirements-specification.md)
3. [Functional requirements](requirements/functional-requirements.md) and [non-functional requirements](requirements/non-functional-requirements.md)
4. [Roles and permissions](requirements/roles-and-permissions.md), [business rules](requirements/business-rules.md), and [use cases](requirements/use-cases.md)
5. [System architecture](architecture/01-system-architecture.md) and [system workflows](architecture/02-system-workflows.md)
6. [Database design](database/README.md)
7. [Testing strategy and traceability](testing/README.md)
8. [Project decisions and open questions](project-management/README.md)

## Documentation areas

- [Project](project/README.md) — proposal, scope, objectives, feasibility, schedule, and risks.
- [Requirements](requirements/README.md) — requirement definitions, roles, rules, and use cases.
- [Architecture](architecture/README.md) — proposed system, workflows, API, security, infrastructure, and UI/UX design.
- [Database](database/README.md) — the canonical conceptual and logical data model, ERDs, and historical review.
- [Development setup](development/development-architecture.md) — actual local/Docker runtime boundaries and developer workflow.
- [Testing and traceability](testing/README.md) — planned verification and requirement mapping; see each document for execution status.
- [Project management](project-management/README.md) — Scrum planning, backlog, responsibilities, decisions, and unresolved questions.
- [Sources and provenance](sources/README.md) — source material and known conflicts.

## Preserved project history

The root `docs/` is the maintained documentation location. The following material is intentionally preserved in place as historical snapshots or submission records, not synchronized copies:

- [ClassroomCast v1](../classroomcast_v1/): original project sources and planning material.
- [ClassroomCast v2 docs](../classroomCast_v2/docs/README.md): the original v2 review set, including its original paths and internal links.
- [Dated submission materials](../classroomCast_v2/docs/submission-2026-11-10/README.md) and [generated PDFs](../classroomCast_v2/docs/output/pdf/submission-2026-11-10/): frozen submission copies.
- [Teacher submission](../classroomCast_v2/teacher_submission/ClassroomCast_Project_Scope_and_Teacher_Summary.pdf): supplied teacher-review material.

The v2 snapshot contains references to a meeting package and validation report that are not present in the repository. They remain unresolved historical references; they have not been redirected to unrelated material.
