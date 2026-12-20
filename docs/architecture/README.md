# Architecture and system design

This maintained category contains proposed product architecture and behavior designs. The documents guide review and implementation but do not prove that features are approved or implemented.

## Reading order

1. [System architecture](01-system-architecture.md)
2. [System workflows](02-system-workflows.md)
3. [Use-case diagram](03-use-case-diagram.md)
4. [API design](05-api-design.md)
5. [Security design](06-security-design.md)
6. [Infrastructure design](07-infrastructure-design.md)
7. [Deployment B — teacher-owned router and mini PC](deployment-b-mvp.md)
8. [UI/UX design](08-ui-ux-design.md)

Architecture and database design are related but maintained as separate categories; the canonical data model is in the [database design entry point](../database/README.md). The actual local developer runtime is documented separately in [development architecture](../development/development-architecture.md), not by the proposed product or production architecture. Nginx is the selected reverse proxy (D31); its production configuration, certificate trust and other open decisions remain unresolved. See [project decisions and open questions](../project-management/README.md).
