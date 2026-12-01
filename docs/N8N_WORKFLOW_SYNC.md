# Local n8n Workflow Sync

This repository keeps the n8n workflow definitions under
`integrations/n8n/workflows/`. Use the API sync command to create missing
workflows and update existing workflows without manually importing each JSON
file.

## 1. Create a separate n8n Public API key

In the local n8n UI:

1. Open **Settings → n8n API**.
2. Create an API key, for example `crm-local-workflow-sync`.
3. Grant the key permission to list/read/create/update workflows and list
   credential metadata. If the instance exposes scopes, use:
   - `workflow:list`
   - `workflow:read`
   - `workflow:create`
   - `workflow:update`
   - `workflow:activate` (needed when the instance republishes updates to
     workflows that are already published)
   - `credential:list`

The n8n Public API uses the `X-N8N-API-KEY` request header. It is available on
self-hosted n8n instances. See the official
[n8n API authentication guide](https://docs.n8n.io/api/authentication/).

## 2. Configure the local environment files

Keep backend-facing values in `.env`:

```dotenv
N8N_BASE_URL=http://localhost:5678
N8N_API_KEY=<shared-backend-n8n-secret>
```

Put n8n-only values in `.env.n8n`:

```dotenv
N8N_VERSION=2.39.8
N8N_ENCRYPTION_KEY=<existing-instance-encryption-key>
N8N_RUNNERS_AUTH_TOKEN=<fresh-32-byte-random-token>
N8N_PUBLIC_API_KEY=<your-n8n-public-api-key>
BACKEND_INTERNAL_URL=http://host.docker.internal:3000
GEMINI_API_KEY=<your-gemini-api-key>
GEMINI_MODEL=gemini-1.5-pro
```

Copy `.env.n8n.example` to `.env.n8n` if needed. Preserve the exact
`N8N_ENCRYPTION_KEY` already used by an existing n8n data volume; changing it
can make stored credentials unreadable. Generate a fresh
`N8N_RUNNERS_AUTH_TOKEN` with `openssl rand -hex 32` and do not reuse a token
that has been exposed.

The root `.env` template sets
`COMPOSE_ENV_FILES=.env,.env.n8n`, so ordinary Docker Compose commands load
both files (the second file overrides duplicate values). Add that line to an
existing local `.env` if it was created before this setup. The package scripts
load both files explicitly, with `.env.n8n` taking precedence:

```bash
pnpm n8n:sync:check
pnpm n8n:sync
```

Do not put `N8N_PUBLIC_API_KEY` in the backend `.env`; it is only used by the
local sync script. Do not reuse `N8N_API_KEY`: that is the shared secret used
by n8n workflows to authenticate requests to/from the CRM backend.

## 3. Preview and apply

From the backend repository root, use the commands above. Both scripts read
`.env` followed by `.env.n8n`.

- `n8n:sync:check` is read-only and previews the create/update actions.
- `n8n:sync` applies the synchronization.
- Existing workflows are matched by exact workflow name. The instance-specific
  workflow ID is retained, so subsequent runs update the same workflow rather
  than creating duplicates.
- The shared Error Handler is processed first. References in
  `settings.errorWorkflow` are converted from the repository's workflow name
  to the ID assigned by this n8n instance.
- Credential references are mapped to credentials already present in the
  target n8n instance, preferring the credential attached to the same node and
  otherwise matching by credential type and exact credential name. Credential
  secret values are never read or copied.
- If a credential cannot be mapped, a newly created workflow is left
  unpublished and the script reports the node that needs one-time credential
  setup in the n8n UI. A published existing workflow is skipped rather than
  having its working credential removed.
- Newly created workflows are not automatically published. Configure missing
  credentials, inspect the workflow, then publish it in n8n.
- The script never deletes workflows that are not present in the repository.
- Before updating an existing workflow, the script writes its current JSON to a
  temporary backup directory and prints that path.

If n8n contains multiple workflows with the same exact name, the script skips
that definition. Resolve the duplicate names in n8n first, then rerun the sync.

## 4. Important boundary

This synchronizes workflow definitions, not external services. RabbitMQ queues
and bindings are provisioned separately by the Docker Compose RabbitMQ
definitions. API credentials, Gemini credentials, SMTP credentials, webhook
secrets and provider settings remain configured in the n8n instance and are
not committed to workflow JSON.

For the built-in Server CLI, n8n also supports bulk import using
`n8n import:workflow --separate --input=<directory>`. That is useful for a
one-time import, but exports without stable top-level workflow IDs can create
duplicates on repeated imports; imports also deactivate workflows by default.
The API sync command above is intended for repeatable repository-to-instance
updates. See the official
[n8n CLI documentation](https://docs.n8n.io/hosting/cli-commands/).
