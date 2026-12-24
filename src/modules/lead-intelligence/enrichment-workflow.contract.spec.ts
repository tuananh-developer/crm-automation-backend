import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('WF02 - Lead Enrichment n8n authentication contract', () => {
  const workflowPath = resolve(
    process.cwd(),
    'integrations/n8n/workflows/wf02-lead-enrichment.json',
  );
  const errorWorkflowPath = resolve(
    process.cwd(),
    'integrations/n8n/workflows/t12-error-handler.json',
  );
  let workflow: any;
  let errorWorkflow: any;

  beforeAll(() => {
    workflow = JSON.parse(readFileSync(workflowPath, 'utf8'));
    errorWorkflow = JSON.parse(readFileSync(errorWorkflowPath, 'utf8'));
  });

  const expectedCredential = {
    httpHeaderAuth: {
      id: 'CONFIGURE_AFTER_IMPORT',
      name: 'CRM Internal Webhook Header',
    },
  };

  it('keeps exactly 12 functional nodes with a RabbitMQ trigger on n8n.lead-enrichment.q', () => {
    expect(workflow.nodes).toHaveLength(12);
    const triggers = workflow.nodes.filter(
      (item: any) => item.type === 'n8n-nodes-base.rabbitmqTrigger',
    );
    expect(triggers).toHaveLength(1);
    expect(triggers[0].parameters.queue).toBe('n8n.lead-enrichment.q');
    expect(triggers[0].credentials).toEqual({
      rabbitmq: {
        id: 'CONFIGURE_AFTER_IMPORT',
        name: 'RabbitMQ account',
      },
    });
  });

  it('uses the shared n8n Header Auth credential for every backend request', () => {
    for (const name of [
      'HTTP Request: Get Lead',
      'HTTP Request: Mock Enrichment Adapter',
      'HTTP Request: Enrichment Callback',
      'HTTP Request: Backend Notification',
    ]) {
      const node = workflow.nodes.find((item: any) => item.name === name);
      expect(node).toBeDefined();
      expect(node.parameters.authentication).toBe('predefinedCredentialType');
      expect(node.parameters.nodeCredentialType).toBe('httpHeaderAuth');
      expect(node.credentials).toEqual(expectedCredential);
      expect(node.parameters.sendHeaders).toBe(true);
      expect(
        node.parameters.headerParameters?.parameters?.some(
          (header: any) => header.name.toLowerCase() === 'x-n8n-api-key',
        ),
      ).toBe(false);
    }
  });

  it('posts the enrichment result to the canonical authenticated callback and retries transient failures', () => {
    const callback = workflow.nodes.find(
      (item: any) => item.name === 'HTTP Request: Enrichment Callback',
    );
    expect(callback.parameters.url).toContain(
      '/api/v1/internal/n8n/lead-enrichment/callback',
    );
    expect(callback.parameters.url).not.toContain(
      '/api/v1/enrichment/callback',
    );
    expect(callback.retryOnFail).toBe(true);
    expect(callback.maxTries).toBeGreaterThanOrEqual(3);
    expect(callback.parameters.options.timeout).toBeGreaterThan(0);

    // Strip non-DTO top-level audit fields before sending to ValidationPipe(forbidNonWhitelisted)
    expect(callback.parameters.jsonBody).not.toBe(
      '={{ JSON.stringify($json) }}',
    );
    expect(callback.parameters.jsonBody).toContain('leadSource');
    expect(callback.parameters.jsonBody).toContain('degradedLeadRead');
    expect(callback.parameters.jsonBody).toContain('leadReadError');
  });

  it('skips and records notification explicitly when no recipient exists instead of swallowing HTTP errors', () => {
    const ifNode = workflow.nodes.find(
      (item: any) => item.name === 'IF: Partial/Failed',
    );
    expect(ifNode).toBeDefined();
    expect(ifNode.parameters.conditions.combinator).toBe('and');
    expect(ifNode.parameters.conditions.conditions).toHaveLength(2);
    expect(
      JSON.stringify(ifNode.parameters.conditions.conditions[1]),
    ).toContain('ownerId');
    expect(
      JSON.stringify(ifNode.parameters.conditions.conditions[1]),
    ).toContain('createdBy');

    const notificationNode = workflow.nodes.find(
      (item: any) => item.name === 'HTTP Request: Backend Notification',
    );
    expect(notificationNode.onError).toBeUndefined();
    expect(notificationNode.retryOnFail).toBe(true);

    const buildSummary = workflow.nodes.find(
      (item: any) => item.name === 'Code: Build Run Summary',
    );
    expect(buildSummary.parameters.jsCode).toContain('SKIPPED_NO_RECIPIENT');
    expect(buildSummary.parameters.jsCode).toContain('NOT_REQUIRED');

    const finalize = workflow.nodes.find(
      (item: any) => item.name === 'Code: Finalize Execution Output',
    );
    expect(finalize.parameters.jsCode).toContain('notificationStatus');
    expect(workflow.settings?.errorWorkflow).toBe('T12 Shared Error Handler');
  });

  it('authenticates the shared error callback through the same credential', () => {
    const callback = errorWorkflow.nodes.find(
      (item: any) => item.name === 'HTTP Request: Record Workflow Failure',
    );
    expect(callback).toBeDefined();
    expect(callback.parameters.authentication).toBe('predefinedCredentialType');
    expect(callback.parameters.nodeCredentialType).toBe('httpHeaderAuth');
    expect(callback.credentials).toEqual(expectedCredential);
    expect(callback.parameters.url).toContain(
      '/api/v1/internal/n8n/workflow-executions/failure',
    );
    expect(callback.parameters.url).not.toContain(
      '/api/v1/enrichment/callback',
    );
    expect(callback.retryOnFail).toBe(true);
  });

  it('does not embed the n8n service secret in either workflow export', () => {
    const combined = JSON.stringify([workflow, errorWorkflow]);
    expect(combined).not.toMatch(/N8N_API_KEY.*value/);
    expect(combined).not.toContain('valid-crm-n8n-secret');
  });
});
