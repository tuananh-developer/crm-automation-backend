# 12 — Project Acceptance Checklist

Use this checklist to judge whether the implementation meets the completed-system specification. Mark an item complete only when test or runtime evidence is linked; a code stub, diagram, JSON parse, or claim without evidence does not pass.

## A. Product and architecture

- [ ] Frontend supports every scope area in the SRS with useful loading, empty, error and success states.
- [ ] All business rules are enforced in NestJS; n8n has no direct CRM database writes.
- [ ] PostgreSQL migrations create the full domain model and all expected relations, constraints, indexes and nullability.
- [ ] OpenAPI documents canonical routes, DTOs, auth, errors, enums and idempotency behavior.
- [ ] UC10/UC11/UC12 IDs are consistently Data Cleaning/Dashboard/Manage Users.

## B. Authentication/security/privacy

- [ ] Public registration cannot set a privileged role.
- [ ] User management, review/task actions, quote approval and data apply enforce backend RBAC.
- [ ] Every internal callback checks service identity, payload schema, correlation, target resource and allowed state transition.
- [ ] No production fallback secrets or credentials in repository/n8n export/logs.
- [ ] Transcript/feedback is redacted before AI; access and configurable retention/deletion are tested.
- [ ] Mock/seed data is explicitly labelled in stored results and UI.

## C. Data and business rules

- [ ] Qualification confidence `0.80` routes to exactly one ReviewTask; repeat callbacks do not duplicate it.
- [ ] Lead score is 0–100 and labels follow `HOT >=75`, `WARM >=40 and <75`, `COLD <40`.
- [x] Churn boundary tests cover 39/40 and 69/70; insufficient evidence returns `INSUFFICIENT_DATA`.
- [x] Health weights are 30/25/25/20; normalize available component weights when at least two components are meaningful; return INSUFFICIENT_DATA only when fewer than two remain.
- [x] Strategic status can be set only by authorized Sales/Admin and records who marked it.
- [x] ReviewTask and CustomerTask have separate semantics/lifecycle and source/idempotency validation.
- [ ] Lead-to-Customer conversion is transactional, preserves relationships and prevents duplicate conversion.
- [ ] Lead DELETE is a soft delete: archived Leads are excluded from normal list/detail queries while related history and the Lead row remain stored.
- [ ] Data Cleaning rejects unsafe, non-allowlisted, stale, unauthorized or unapproved corrections; all applied changes are audited.
- [ ] Quote line/pricing/tax/discount/totals are calculated by backend and require configured approval before final offer.
- [x] Renewal sends obey consent/policy/approval; human consent attestation references explicit evidence, contactability is checked separately, and attempts are idempotent/auditable.

## D. APIs and event contracts

- [ ] Enrichment routes use `/api/v1/leads/:leadId/enrichments` and history/latest semantics are tested.
- [x] Follow-up endpoints use the `/api/v1/follow-ups/...` family.
- [x] `lead.follow_up.triggered` contains required `data.executionId` referencing a persisted FollowUpExecution.
- [ ] Each independent RabbitMQ consumer has a dedicated durable queue/exact binding.
- [ ] Retry intervals are 1/5/15 minutes after initial attempt; max four total attempts; exhausted failures reach DLQ.
- [ ] Manual replay is authorized, audited and idempotent.
- [ ] Producer publish failures cannot silently lose work (transactional outbox or equivalent recovery behavior).

## E. The 15 n8n workflows

For each row, verify the named JSON, exact trigger, all 12 nodes, branch connections, API/event contracts, fixture coverage and runtime evidence. The table reflects the current `main` branch only; unmerged PRs and their reported runtime results are not credited as accepted main-branch evidence.

| ID | Workflow | Owner | 12 nodes | Import/runtime | Integration tests |
|---|---|---|---|---|---|
| WF01 | Lead Qualification | Tuấn Anh | [x] | [ ] | [ ] |
| WF02 | Lead Enrichment | Trường Linh | [x] | [ ] | [x] |
| WF03 | Lead Scoring | Trường Linh | [x] | [ ] | [x] |
| WF04 | Follow-up | Trọng | [x] | [ ] | [x] |
| WF05 | Customer 360 | Trường Linh | [x] | [ ] | [x] |
| WF06 | Churn Monitoring | Trọng | [x] | [ ] | [x] |
| WF07 | Customer Segmentation | Trọng | [x] | [ ] | [x] |
| WF08 | Data Cleaning | Tuấn Anh | [x] | [ ] | [ ] |
| WF09 | Conversation Summarizer | Trường Linh | [x] | [ ] | [x] |
| WF10 | Next Best Action | Tuấn Anh | [x] | [ ] | [ ] |
| WF11 | Sales Meeting | Tuấn Anh | [x] | [ ] | [ ] |
| WF12 | Quote & Proposal | Tuấn Anh | [x] | [ ] | [ ] |
| WF13 | Renewal Management | Trọng | [x] | [ ] | [x] |
| WF14 | Customer Feedback | Trường Linh | [x] | [ ] | [x] |
| WF15 | Account Management | Trọng | [x] | [ ] | [x] |

The structural Jest regression test at `src/modules/t12-workflows/t12-workflow-structure.spec.ts` verifies exactly 12 functional nodes, one trigger and trigger-to-node reachability for the five workflows owned by Tuấn Anh. For the five workflows owned by Trọng (WF04, WF06, WF07, WF13, WF15), 12-functional-node structural compliance and backend integration/E2E contracts are verified by `src/modules/follow-up/follow-up-workflow.contract.spec.ts` and `test/crm-automation-e2e.e2e-spec.ts` (WF04), `src/modules/customers/churn-monitoring-workflow.contract.spec.ts` (WF06), `src/modules/customers/segments.service.spec.ts` (WF07), `src/modules/renewal/wf13-workflow-structure.spec.ts` and `test/renewal.e2e-spec.ts` (WF13), and `src/modules/customers/wf15-workflow-contract.spec.ts` and `test/wf15-account-health.e2e-spec.ts` (WF15). For the five workflows owned by Trường Linh (WF02, WF03, WF05, WF09, WF14), an export-graph audit at main commit `0ccbf27` confirms 12 functional nodes, one trigger and trigger reachability for each export. Their workflow/backend contract coverage is present in `src/modules/lead-intelligence/enrichment-workflow.contract.spec.ts` (WF02), `src/modules/lead-intelligence/scoring-workflow.contract.spec.ts` (WF03), `src/modules/customers/customer-360-workflow-contract.spec.ts` (WF05), `src/modules/t12-workflows/t12-wf09-contract.spec.ts` (WF09), and the WF14 contract section in `src/modules/feedback/feedback.service.spec.ts`. These source-level and backend contract tests do not prove successful import, activation, credentials or live executions in n8n; the separate `Import/runtime` column remains unchecked until execution evidence is recorded and reviewed. The exact main commit `0ccbf27` passed the repository CI `Lint · Build · Test` job ([run #48509236850](https://github.com/tuananh-developer/crm-automation-backend/actions/runs/48509236850)); this is test-suite evidence, not live n8n acceptance.

Each JSON contains exactly 12 functional nodes including one trigger. IF/Switch counts; Sticky Notes do not; the shared Error Handler is separate. A workflow passes only when the exported JSON node graph and runtime behavior conform, not merely when its Activity Diagram has 12 numbered steps.

## F. Frontend end-to-end scope

- [ ] Auth/register/login/profile and Admin user management.
- [ ] Leads and sources; qualification, enrichment, scoring history/details.
- [ ] Follow-up sequence/step editor, enrollment, pause/resume/cancel and execution history.
- [ ] ReviewTask queue and resolution; separate CustomerTask queue and completion.
- [ ] Customer list/detail/360, issues, feedback, churn and health history.
- [ ] Segment management and membership/statistics.
- [ ] Data Cleaning scan/findings/apply with safe/approval state.
- [ ] Meetings, redacted transcript, summary and action items.
- [ ] Next Best Action recommendations and policy/review handling.
- [ ] Catalog, quote draft/items/pricing/approval; contracts/renewal attempts.
- [ ] Dashboard KPIs, workflow status/failures, notifications and permitted drill-downs.

## G. Observability and release

- [ ] Correlation IDs connect request → WorkflowRun → event → n8n execution → callback → persisted result.
- [ ] Logs avoid secrets/raw sensitive text but retain safe error category and resource identities.
- [ ] Pending reviews/tasks, partial/failure state, retry, DLQ and mock-source provenance are visible to permitted roles.
- [ ] Unit, API/contract, integration, authorization, privacy and end-to-end test suites pass.
- [ ] Migrations/recovery procedures are documented and exercised in a disposable environment.
- [ ] Shared n8n Error Trigger is imported and assigned to WF10/WF11/WF12; failure callbacks mark the owning WorkflowRun terminal without storing raw errors.
- [ ] All 15 workflow owners provide runtime evidence and the team reviews all cross-workflow contracts.
- [ ] PlantUML sources render successfully in the team's tooling and match the written contracts.

## Final sign-off

- [ ] SRS complete.
- [ ] All 12 use cases accepted.
- [ ] All 15 workflows accepted.
- [ ] ERD/domain model, migrations and API/event contracts aligned.
- [ ] Security/privacy checks passed.
- [ ] End-to-end tests passed.
- [ ] Unconnected external integrations and environment configuration clearly disclosed.
- [ ] Team sign-off recorded.
