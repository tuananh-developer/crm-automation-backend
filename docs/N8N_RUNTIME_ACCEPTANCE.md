# T12 n8n Import and Runtime Acceptance

This runbook is the operational acceptance procedure for WF01, WF08, WF10, WF11, WF12 (owned by Tuấn Anh) and WF04, WF06, WF07, WF13, WF15 (owned by Trọng). A JSON structure test does not prove that n8n can import, authenticate or execute the workflow.

## 1. Import order and shared configuration

1. Import `integrations/n8n/workflows/t12-error-handler.json` first.
2. Import the 15 business workflow exports in WF-number order:
   - WF01: `wf01-lead-qualification.json`
   - WF02: `wf02-lead-enrichment.json`
   - WF03: `wf03-lead-scoring.json`
   - WF04: `wf04-follow-up-execution.json`
   - WF05: `wf05-customer-360.json`
   - WF06: `wf06-churn-monitoring.json`
   - WF07: `wf07-customer-segmentation.json`
   - WF08: `wf08-data-cleaning.json`
   - WF09: `wf09-conversation-summarizer.json`
   - WF10: `wf10-next-best-action.json`
   - WF11: `wf11-sales-meeting.json`
   - WF12: `wf12-quote-proposal.json`
   - WF13: `wf13-renewal-management.json`
   - WF14: `wf14-customer-feedback.json`
   - WF15: `wf15-account-management.json`
3. For WF11, the export references **T12 Shared Error Handler** by name. Use the repository sync script (`pnpm n8n:sync:check` followed by `pnpm n8n:sync`): it synchronizes the Error Handler first and resolves the name to the n8n instance-specific workflow ID. Verify WF11 Settings still points to **T12 Shared Error Handler** after sync. For WF01/WF08/WF10/WF12, select the imported shared handler in Workflow Settings unless their exports declare the reference. Never assign the Error Handler to itself.
4. Every backend HTTP node reads only `BACKEND_INTERNAL_URL` from the n8n process environment. There is no hardcoded backend URL or fallback in workflow JSON. Set the required variable in `deploy/.env.production`; Compose passes it to n8n. Do not define alternate `CRM_BACKEND_URL` or `CRM_API_BASE_URL` variables. Keep an n8n **HTTP Header Auth** credential with header name `X-N8N-API-KEY` and the same secret value as backend `N8N_API_KEY`. Its display name may differ from the export label: the sync script preserves a credential ID already attached to a node, otherwise it resolves an exact name/type match or uses the only credential of that type; it refuses to guess when multiple credentials of that type exist. WF02 (UC03) and the shared Error Handler use this credential for backend requests and failure callbacks; do not rely on `$env.N8N_API_KEY` inside HTTP header expressions. Configure only `AI_PROVIDER`, `AI_MODEL` and the single `AI_API_KEY` in `deploy/.env.production` (or root `.env` locally). n8n infers provider endpoint, authentication header and request format; no `AI_API_FORMAT`, `AI_BASE_URL` or provider-specific key variables are required. WF01/WF05–WF15 share this configuration and do not require an n8n `openAiApi` credential. Keep all keys out of workflow exports. Configure the RabbitMQ credential separately. Never commit credential values or n8n instance credential IDs to workflow JSON.
5. For WF01/WF08, configure RabbitMQ credentials and confirm the queues `n8n.lead-qualification.q` and `n8n.data-cleaning.q` exist. For WF04/WF10/WF11/WF12, configure protected webhook credentials and HTTPS destinations. For WF06/WF07/WF13/WF15 (Schedule Trigger workflows), verify `N8N_API_KEY` header authentication against the internal NestJS `/api/v1/internal/n8n/...` endpoints.
6. WF08 JavaScript Code nodes generate finding IDs with `const { randomUUID } = require('crypto');`; do not depend on a global `crypto` variable. When using external Task Runners, ensure the JavaScript runner allowlist includes the Node.js built-in `crypto` module (`NODE_FUNCTION_ALLOW_BUILTIN=crypto` in the runner configuration). Setting this only on the main n8n container does not configure an external runner.

Synthetic input fixtures are version-controlled under `integrations/n8n/fixtures/`:
- `wf01-qualification.event.json`, `wf04-follow-up.dispatch.json`, `wf08-data-cleaning.event.json`
- `wf10-next-best-action.request.json`, `wf11-sales-meeting.dispatch.json`, `wf12-quote-proposal.dispatch.json`, `wf13-renewal.event.json`

All fixture identities are synthetic UUIDs and email/phone examples use non-routable test data. Use them only with disposable database records that have been seeded to match those IDs; do not replay them against a shared or production database.

## 2. Disposable-environment test matrix

Run with a disposable database, synthetic records and provider sandbox/test credentials. Do not use production customer transcripts.

| Workflow | Success case | Negative/recovery case | Required persisted evidence |
|---|---|---|---|
| WF01 | high-confidence qualification | confidence 0.80; duplicate callback | qualification, exactly one ReviewTask where required, WorkflowRun state |
| WF04 | webhook handoff triggers `POST /api/v1/internal/communication/follow-ups/:executionId/send` with `Idempotency-Key: <executionId>` | duplicate delivery attempt; SMTP transient error / `UNKNOWN` reconciliation | `FollowUpExecution` state, `CommunicationDelivery` lease/outcome |
| WF06 | scheduled scan derives canonical 0–100 churn score from DB evidence with UTC `asOfDate` | insufficient signals (`INSUFFICIENT_DATA`); duplicate HIGH-risk task replay | `CustomerChurnAssessment` row, idempotent `RETENTION` `CustomerTask` |
| WF07 | scheduled segment evaluation via Backend Rule Engine + callback summary | concurrent callback race on `WorkflowRun`; terminal-state (`CANCELLED`) guard | `CustomerSegment` memberships, `WorkflowRun` output summary, anomaly `Notification` |
| WF08 | scan with deterministic findings | stale value, unsafe field and callback retry | findings, scan state, AuditLog after approved apply |
| WF10 | allowlisted candidate actions with evidence | competing execution claim; AI provider timeout | recommendation, review/notification gate, final WorkflowRun state |
| WF11 | redacted transcript, summary and proposed action items | competing execution; provider failure | backend-redacted transcript, summary, pending action items, failure state |
| WF12 | catalog-backed quote draft | invalid catalog item/quantity; provider failure; approval required | quote price snapshot, approval state and WorkflowRun state |
| WF13 | due-contract scan saves draft; audited approval enables `PROCESSING` claim + SMTP send | unapproved/ungrounded draft routed to approval `CustomerTask`; `RETRYABLE_FAILURE` retry | `RenewalDraft` status (`APPROVED`/`SENT`/`RETRYABLE_FAILURE`), `CustomerTask`, `AuditLog` |
| WF15 | weekly strategic customer scan computes weighted 30/25/25/20 health score | operational/`RETENTION` tasks excluded from `openIssues`; duplicate `inputHash` within 5m | `AccountHealthSnapshot` row, critical-risk `CustomerTask` and owner `Notification` |

For each case, record the workflow export version/commit, n8n workflow ID, execution ID, fixture name, expected/actual result and sanitized evidence link. Include one failure execution per WF01/WF08/WF10/WF11/WF12 (including failures before any execution claim for WF01/WF08 and before the first execution claim for WF10/WF11/WF12) and confirm the shared Error Handler callback marks the matching run `FAILED` without storing provider message text or stack traces. Pre-claim failures must include the `workflowRunId`; failures from an execution that no longer owns a claimed run must be rejected.

## 3. Lease recovery checks

The default WorkflowRun claim lease is 1200 seconds. Configure `N8N_WORKFLOW_CLAIM_LEASE_SECONDS` from 60 to 3600 seconds when needed.

- Retry the same claim with the same n8n execution ID: it must be idempotent and renew the lease.
- Claim with a different execution ID while the lease is active: it must be rejected.
- Expire the lease in the disposable database, then claim from a different execution: exactly one claimant must recover the run.
- Send a heartbeat from the current owner: it must renew the lease.
- Send failure callback from a stale/non-owning execution: it must be rejected.
- Send failure callback from the current execution: the run must become `FAILED`; WF11 meeting status must also become `FAILED`.

## 4. Evidence and current status

The repository contains structural Jest checks and backend unit tests. No n8n instance/provider credentials are attached to this task, so import/activation, live AI provider calls and the runtime cases above remain **not run**. Do not mark the Import/runtime or Integration tests cells in `docs/12_ACCEPTANCE_CHECKLIST.md` complete until this evidence is recorded.
