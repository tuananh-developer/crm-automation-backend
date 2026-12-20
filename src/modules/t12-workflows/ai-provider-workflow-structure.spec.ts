import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type WorkflowNode = {
  name: string;
  type: string;
  parameters?: {
    url?: string;
    jsonBody?: string;
    jsCode?: string;
    headerParameters?: {
      parameters?: Array<{ name: string; value?: string }>;
    };
  };
};

type WorkflowExport = {
  nodes: WorkflowNode[];
  connections: Record<string, { main?: Array<Array<{ node: string }>> }>;
};

const AI_WORKFLOWS = [
  'integrations/n8n/workflows/uc02-ai-lead-qualification.json',
  'integrations/n8n/workflows/t12-wf05-customer-360.json',
  'integrations/n8n/workflows/wf06-churn-monitoring.json',
  'integrations/n8n/workflows/wf07-customer-segmentation.json',
  'integrations/n8n/workflows/uc10-ai-crm-data-cleaning.json',
  'integrations/n8n/workflows/t12-wf09-conversation-summarizer.json',
  'integrations/n8n/workflows/t12-wf10-next-best-action.json',
  'integrations/n8n/workflows/t12-wf11-sales-meeting.json',
  'integrations/n8n/workflows/t12-wf12-quote-proposal.json',
  'integrations/n8n/workflows/wf13-renewal-management.json',
  'integrations/n8n/workflows/t12-wf14-customer-feedback.json',
  'integrations/n8n/workflows/wf15-account-management.json',
] as const;

function readWorkflow(path: string): WorkflowExport {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), path), 'utf8'),
  ) as WorkflowExport;
}

describe('n8n provider-agnostic AI workflow contract', () => {
  it.each(AI_WORKFLOWS)(
    '%s reads provider configuration from the environment',
    (path) => {
      const workflow = readWorkflow(path);
      const names = new Set(workflow.nodes.map((node) => node.name));
      const aiRequest = workflow.nodes.find(
        (node) =>
          node.type === 'n8n-nodes-base.httpRequest' &&
          node.parameters?.url?.includes('$env.AI_BASE_URL'),
      );

      expect(aiRequest).toBeDefined();
      expect(aiRequest?.parameters?.url).toContain('$env.AI_API_FORMAT');
      expect(aiRequest?.parameters?.jsonBody).toContain('$env.AI_MODEL');

      const headers = aiRequest?.parameters?.headerParameters?.parameters ?? [];
      expect(
        headers.find((header) => header.name === 'Authorization')?.value,
      ).toContain('$env.AI_API_KEY');
      expect(
        headers.find((header) => header.name === 'Authorization')?.value,
      ).toContain('$env.OPENROUTER_API_KEY');

      const parser = workflow.nodes.find(
        (node) =>
          node.type === 'n8n-nodes-base.code' &&
          node.parameters?.jsCode?.includes('function extractAiText'),
      );
      expect(parser).toBeDefined();
      expect(parser?.parameters?.jsCode).toContain('response.choices');
      expect(parser?.parameters?.jsCode).toContain('response.content');
      expect(parser?.parameters?.jsCode).toContain('response.candidates');

      // Every provider-aware response parser must remain valid JavaScript.
      /* eslint-disable @typescript-eslint/no-implied-eval */
      expect(
        () => new Function(parser?.parameters?.jsCode ?? ''),
      ).not.toThrow();
      /* eslint-enable @typescript-eslint/no-implied-eval */

      // Node-name changes must not leave broken connection references.
      for (const [source, output] of Object.entries(workflow.connections)) {
        expect(names.has(source)).toBe(true);
        for (const branch of output.main ?? []) {
          for (const edge of branch ?? []) {
            expect(names.has(edge.node)).toBe(true);
          }
        }
      }
    },
  );

  it('normalizes OpenAI-compatible, Anthropic Messages and legacy Gemini text responses', () => {
    const workflow = readWorkflow(AI_WORKFLOWS[0]);
    const parser = workflow.nodes.find(
      (node) =>
        node.type === 'n8n-nodes-base.code' &&
        node.parameters?.jsCode?.includes('function extractAiText'),
    );
    const source = parser?.parameters?.jsCode ?? '';
    const helperEnd = source.indexOf('\n\n');
    expect(helperEnd).toBeGreaterThan(0);

    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const extractAiText = new Function(
      source.slice(0, helperEnd) + '\nreturn extractAiText;',
    )() as (response: unknown) => string;

    expect(
      extractAiText({
        choices: [{ message: { content: '{"status":"QUALIFIED"}' } }],
      }),
    ).toBe('{"status":"QUALIFIED"}');

    expect(
      extractAiText({
        content: [{ type: 'text', text: '{"status":"QUALIFIED"}' }],
      }),
    ).toBe('{"status":"QUALIFIED"}');

    expect(
      extractAiText({
        candidates: [
          { content: { parts: [{ text: '{"status":"QUALIFIED"}' }] } },
        ],
      }),
    ).toBe('{"status":"QUALIFIED"}');
  });

  it.each([
    'integrations/n8n/workflows/wf06-churn-monitoring.json',
    'integrations/n8n/workflows/wf07-customer-segmentation.json',
    'integrations/n8n/workflows/wf15-account-management.json',
  ])(
    '%s omits sampling parameters for Anthropic payloads (e.g. Claude Opus 4.7+) while keeping temperature for OpenAI-compatible payloads',
    (path) => {
      const workflow = readWorkflow(path);
      const aiRequest = workflow.nodes.find(
        (node) =>
          node.type === 'n8n-nodes-base.httpRequest' &&
          node.parameters?.url?.includes('$env.AI_BASE_URL'),
      );
      const rawJsonBody = aiRequest?.parameters?.jsonBody ?? '';
      const expr = rawJsonBody.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');

      /* eslint-disable @typescript-eslint/no-implied-eval */
      const evaluateBody = new Function(
        '$env',
        '$json',
        '$',
        `return (${expr});`,
      ) as (
        env: Record<string, string | undefined>,
        json: Record<string, unknown>,
        lookup: (name: string) => { item: { json: Record<string, unknown> } },
      ) => Record<string, unknown>;
      /* eslint-enable @typescript-eslint/no-implied-eval */

      const mockJson = {
        customerId: 'cust-1',
        score: 72,
        status: 'AT_RISK',
        breakdown: {},
        evidence: [],
        missingData: [],
        snapshotId: 'snap-1',
      };
      const mockLookup = () => ({
        item: { json: { customerId: 'cust-1', customerName: 'Acme Corp' } },
      });

      const anthropicPayload = evaluateBody(
        {
          AI_PROVIDER: 'anthropic',
          ANTHROPIC_API_KEY: 'sk-ant-test',
          AI_MODEL: 'claude-opus-4-7',
        },
        mockJson,
        mockLookup,
      );
      expect(anthropicPayload.model).toBe('claude-opus-4-7');
      expect(anthropicPayload).not.toHaveProperty('temperature');
      expect(anthropicPayload).not.toHaveProperty('top_p');
      expect(anthropicPayload).not.toHaveProperty('top_k');

      const openAiPayload = evaluateBody(
        {
          AI_PROVIDER: 'openai',
          OPENAI_API_KEY: 'sk-test',
          AI_MODEL: 'gpt-4o-mini',
        },
        mockJson,
        mockLookup,
      );
      expect(openAiPayload.model).toBe('gpt-4o-mini');
      expect(typeof openAiPayload.temperature).toBe('number');
    },
  );
});
