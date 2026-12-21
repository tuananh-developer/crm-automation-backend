# T12 n8n Import and Runtime Acceptance

This runbook is the operational acceptance procedure for all 15 T12 workflows owned by Tuấn Anh (WF01, WF08, WF10, WF11, WF12), Trường Linh (WF02, WF03, WF05, WF09, WF14) and Trọng (WF04, WF06, WF07, WF13, WF15). A JSON structure or backend contract test does not prove that n8n can import, authenticate or execute a workflow.

## 1. Import order and shared configuration

1. Import `integrations/n8n/workflows/t12-error-handler.json` first.
2. Import the business workflow exports:
   - WF01: `uc02-ai-lead-qualification.json`
   - WF02: `uc03-ai-lead-enrichment.json`
   - WF03: `uc04-ai-lead-scoring.json`
   - WF04: `uc06-follow-up-execution.json`
   - WF05: `t12-wf05-customer-360.json`
   - WF06: `wf06-churn-monitoring.json`
   - WF07: `wf07-customer-segmentation.json`
   - WF08: `uc10-ai-crm-data-cleaning.json`
   - WF09: `t12-wf09-conversation-summarizer.json`
   - WF10: `t12-wf10-next-best-action.json`
   - WF11: `t12-wf11-sales-meeting.json`
   - WF12: `t12-wf12-quote-proposal.json`
   - WF13: `wf13-renewal-management.json`
   - WF14: `t12-wf14-customer-feedback.json`
   - WF15: `wf15-account-management.json`
3. For WF11, the export references **T12 Shared Error Handler** by name. Use the repository sync script (`pnpm n8n:sync:check` followed by `pnpm n8n:sync`): it synchronizes the Error Handler first and resolves the name to the n8n instance-specific workflow ID. Verify WF11 Settings still points to **T12 Shared Error Handler** after sync. For WF01/WF08/WF10/WF12, select the imported shared handler in Workflow Settings unless their exports declare the reference. Never assign the Error Handler to itself.
4. Configure `BACKEND_INTERNAL_URL` in the n8n runtime environment. Create one n8n **HTTP Header Auth** credential named `CRM Internal Webhook Header` with header name `X-N8N-API-KEY` and the exact same secret value as backend `N8N_API_KEY`; after import, select this credential wherever a workflow node shows the `CONFIGURE_AFTER_IMPORT` placeholder. WF02 (UC03) and the shared Error Handler use this credential for backend requests and failure callbacks; do not rely on `$env.N8N_API_KEY` inside HTTP header expressions. Set `N8N_API_KEY` in the n8n runtime environment to the same secret configured in backend `N8N_API_KEY`; WF03 currently uses this environment value in exported internal-request headers, so verify the n8n environment-expression policy allows the workflow to resolve it. Configure `AI_PROVIDER`, `AI_MODEL`, optional `AI_BASE_URL`, `AI_API_FORMAT`, and the matching provider API key in the repository-root `.env`; keep all keys out of workflow exports. Configure the RabbitMQ credential separately. Never commit credential values or n8n instance credential IDs to workflow JSON.
5. Configure trigger-specific credentials and destinations:
   - RabbitMQ: WF01, WF02, WF03 and WF08. Confirm queues `n8n.lead-qualification.q`, `n8n.lead-enrichment.q`, `n8n.lead-scoring.q` and `n8n.data-cleaning.q` exist and are bound to the expected CRM events.
   - Protected webhooks: WF04, WF05, WF09, WF10, WF11, WF12 and WF14. Configure the required header-auth credentials and HTTPS destinations; verify every webhook path matches the backend dispatch allowlist.
   - Schedule Trigger workflows: WF06, WF07, WF13 and WF15. Verify `N8N_API_KEY` header authentication against the internal NestJS `/api/v1/internal/n8n/...` endpoints.
6. WF08 JavaScript Code nodes generate finding IDs with `const { randomUUID } = require('crypto');`; do not depend on a global `crypto` variable. When using external Task Runners, ensure the JavaScript runner allowlist includes the Node.js built-in `crypto` module (`NODE_FUNCTION_ALLOW_BUILTIN=crypto` in the runner configuration). Setting this only on the main n8n container does not configure an external runner.

Synthetic input fixtures are version-controlled under `integrations/n8n/fixtures/`:
- `wf01-qualification.event.json`, `wf04-follow-up.dispatch.json`, `wf08-data-cleaning.event.json`
- `wf10-next-best-action.request.json`, `wf11-sales-meeting.dispatch.json`, `wf12-quote-proposal.dispatch.json`, `wf13-renewal.event.json`

At main commit `0ccbf27`, no versioned fixture is present for WF02, WF03, WF05, WF09 or WF14. Use synthetic request payloads and disposable records for those workflows; record the sanitized input used in each runtime evidence entry. Add reusable fixtures in a separate reviewed change rather than referring to files that do not exist.

All checked-in fixture identities are synthetic UUIDs and email/phone examples use non-routable test data. Use them only with disposable database records that have been seeded to match those IDs; do not replay them against a shared or production database.

## 2. Disposable-environment test matrix

Run with a disposable database, synthetic records and provider sandbox/test credentials. Do not use production customer transcripts.

| Workflow | Success case | Negative/recovery case | Required persisted evidence |
|---|---|---|---|
| WF01 | high-confidence qualification | confidence 0.80; duplicate callback | qualification, exactly one ReviewTask where required, WorkflowRun state |
| WF02 | consume `lead.enrichment.requested`, enrich the lead and post the authenticated enrichment callback | provider timeout/429; malformed callback; idempotent replay | `LeadEnrichment`, `WorkflowRun` terminal state and notification outcome |
| WF03 | consume `lead.scoring.requested` with canonical lead, qualification, enrichment and interaction context | missing context; invalid AI result; duplicate callback | `LeadScore`, score label and `WorkflowRun` terminal state |
| WF04 | webhook handoff triggers `POST /api/v1/internal/communication/follow-ups/:executionId/send` with `Idempotency-Key: <executionId>` | duplicate delivery attempt; SMTP transient error / `UNKNOWN` reconciliation | `FollowUpExecution` state, `CommunicationDelivery` lease/outcome |
| WF05 | authenticated Customer 360 webhook claims the run and returns the aggregated customer read model | invalid webhook auth; conflicting/expired claim; missing customer or source response | `WorkflowRun` claim/terminal state and returned Customer 360 summary; confirm no direct CRM mutation |
| WF06 | scheduled scan derives canonical 0–100 churn score from DB evidence with UTC `asOfDate` | insufficient signals (`INSUFFICIENT_DATA`); duplicate HIGH-risk task replay | `CustomerChurnAssessment` row, idempotent `RETENTION` `CustomerTask` |
| WF07 | scheduled segment evaluation via Backend Rule Engine + callback summary | concurrent callback race on `WorkflowRun`; terminal-state (`CANCELLED`) guard | `CustomerSegment` memberships, `WorkflowRun` output summary, anomaly `Notification` |
| WF08 | scan with deterministic findings | stale value, unsafe field and callback retry | findings, scan state, AuditLog after approved apply |
| WF09 | authenticated transcript webhook produces a summary and proposed action items | invalid webhook auth; provider timeout or malformed summary/action payload | `ConversationSummary`, `ConversationActionItem` rows and `WorkflowRun` terminal state |
| WF10 | allowlisted candidate actions with evidence | competing execution claim; AI provider timeout | recommendation, review/notification gate, final WorkflowRun state |
| WF11 | redacted transcript, summary and proposed action items | competing execution; provider failure | backend-redacted transcript, summary, pending action items, failure state |
| WF12 | catalog-backed quote draft | invalid catalog item/quantity; provider failure; approval required | quote price snapshot, approval state and WorkflowRun state |
| WF13 | due-contract scan saves draft; audited approval enables `PROCESSING` claim + SMTP send | unapproved/ungrounded draft routed to approval `CustomerTask`; `RETRYABLE_FAILURE` retry | `RenewalDraft` status (`APPROVED`/`SENT`/`RETRYABLE_FAILURE`), `CustomerTask`, `AuditLog` |
| WF14 | authenticated customer-feedback webhook classifies feedback and posts the callback | invalid webhook auth; non-boolean `escalationRequired`; callback failure | `CustomerFeedback`, escalation `CustomerTask` when required, `WorkflowRun` and notification outcome |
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

The exact main commit `0ccbf27` passed the repository CI `Lint · Build · Test` job ([run #48509236850](https://github.com/tuananh-developer/crm-automation-backend/actions/runs/48509236850)). The repository contains source-level workflow checks and backend contract/unit tests, but these do not demonstrate n8n import, activation, credential resolution or live execution. As of main commit `0ccbf27`, this runbook does not contain a reviewed runtime evidence record covering all 15 workflows; keep each `Import/runtime` cell in `docs/12_ACCEPTANCE_CHECKLIST.md` unchecked until the workflow export SHA, n8n workflow ID, execution IDs, fixture/request, expected versus actual result and sanitized evidence link are recorded and reviewed. Open PRs #132, #133, #134 and #135 report local runtime executions for WF02, WF05, WF09 and WF14 respectively, but their claims are not main-branch acceptance until the changes are merged and the evidence is checked against the merged export SHA.
