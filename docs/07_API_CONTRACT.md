# 07 — Canonical API Contract

## 1. API conventions

- Root prefix: `/api/v1`.
- JSON request/response bodies; ISO-8601 UTC timestamps; UUID resource identities unless the entity contract explicitly says otherwise.
- Use DTO validation, consistent error responses, pagination/filtering for collections, and explicit status-transition validation.
- User-facing endpoints require authenticated user context and RBAC. n8n callbacks/internal APIs require machine-to-machine authentication, scoped resource authorization and schema validation.
- Asynchronous requests return `202 Accepted` with a stable `workflowRunId`/resource identity; callers poll or subscribe to results rather than assuming immediate completion.
- Mutations that may be retried accept an `Idempotency-Key` or use a documented stable domain identity.
- The path list below is canonical for the completed product. OpenAPI is the normative schema for DTO fields, errors and enum values.

## 2. Authentication and users

| Method | Path                            | Purpose                                                                                     |
| ------ | ------------------------------- | ------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/auth/register`         | Self-registration with server-assigned least-privileged role.                               |
| POST   | `/api/v1/auth/login`            | Authenticate and issue session/token.                                                       |
| GET    | `/api/v1/auth/me`               | Return sanitized current-user profile and permissions.                                      |
| GET    | `/api/v1/users/assignees`       | Authenticated active-user directory for assignment pickers; returns only ID, name and role. |
| GET    | `/api/v1/users`                 | Admin-only user list/filter.                                                                |
| GET    | `/api/v1/users/:userId`         | Admin-only sanitized user detail.                                                           |
| POST   | `/api/v1/users`                 | Admin-only user creation/role assignment.                                                   |
| PATCH  | `/api/v1/users/:userId`         | Admin-only permitted account/role/status update, audited.                                   |
| POST   | `/api/v1/users/:userId/disable` | Disable account with audit and state validation.                                            |

Passwords, hashes, tokens and secrets are never returned in resource JSON. Public registration cannot grant Admin.

Lead Intelligence trigger and history routes require JWT actor context. Sales access is limited to Leads owned by that actor; Admin has workspace-wide access. Workflow-run `triggeredByUserId` is derived from the JWT. Qualification, enrichment and scoring callbacks require `workflowRunId` and verify it belongs to the supplied Lead and expected workflow before any write; only active runs accept a first callback, and completed results are idempotent. Data-cleaning callbacks accept only active `UC10_DATA_CLEANING` runs and terminal duplicates are no-ops. All callbacks remain protected by machine authentication.

## 3. Leads and intelligence

| Method           | Path                                        | Purpose                                                                                                         |
| ---------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| GET/POST         | `/api/v1/leads`                             | List/filter and create Leads.                                                                                   |
| GET/PATCH/DELETE | `/api/v1/leads/:leadId`                     | Read/update or soft-delete (archive) Lead under ownership/RBAC policy; archived Leads are omitted from standard reads and related history is retained. |
| POST             | `/api/v1/leads/:leadId/convert`             | Transactional Lead-to-Customer conversion; JWT actor is recorded as converter, never a client-supplied user ID. |
| GET              | `/api/v1/lead-sources`                      | List active Lead Sources for authenticated users.                                                               |
| GET              | `/api/v1/lead-sources/:sourceId`            | Read a Lead Source for authenticated users.                                                                     |
| POST (Admin)     | `/api/v1/lead-sources`                      | Create a Lead Source; Admin role required.                                                                      |
| POST             | `/api/v1/lead-intelligence/qualify/:leadId` | Request qualification; returns run identity.                                                                    |
| GET              | `/api/v1/leads/:leadId/qualifications`      | List qualification history.                                                                                     |
| GET              | `/api/v1/lead-intelligence/qualifications/:leadId/workflow-runs/:workflowRunId` | Read the qualification record tied to one exact workflow run. |
| POST             | `/api/v1/leads/:leadId/enrichments`         | Request enrichment; canonical route.                                                                            |
| GET              | `/api/v1/leads/:leadId/enrichments`         | List enrichment history.                                                                                        |
| GET              | `/api/v1/leads/:leadId/enrichments/latest`  | Read latest enrichment.                                                                                         |
| POST             | `/api/v1/lead-intelligence/score/:leadId`   | Request canonical score calculation.                                                                            |
| GET              | `/api/v1/leads/:leadId/scores`              | List score history and policy version.                                                                          |
| GET/POST         | `/api/v1/leads/:leadId/interactions`        | Read the activity timeline or record a Call, Email, Meeting, Message or Note; authenticated and owner-scoped. |

Sales records actual activity through `POST /api/v1/leads/:leadId/interactions`; the backend assigns `createdBy` from the authenticated actor. WF01 only counts interactions that existed when its WorkflowRun started. If none existed, the backend overrides the AI status to `NEEDS_REVIEW`, keeps the Lead in `QUALIFYING`, and creates a ReviewTask.

Canonical internal WF01 routes: `GET /api/v1/internal/n8n/leads/:leadId?workflowRunId=:uuid` and `GET /api/v1/internal/n8n/leads/:leadId/interactions?workflowRunId=:uuid&limit=20` read minimal Lead/interaction context using service authentication and verify the active `lead-qualification` WorkflowRun scope. `POST /api/v1/internal/n8n/lead-qualification/callback` persists the qualification and owns ReviewTask/Notification creation. `POST /api/v1/internal/n8n/lead-qualification/notify-reviewer` is a read-only idempotent receipt that returns the notification already created by the callback; it never creates a second notification. Canonical enrichment and scoring callbacks remain `POST /api/v1/internal/n8n/lead-enrichment/callback` and `POST /api/v1/internal/n8n/lead-scoring/callback`. All internal routes require machine authentication and DTO validation.

## 4. Follow-up sequences, enrollments and executions

All routes use the canonical `/api/v1/follow-ups` family.

| Method           | Path                                                     | Purpose                                                                  |
| ---------------- | -------------------------------------------------------- | ------------------------------------------------------------------------ |
| GET/POST         | `/api/v1/follow-ups/sequences`                           | List/create sequence definitions.                                        |
| GET/PATCH/DELETE | `/api/v1/follow-ups/sequences/:sequenceId`               | Read/update/delete sequence.                                             |
| GET/POST         | `/api/v1/follow-ups/sequences/:sequenceId/steps`         | List/create steps.                                                       |
| PATCH/DELETE     | `/api/v1/follow-ups/sequences/:sequenceId/steps/:stepId` | Update/delete step.                                                      |
| POST             | `/api/v1/follow-ups/sequences/:sequenceId/enrollments`   | Enroll a Lead after eligibility/deduplication checks.                    |
| GET              | `/api/v1/follow-ups/enrollments`                         | Filter/list enrollments.                                                 |
| GET              | `/api/v1/follow-ups/enrollments/:enrollmentId`           | Enrollment detail.                                                       |
| POST             | `/api/v1/follow-ups/enrollments/:enrollmentId/pause`     | Pause enrollment.                                                        |
| POST             | `/api/v1/follow-ups/enrollments/:enrollmentId/resume`    | Resume enrollment.                                                       |
| POST             | `/api/v1/follow-ups/enrollments/:enrollmentId/cancel`    | Cancel enrollment.                                                       |
| GET/POST         | `/api/v1/follow-ups/executions`                          | List/filter or request a valid execution according to the operation DTO. |
| GET              | `/api/v1/follow-ups/executions/:executionId`             | Read one execution.                                                      |
| POST             | `/api/v1/follow-ups/executions/:executionId/retry`       | Authorized audited retry after state/eligibility validation.             |
| POST             | `/api/v1/internal/communication/follow-ups/:executionId/send` | Send the persisted execution through backend SMTP; service-authenticated, empty request body, idempotency key must match execution ID. |

UC06 dispatch is initiated by NestJS `FollowUpService` through the protected `follow-up-execute` n8n webhook after a `FollowUpExecution` and its persisted `requestPayload` exist. The request includes only `executionId`, `enrollmentId` and `stepId`; no `lead.follow_up.triggered` RabbitMQ event is used in this implementation. For the UC06 n8n handoff, `POST /api/v1/internal/communication/follow-ups/:executionId/send` requires `X-N8N-API-KEY` and `Idempotency-Key: <executionId>`, accepts no recipient/subject/message body, and loads those values from the persisted `FollowUpExecution.requestPayload`. `CommunicationDelivery` stores the authoritative delivery state. The `DeliveryResult` returns through the original webhook response to the dispatching FollowUpService; there is no separate asynchronous `delivery-callback` endpoint.

Follow-up route handlers take creator/updater/assignment identity from the authenticated JWT. Sales enrollment, enrollment lookup/lifecycle, execution and execution-history access is limited to enrollments for Leads owned by that Sales user; out-of-scope Lead/enrollment identifiers return not found.

## 5. Review and operational task APIs

### ReviewTask

- `GET/POST /api/v1/review-tasks`
- `GET /api/v1/review-tasks/:taskId`
- `POST /api/v1/review-tasks/:taskId/assign`
- `POST /api/v1/review-tasks/:taskId/start`
- `POST /api/v1/review-tasks/:taskId/resolve`

Review payload contains the decision/comment and target reference. Backend validates allowed target type, resource existence, actor role, task state and idempotency. `leadId` may be null when the task targets another approved entity.

In the current Lead-based implementation, Admin can list and manage all tasks. Sales can list tasks for Leads they own or tasks explicitly assigned to them, and can open tasks as the Lead owner or assigned reviewer. Sales can only claim a task for themselves when they own its Lead; only the assigned reviewer can start/resolve. Resolution AuditLog uses the JWT actor. Non-visible task IDs return `404`.

### CustomerTask

- `POST /api/v1/customer-tasks` — create/ensure task with a stable idempotency key.
- `GET /api/v1/customer-tasks` — filter by customer, type, status, assignee and due date.
- `GET /api/v1/customer-tasks/:taskId` — task detail.
- `PATCH /api/v1/customer-tasks/:taskId` — permitted status/assignee/due-date/priority update, audited.
- `POST /api/v1/customer-tasks/:taskId/complete` — validated completion transition.

CustomerTask supports retention tasks from WF06, feedback escalation from WF14 and account follow-up from WF15. Validate customer/source references and allowed type/source combinations; do not replace ReviewTask with CustomerTask or vice versa.

## 6. Customer, insights and segmentation APIs

| Method/path                                                                             | Purpose                                                                                                  |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET/POST /api/v1/customers`                                                            | List/create Customers.                                                                                   |
| `GET/PATCH /api/v1/customers/:customerId`                                               | Customer detail/update.                                                                                  |
| `GET /api/v1/customers/:customerId/360`                                                 | Aggregated CRM 360 and source-coverage response.                                                         |
| `GET /api/v1/customers/:customerId/issues`; `POST /api/v1/customers/:customerId/issues` | List/create customer issues.                                                                             |
| `GET /api/v1/customers/:customerId/churn-assessments`                                   | JWT actor-scoped churn assessment history.                                                               |
| `GET /api/v1/internal/n8n/customers`                                                    | N8N-authenticated bounded customer cohort for WF06; does not claim an unsupported active-customer filter. |
| `GET /api/v1/internal/n8n/customers/:customerId/churn-context`                         | N8N-authenticated sourced interaction/follow-up signals and explicit unavailable-source coverage.         |
| `POST /api/v1/internal/n8n/customers/:customerId/churn-assessments`                    | N8N-authenticated backend validation/persistence; insufficient evidence yields `INSUFFICIENT_DATA`.      |
| `GET/POST /api/v1/internal/n8n/customer-tasks`                                          | N8N-authenticated, idempotent retention task list/create.                                                 |
| `GET /api/v1/customers/:customerId/health-assessments`                                  | JWT-scoped health history; Sales can read only owned customers.                                          |
| `POST /api/v1/customers/:customerId/health-assessments`                                 | Request/run health assessment.                                                                           |
| `PATCH /api/v1/customers/:customerId/strategic-status`                                  | Admin/Sales-authorized explicit v1 flag; persist marker identity and timestamp in dedicated columns.      |
| `GET/POST /api/v1/segments`                                                             | Authenticated users list/read and create shared segments; creator is derived from JWT.                   |
| `GET/PATCH /api/v1/segments/:segmentId`                                                 | Read/update shared segment; updater is derived from JWT.                                                 |
| `DELETE /api/v1/segments/:segmentId`                                                    | Admin-only; removes the segment and its workspace membership rows.                                       |
| `POST /api/v1/segments/:segmentId/evaluate`                                             | Evaluate one segment via backend Rule Engine.                                                            |
| `POST /api/v1/segments/:segmentId/evaluate-all`                                         | Evaluate eligible Customers for one active segment; Sales is limited to Customers created by that actor. |
| `GET /api/v1/segments/:segmentId/customers`                                             | List membership; Sales sees only Customers created by that actor.                                        |

- `POST /api/v1/internal/n8n/next-best-actions/claim-and-entity-context` — machine-authenticated WF10 request; validates entity/run scope and atomically claims the run before returning context. A competing execution receives HTTP 409. `GET /api/v1/internal/n8n/next-best-actions/follow-up-segment-context` requires the current `n8nExecutionId` and renews the WF10 claim lease. The profile/context responses expose only non-identifying business attributes and engagement metadata. `POST /api/v1/internal/n8n/next-best-actions/callback` and `/review` require the current `n8nExecutionId`; the review call is the final approval/notification gate and releases the lease.

## 7. Data Cleaning APIs

- `POST /api/v1/data-cleaning/scans` — create scan and publish the event.
- `GET /api/v1/data-cleaning/scans/:workflowRunId` — scan/report summary.
- `GET /api/v1/data-cleaning/scans/:workflowRunId/leads` — scoped Lead batch for the authenticated n8n service identity.
- `POST /api/v1/data-cleaning/callback` — persist validated findings/report. Each finding may include an optional `source` provenance value: `DETERMINISTIC` or `AI_SUGGESTION`.
- `POST /api/v1/data-cleaning/scans/:workflowRunId/apply` — apply selected finding IDs only after backend revalidation and required approval.

Apply DTO cannot force safety/approval; the backend reloads each target and enforces allowlist, freshness, permission, transaction, idempotency and AuditLog.

## 8. Conversation, meetings and feedback APIs

- `GET /api/v1/internal/n8n/sales-meetings/:meetingId/context` — requires the current `n8nExecutionId` and renews the WF11 claim lease. It returns redacted meeting-purpose text, non-identifying Lead/Customer business attributes, and attendee IDs/roles only.

- `POST/GET /api/v1/sales-meetings`; `GET/PATCH /api/v1/sales-meetings/:meetingId`.
- `POST /api/v1/conversation-transcripts` — validated ingest through NestJS; redact before AI dispatch.
- `POST /api/v1/internal/n8n/conversation-transcripts` — machine-authenticated WF11 transcript persistence; requires `n8nExecutionId` and atomically claims the WorkflowRun in the same locked transaction that stores the redacted transcript. A different execution ID is rejected before AI processing.
- `GET /api/v1/conversation-transcripts/:transcriptId` — role-scoped redacted content/metadata.
- `GET /api/v1/conversation-transcripts/:transcriptId/summary` — summary and processing status.
- `GET/POST /api/v1/conversation-summaries/:summaryId/action-items`; `PATCH /api/v1/conversation-action-items/:itemId`.
- `POST /api/v1/feedback` — rate-limited feedback ingress and customer/source validation.
- `GET /api/v1/customers/:customerId/feedback`; `GET/PATCH /api/v1/feedback/:feedbackId`.

## 9. Catalog, quote and renewal APIs

- `GET/POST /api/v1/catalog/items`; `GET/PATCH /api/v1/catalog/items/:itemId`.
- `POST /api/v1/quotes` — creates a draft and computes all amounts in backend.
- `GET /api/v1/quotes`; `GET /api/v1/quotes/:quoteId`; `PATCH /api/v1/quotes/:quoteId` — permitted draft updates only.
- `POST /api/v1/quotes/:quoteId/submit-for-approval`; `POST /api/v1/quotes/:quoteId/approve`; `POST /api/v1/quotes/:quoteId/reject`.
- `GET/POST /api/v1/customer-contracts`; `GET/PATCH /api/v1/customer-contracts/:contractId`.
- `GET /api/v1/customer-contracts/due-for-renewal`.
- Renewal approval requires a human attestation plus a non-empty `consentEvidenceReference` pointing to the consent record/source. Contactability (valid email and no opt-out) is checked separately and is not treated as consent.
- `POST /api/v1/internal/n8n/quotes/claim-and-entity-context` — machine-authenticated WF12 request; validates entity/run scope and atomically claims the run before returning context. A competing execution receives HTTP 409. The catalog context request renews the lease for the same execution. Entity context is minimized to business/company attributes. Quote price-preview, draft-save and approval-submission payloads carry `n8nExecutionId` so the backend can verify the current lease owner.
- `GET/POST /api/v1/customer-contracts/:contractId/renewal-attempts`; `GET /api/v1/renewal-attempts/:attemptId`.

## 10. Dashboard, workflow runs, notification and Communication APIs

- `GET /api/v1/dashboard/overview`, `GET /api/v1/dashboard/workflows`, `GET /api/v1/dashboard/customer-health` — role-filtered read models.
- `GET /api/v1/workflow-runs/:runId` — authenticated, role-scoped run status and sanitized failure detail. Raw input/output payloads are not exposed.
- `POST /api/v1/internal/n8n/workflow-executions/claim` — atomic claim endpoint for allowlisted T12 workflows; requires `workflowRunId`, `workflowName` and `n8nExecutionId`. The default lease is 20 minutes (`N8N_WORKFLOW_CLAIM_LEASE_SECONDS`, allowed range 60–3600); same-execution retries renew it, and a different execution can recover an expired claim.
- `POST /api/v1/internal/n8n/workflow-executions/heartbeat` — renew a non-expired lease for the current execution owner.
- `POST /api/v1/internal/n8n/workflow-executions/failure` — shared Error Handler callback; accepts a stable error category and node name only, never raw error/stack/request content. It can locate the run by `(workflowName, n8nExecutionId)` when `workflowRunId` is not available. The failure DTO allowlists WF01 (`lead-qualification`), WF08 (`UC10_DATA_CLEANING`) and WF10/WF11/WF12 persisted workflow names. WF01/WF08 may report a terminal failure before an execution claim; WF10/WF11/WF12 require current execution ownership once claimed.
- `GET /api/v1/notifications`; `POST /api/v1/notifications/:notificationId/read`.
- `POST /api/v1/internal/communication/follow-ups/:executionId/send` — service-authenticated UC06 delivery handoff. Request body is empty; the backend loads recipient, subject and message from the persisted execution payload, enforces idempotency and returns `DeliveryResult`. This endpoint is for the trusted n8n service identity, not browser-direct access.

## 11. Development-only integration

Any mock-provider endpoint is confined to development/test environments and must not be exposed as a live integration in production. API contract tests validate authorization, error behavior, idempotency, DTO fields and state transitions.
