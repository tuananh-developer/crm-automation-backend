#!/usr/bin/env node
/**
 * Synchronize integrations/n8n/workflows/*.json with a local/self-hosted n8n
 * instance through its Public API.
 *
 * Safe defaults:
 * - dry-run unless --apply is supplied
 * - match existing workflows by exact name (the exports intentionally omit
 *   instance-specific workflow IDs)
 * - preserve local credential IDs by node name/type, or resolve by
 *   credential name/type from the API's metadata-only credential list
 * - never publish newly created workflows
 * - never delete workflows that are not present in the repository
 */
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = resolve(SCRIPT_DIR, '..');
const LEGACY_WORKFLOW_NAMES_BY_CANONICAL = new Map([
  ['WF01 - Lead Qualification', ['T12-WF01 - AI CRM Lead Qualification Agent']],
  ['WF02 - Lead Enrichment', ['T12-WF02 — AI Lead Enrichment Agent']],
  ['WF03 - Lead Scoring', ['T12-WF03 — AI Lead Scoring Agent']],
  ['WF04 - Follow-up Execution', ['T12-WF04 — AI CRM Follow-up Agent']],
  ['WF05 - Customer 360', ['T12-WF05 — AI Customer 360 Agent']],
  ['WF08 - Data Cleaning', ['T12-WF08 - AI CRM Data Cleaning Agent']],
  ['WF09 - Conversation Summarizer', ['T12-WF09 — AI CRM Conversation Summarizer']],
  ['WF10 - Next Best Action', ['T12-WF10 - AI Next Best Action Agent']],
  ['WF11 - Sales Meeting', ['T12-WF11 - AI Sales Meeting Agent']],
  ['WF12 - Quote & Proposal', ['T12-WF12 - AI Quote and Proposal Agent']],
  ['WF13 - Renewal Management', ['T12-WF13 - AI Renewal Management Agent']],
  ['WF14 - Customer Feedback', ['T12-WF14 — AI Customer Feedback Agent']],
]);

const WORKFLOW_DIR = resolve(
  REPOSITORY_ROOT,
  'integrations/n8n/workflows',
);

const APPLY = process.argv.includes('--apply');
const DRY_RUN = process.argv.includes('--dry-run') || !APPLY;

if (APPLY && process.argv.includes('--dry-run')) {
  throw new Error('Choose either --apply or --dry-run, not both.');
}

const apiKey = process.env.N8N_PUBLIC_API_KEY?.trim();
if (!apiKey) {
  throw new Error(
    'N8N_PUBLIC_API_KEY is missing. Create a key in n8n Settings > n8n API and add it to .env. Do not reuse N8N_API_KEY (the webhook shared secret).',
  );
}

const configuredBaseUrl =
  process.env.N8N_API_BASE_URL?.trim() ||
  process.env.N8N_BASE_URL?.trim() ||
  'http://localhost:5678';

function makeApiRoot(value) {
  const base = new URL(value);
  if (!['http:', 'https:'].includes(base.protocol)) {
    throw new Error('N8N_BASE_URL must use http:// or https://.');
  }

  const basePath = base.pathname.replace(/\/+$/, '');
  const apiPath = basePath.endsWith('/api/v1')
    ? basePath
    : `${basePath}/api/v1`;
  return `${base.origin}${apiPath}/`;
}

const apiRoot = makeApiRoot(configuredBaseUrl);

async function apiRequest(method, relativePath, body) {
  const url = new URL(relativePath.replace(/^\/+/, ''), apiRoot);
  const headers = {
    Accept: 'application/json',
    'X-N8N-API-KEY': apiKey,
  };
  const options = {
    method,
    headers,
    signal: AbortSignal.timeout(20_000),
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const response = await fetch(url, options);
  const responseText = await response.text();
  let payload = null;

  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = responseText;
    }
  }

  if (!response.ok) {
    const detail =
      typeof payload === 'string'
        ? payload
        : payload?.message
          ? JSON.stringify(payload.message)
          : JSON.stringify(payload);
    throw new Error(
      `${method} ${url.pathname} returned HTTP ${response.status}: ${String(detail).slice(0, 800)}`,
    );
  }

  return payload;
}

async function listAll(resource) {
  const all = [];
  let cursor;

  for (let page = 0; page < 100; page += 1) {
    const params = new URLSearchParams({ limit: '250' });
    if (cursor) params.set('cursor', cursor);

    const result = await apiRequest(
      'GET',
      `${resource}?${params.toString()}`,
    );
    const rows = Array.isArray(result?.data)
      ? result.data
      : Array.isArray(result)
        ? result
        : [];

    all.push(...rows);
    cursor = result?.nextCursor || undefined;
    if (!cursor) return all;
  }

  throw new Error(`Pagination safety limit exceeded for ${resource}.`);
}

function safeFilename(value) {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 100);
}

function findCredentialForNode(node, currentNode, availableCredentials) {
  const resolved = {};
  const unresolved = [];
  const credentialFallbacks = [];

  for (const [credentialType, sourceReference] of Object.entries(
    node.credentials || {},
  )) {
    // Prefer the credential ID already attached to the corresponding node.
    // Credential display names can change without changing their instance ID.
    const existingReference = currentNode?.credentials?.[credentialType];
    if (existingReference?.id) {
      resolved[credentialType] = existingReference;
      continue;
    }

    // First try the export's credential name + type. If the name differs,
    // a sole credential of the required type is safe to map by its real ID.
    // Never guess when multiple credentials of that type exist.
    const credentialName = sourceReference?.name;
    const exactMatches = availableCredentials.filter(
      (credential) =>
        credential.type === credentialType &&
        credential.name === credentialName,
    );
    const typeMatches =
      exactMatches.length > 0
        ? exactMatches
        : availableCredentials.filter(
            (credential) => credential.type === credentialType,
          );
    const usedTypeFallback = exactMatches.length === 0;

    if (typeMatches.length === 1) {
      const matchedCredential = typeMatches[0];
      resolved[credentialType] = {
        id: matchedCredential.id,
        name: matchedCredential.name,
      };

      if (usedTypeFallback) {
        credentialFallbacks.push({
          nodeName: node.name,
          credentialType,
          sourceCredentialName: credentialName || '(unnamed)',
          matchedCredentialName: matchedCredential.name,
        });
      }
    } else {
      unresolved.push({
        nodeName: node.name,
        credentialType,
        credentialName: credentialName || '(unnamed)',
        reason: typeMatches.length > 1 ? 'ambiguous match' : 'not found',
      });
    }
  }

  return { resolved, unresolved, credentialFallbacks };
}

function prepareWorkflow(
  source,
  existing,
  credentials,
  workflowIdByName,
  knownIds,
  repositoryWorkflowNames,
) {
  const existingNodes = new Map(
    (existing?.nodes || []).map((node) => [node.name, node]),
  );
  const unresolvedCredentials = [];
  const credentialFallbacks = [];

  const nodes = source.nodes.map((node) => {
    const nextNode = structuredClone(node);
    if (!node.credentials) return nextNode;

    const { resolved, unresolved, credentialFallbacks: nodeFallbacks } =
      findCredentialForNode(
        node,
        existingNodes.get(node.name),
        credentials,
      );

    unresolvedCredentials.push(...unresolved);
    credentialFallbacks.push(...nodeFallbacks);
    if (Object.keys(resolved).length > 0) {
      nextNode.credentials = resolved;
    } else {
      // A placeholder ID from a repository export is never a valid
      // instance credential ID. Leave the node unbound until configured.
      delete nextNode.credentials;
    }
    return nextNode;
  });

  const settings = structuredClone(source.settings || {});
  if (settings.errorWorkflow) {
    const reference = String(settings.errorWorkflow);
    const resolvedId = workflowIdByName.get(reference);
    if (resolvedId) {
      settings.errorWorkflow = resolvedId;
    } else if (!knownIds.has(reference)) {
      if (DRY_RUN && repositoryWorkflowNames.has(reference)) {
        // The dependency may be created earlier in the apply pass. A dry-run
        // cannot know the instance ID that n8n will assign to it.
      } else {
        throw new Error(
          `Referenced Error Workflow "${reference}" has not been synchronized yet.`,
        );
      }
    }
  }

  const workflow = {
    name: source.name,
    nodes,
    connections: source.connections || {},
    settings,
  };

  // n8n Public API's create/update schema rejects the export-only description field.
  // Keep runtime metadata fields that its workflow endpoint accepts.
  for (const optionalField of ['staticData', 'pinData']) {
    if (Object.hasOwn(source, optionalField)) {
      workflow[optionalField] = source[optionalField];
    }
  }

  return { workflow, unresolvedCredentials, credentialFallbacks };
}

async function loadWorkflowFiles() {
  const filenames = (await readdir(WORKFLOW_DIR))
    .filter((name) => name.endsWith('.json'))
    .sort((a, b) => {
      if (a === 't12-error-handler.json') return -1;
      if (b === 't12-error-handler.json') return 1;
      return a.localeCompare(b);
    });

  if (filenames.length === 0) {
    throw new Error(`No workflow JSON files found in ${WORKFLOW_DIR}.`);
  }

  const workflows = [];
  for (const filename of filenames) {
    const fullPath = join(WORKFLOW_DIR, filename);
    const parsed = JSON.parse(await readFile(fullPath, 'utf8'));
    if (
      !parsed.name ||
      !Array.isArray(parsed.nodes) ||
      !parsed.connections ||
      !parsed.settings
    ) {
      throw new Error(`Invalid n8n workflow export: ${filename}`);
    }
    workflows.push({ filename, source: parsed });
  }

  const names = workflows.map(({ source }) => source.name);
  const duplicates = names.filter(
    (name, index) => names.indexOf(name) !== index,
  );
  if (duplicates.length > 0) {
    throw new Error(
      `Duplicate workflow names in repository exports: ${[...new Set(duplicates)].join(', ')}`,
    );
  }

  return workflows;
}

async function main() {
  console.log(`n8n API: ${apiRoot}`);
  console.log(`Mode: ${DRY_RUN ? 'DRY RUN (no changes)' : 'APPLY'}`);

  const [repositoryWorkflows, listedWorkflows, credentials] =
    await Promise.all([
      loadWorkflowFiles(),
      listAll('workflows'),
      listAll('credentials'),
    ]);
  const repositoryWorkflowNames = new Set(
    repositoryWorkflows.map(({ source }) => source.name),
  );

  const workflowsByName = new Map();
  const workflowIdByName = new Map();
  const knownIds = new Set();

  for (const listed of listedWorkflows) {
    knownIds.add(String(listed.id));
    const matches = workflowsByName.get(listed.name) || [];
    matches.push(listed);
    workflowsByName.set(listed.name, matches);
  }
  // Only names that are unique in the target instance are safe references.
  for (const [name, matches] of workflowsByName) {
    if (matches.length === 1) {
      workflowIdByName.set(name, String(matches[0].id));
    }
  }

  console.log(
    `Found ${repositoryWorkflows.length} repository workflows, ${listedWorkflows.length} n8n workflows and ${credentials.length} credential records.`,
  );

  let created = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;
  let backupDirectory;

  for (const { filename, source } of repositoryWorkflows) {
    const candidateNames = [
      source.name,
      ...(LEGACY_WORKFLOW_NAMES_BY_CANONICAL.get(source.name) || []),
    ];
    const matches = [
      ...new Map(
        candidateNames
          .flatMap((name) => workflowsByName.get(name) || [])
          .map((workflow) => [String(workflow.id), workflow]),
      ).values(),
    ];
    if (matches.length > 1) {
      console.error(
        `[SKIP] ${source.name}: ${matches.length} workflows with the same name exist in n8n. Rename/remove duplicates before syncing.`,
      );
      skipped += 1;
      continue;
    }

    const listedExisting = matches[0];
    let existing = null;

    try {
      if (listedExisting) {
        existing = await apiRequest(
          'GET',
          `workflows/${encodeURIComponent(listedExisting.id)}`,
        );
      }

      const { workflow, unresolvedCredentials, credentialFallbacks } =
        prepareWorkflow(
          source,
          existing,
          credentials,
          workflowIdByName,
          knownIds,
          repositoryWorkflowNames,
        );

      // n8n versions may expose publication state as activeVersionId;
      // older instances use active or activeVersion. Check all supported shapes
      // before deciding whether an unresolved credential can be tolerated.
      const isPublished =
        existing?.active === true ||
        Boolean(
          existing?.activeVersionId ||
            existing?.activeVersion?.versionId ||
            existing?.activeVersion,
        );
      if (isPublished && unresolvedCredentials.length > 0) {
        console.error(
          `[SKIP] ${source.name}: published workflow has credential references that could not be resolved; refusing to replace its live version without those credentials.`,
        );
        for (const item of unresolvedCredentials) {
          console.error(
            `       Missing ${item.credentialType} "${item.credentialName}" on node "${item.nodeName}" (${item.reason}).`,
          );
        }
        skipped += 1;
        continue;
      }

      const action = existing ? 'UPDATE' : 'CREATE';
      console.log(
        `[${action}] ${source.name} (${filename})${existing ? ` id=${existing.id}` : ''}`,
      );

      for (const item of credentialFallbacks) {
        console.log(
          `       Credential mapped by type: ${item.credentialType} "${item.sourceCredentialName}" -> "${item.matchedCredentialName}" on node "${item.nodeName}" (instance ID preserved).`,
        );
      }

      for (const item of unresolvedCredentials) {
        console.warn(
          `       Credential needs one-time setup: ${item.credentialType} "${item.credentialName}" on node "${item.nodeName}".`,
        );
      }

      if (DRY_RUN) {
        continue;
      }

      if (existing) {
        if (!backupDirectory) {
          backupDirectory = await mkdtemp(
            join(tmpdir(), 'crm-n8n-workflow-backup-'),
          );
        }
        const backupPath = join(
          backupDirectory,
          `${safeFilename(existing.name)}-${existing.id}.json`,
        );
        await writeFile(
          backupPath,
          `${JSON.stringify(existing, null, 2)}\n`,
          { flag: 'wx' },
        );

        await apiRequest(
          'PUT',
          `workflows/${encodeURIComponent(existing.id)}`,
          workflow,
        );
        if (listedExisting.name !== source.name) {
          workflowsByName.delete(listedExisting.name);
          workflowIdByName.delete(listedExisting.name);
          const renamedListing = { ...listedExisting, name: source.name };
          workflowsByName.set(source.name, [renamedListing]);
          workflowIdByName.set(source.name, String(existing.id));
        }
        updated += 1;
      } else {
        const createdWorkflow = await apiRequest(
          'POST',
          'workflows',
          workflow,
        );
        const createdId = createdWorkflow?.id;
        if (!createdId) {
          throw new Error(
            'n8n did not return a workflow ID after creation.',
          );
        }

        knownIds.add(String(createdId));
        workflowIdByName.set(source.name, String(createdId));
        workflowsByName.set(source.name, [
          { id: String(createdId), name: source.name },
        ]);
        created += 1;
      }
    } catch (error) {
      console.error(
        `[FAIL] ${source.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
      failed += 1;
    }
  }

  if (DRY_RUN) {
    console.log(
      '\nDry run complete. No workflows were created, updated, deleted or published.',
    );
    console.log('Run "pnpm n8n:sync" to apply the synchronization.');
  } else {
    console.log(
      `\nSync complete: ${created} created, ${updated} updated, ${skipped} skipped, ${failed} failed.`,
    );
    if (backupDirectory) {
      console.log(`Pre-update workflow backups: ${backupDirectory}`);
    }
    console.log(
      'New workflows remain unpublished. Configure any reported credentials, verify the workflow, then publish it in n8n.',
    );
  }

  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(
    `n8n workflow sync failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
