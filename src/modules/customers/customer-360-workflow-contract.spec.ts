import * as fs from 'fs';
import * as path from 'path';

describe('WF05 Customer 360 Workflow Contract', () => {
  const workflowPath = path.resolve(
    process.cwd(),
    'integrations/n8n/workflows/wf05-customer-360.json',
  );

  let workflow: {
    name: string;
    nodes: Array<Record<string, any>>;
    connections: Record<string, any>;
    settings?: Record<string, any>;
  };

  beforeAll(() => {
    expect(fs.existsSync(workflowPath)).toBe(true);
    const rawContent = fs.readFileSync(workflowPath, 'utf-8');
    workflow = JSON.parse(rawContent);
  });

  it('conforms to the 12-functional-node T12 blueprint with one trigger and no leaked secrets', () => {
    expect(workflow.name).toBe('WF05 - Customer 360');
    const functionalNodes = workflow.nodes.filter(
      (n) => n.type !== 'n8n-nodes-base.stickyNote',
    );
    expect(functionalNodes).toHaveLength(12);

    const triggers = functionalNodes.filter((node) =>
      /(?:webhook|Trigger)$/i.test(String(node.type).split('.').at(-1) ?? ''),
    );
    expect(triggers).toHaveLength(1);

    const jsonString = JSON.stringify(workflow);
    expect(jsonString).not.toMatch(/n8n_sec_[a-zA-Z0-9_-]{10,}/);
    expect(jsonString).not.toMatch(/Bearer\s+[a-zA-Z0-9_.-]{20,}/);
    expect(jsonString).not.toContain('test-n8n-secret');
  });

  describe('Webhook Ingress Security (P1: Webhook Auth)', () => {
    it('enforces headerAuth on the Webhook trigger node with CRM Internal Webhook Header credential', () => {
      const webhookNode = workflow.nodes.find(
        (n) => n.type === 'n8n-nodes-base.webhook',
      );
      expect(webhookNode).toBeDefined();
      expect(webhookNode?.parameters?.path).toBe('t12-wf05-customer-360');
      expect(webhookNode?.parameters?.httpMethod).toBe('POST');
      expect(webhookNode?.parameters?.authentication).toBe('headerAuth');
      expect(webhookNode?.credentials?.httpHeaderAuth?.id).toBe(
        'CONFIGURE_AFTER_IMPORT',
      );
      expect(webhookNode?.credentials?.httpHeaderAuth?.name).toBe(
        'CRM Internal Webhook Header',
      );
    });
  });

  describe('Atomic Execution Claiming & Deduplication (P2: Lost-Ack Deduplication)', () => {
    it('claims the WorkflowRun atomically in CRM Profile node before downstream reads or AI provider calls', () => {
      const profileNode = workflow.nodes.find(
        (n) => n.name === 'HTTP Request: CRM Profile',
      );
      expect(profileNode).toBeDefined();
      expect(profileNode?.parameters?.method).toBe('POST');
      expect(profileNode?.parameters?.url).toContain('/360/claim-and-profile');
      expect(profileNode?.parameters?.headerParameters?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'X-N8N-API-KEY' }),
        ]),
      );
      expect(profileNode?.parameters?.jsonBody).toContain('workflowRunId:');
      expect(profileNode?.parameters?.jsonBody).toContain('n8nExecutionId:');

      // Must fail fast (no continueRegularOutput) so 401/404/409 aborts before downstream work
      expect(profileNode?.onError).toBeUndefined();
      expect(profileNode?.retryOnFail).toBe(true);
      expect(profileNode?.maxTries).toBeGreaterThanOrEqual(3);
    });

    it('wires Webhook Trigger -> Validate Customer Request -> CRM Profile claim-and-profile', () => {
      const webhookConnections =
        workflow.connections['Webhook Trigger']?.main?.[0];
      expect(webhookConnections).toContainEqual(
        expect.objectContaining({ node: 'Code: Validate Customer Request' }),
      );

      const validateConnections =
        workflow.connections['Code: Validate Customer Request']?.main?.[0];
      expect(validateConnections).toContainEqual(
        expect.objectContaining({ node: 'HTTP Request: CRM Profile' }),
      );
    });
  });

  describe('Customer Sources, Fail-Fast Integrity & Feedback Auth', () => {
    it('requests customer feedback history with X-N8N-API-KEY from the canonical route', () => {
      const feedbackNode = workflow.nodes.find(
        (n) => n.name === 'HTTP Request: Get Issue/Feedback History',
      );
      expect(feedbackNode).toBeDefined();
      expect(feedbackNode?.parameters?.method).toBe('GET');
      expect(feedbackNode?.parameters?.url).toContain('/feedback');
      expect(feedbackNode?.parameters?.headerParameters?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'X-N8N-API-KEY' }),
        ]),
      );
    });

    it('merges customer timeline with fail-fast check on missing profile or lost claim lease', () => {
      const mergeNode = workflow.nodes.find(
        (n) => n.name === 'Code: Merge Customer Timeline',
      );
      expect(mergeNode).toBeDefined();
      const jsCode = mergeNode?.parameters?.jsCode || '';
      expect(jsCode).toContain('if (profileError || !profileRes?.id)');
      expect(jsCode).toContain('getErrorStatus(segmentsRes) === 409');
      expect(jsCode).toContain('throw new Error');
      expect(jsCode).toContain('feedbackList');
    });
  });

  it('does not invent a WARM lead score when no persisted lead score exists', () => {
    const mergeNode = workflow.nodes.find(
      (n) => n.name === 'Code: Merge Customer Timeline',
    );
    const jsCode = mergeNode?.parameters?.jsCode || '';

    expect(jsCode).toContain('N/A — No recorded lead score');
    expect(jsCode).toContain("scores[0].score ?? 'N/A'");
    expect(jsCode).not.toContain("scores[0]?.label || 'WARM'");
  });

  describe('Lease Renewal, Fencing & Terminal Callback Error Handling', () => {
    it('renews execution lease in Get Segment Memberships before AI provider synthesis', () => {
      const segmentsNode = workflow.nodes.find(
        (n) => n.name === 'HTTP Request: Get Segment Memberships',
      );
      expect(segmentsNode).toBeDefined();
      expect(segmentsNode?.parameters?.url).toContain('workflowRunId=');
      expect(segmentsNode?.parameters?.url).toContain('&n8nExecutionId=');
    });

    it('passes n8nExecutionId in Save Snapshot callback and does not swallow callback errors', () => {
      const saveSnapshotNode = workflow.nodes.find(
        (n) => n.name === 'HTTP Request: Save Snapshot',
      );
      expect(saveSnapshotNode).toBeDefined();
      expect(saveSnapshotNode?.parameters?.jsonBody).toContain(
        'n8nExecutionId:',
      );
      // Terminal callback must NOT use continueRegularOutput so 401/409/500/timeouts enter Error Handler
      expect(saveSnapshotNode?.onError).toBeUndefined();
      expect(saveSnapshotNode?.continueRegularOutput).toBeFalsy();
      expect(saveSnapshotNode?.retryOnFail).toBe(true);
      expect(saveSnapshotNode?.maxTries).toBeGreaterThanOrEqual(3);
      expect(saveSnapshotNode?.parameters?.options?.timeout).toBeGreaterThan(0);
    });

    it('configures T12 Shared Error Handler for workflow failure recovery', () => {
      expect(workflow.settings?.errorWorkflow).toBe('T12 Shared Error Handler');
    });

    it('uses $execution.id, enables alwaysOutputData/executeOnce on source GET nodes, and omits evaluatedAt from callback payload', () => {
      const jsonString = JSON.stringify(workflow);
      expect(jsonString).not.toContain('$exec.id');

      const sourceGetNodes = [
        'HTTP Request: Get Interactions',
        'HTTP Request: Get Lead Intelligence History',
        'HTTP Request: Get Follow-up History',
        'HTTP Request: Get Segment Memberships',
        'HTTP Request: Get Issue/Feedback History',
      ];
      for (const name of sourceGetNodes) {
        const node = workflow.nodes.find((n) => n.name === name);
        expect(node).toBeDefined();
        expect(node?.alwaysOutputData).toBe(true);
        expect(node?.executeOnce).toBe(true);
      }

      const validateNode = workflow.nodes.find(
        (n) => n.name === 'Code: Validate Customer 360 Output',
      );
      expect(validateNode?.parameters?.jsCode).not.toContain('evaluatedAt');
    });

    it('omits sampling parameters from Anthropic Messages payload while keeping temperature for OpenAI-compatible providers', () => {
      const aiNode = workflow.nodes.find(
        (n) => n.name === 'HTTP Request: AI Customer 360 Summary',
      );
      expect(aiNode).toBeDefined();
      const rawExpr = String(aiNode?.parameters?.jsonBody ?? '');
      expect(rawExpr.startsWith('={{') && rawExpr.endsWith('}}')).toBe(true);
      const exprBody = rawExpr.slice(3, -2).trim();

      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const evalBody = new Function('$env', '$json', `return (${exprBody});`);

      const anthropicPayload = evalBody(
        {
          AI_PROVIDER: 'anthropic',
          AI_MODEL: 'claude-sonnet-4-7',
          ANTHROPIC_API_KEY: 'test-anthropic-key',
          ANTHROPIC_VERSION: '2026-10-21',
          AI_TEMPERATURE: '0.2',
          AI_MAX_TOKENS: '2048',
        },
        { prompt: 'Summarize customer 360.' },
      ) as Record<string, unknown>;

      expect(anthropicPayload).toEqual({
        model: 'claude-sonnet-4-7',
        max_tokens: 2048,
        messages: [{ role: 'user', content: 'Summarize customer 360.' }],
      });
      expect(anthropicPayload).not.toHaveProperty('temperature');
      expect(anthropicPayload).not.toHaveProperty('top_p');
      expect(anthropicPayload).not.toHaveProperty('top_k');

      const openAiCompatPayload = evalBody(
        {
          AI_PROVIDER: 'deepseek',
          AI_MODEL: 'deepseek-chat',
          DEEPSEEK_API_KEY: 'test-deepseek-key',
        },
        { prompt: 'Summarize customer 360.' },
      ) as Record<string, unknown>;

      expect(openAiCompatPayload).toEqual({
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'Summarize customer 360.' }],
        temperature: 0.2,
      });
    });
  });
});
