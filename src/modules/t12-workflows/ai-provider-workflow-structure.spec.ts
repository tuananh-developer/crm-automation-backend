import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type WorkflowNode = {
  name: string;
  type: string;
  credentials?: Record<string, unknown>;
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
  'integrations/n8n/workflows/wf01-lead-qualification.json',
  'integrations/n8n/workflows/wf05-customer-360.json',
  'integrations/n8n/workflows/wf06-churn-monitoring.json',
  'integrations/n8n/workflows/wf07-customer-segmentation.json',
  'integrations/n8n/workflows/wf08-data-cleaning.json',
  'integrations/n8n/workflows/wf09-conversation-summarizer.json',
  'integrations/n8n/workflows/wf10-next-best-action.json',
  'integrations/n8n/workflows/wf11-sales-meeting.json',
  'integrations/n8n/workflows/wf12-quote-proposal.json',
  'integrations/n8n/workflows/wf13-renewal-management.json',
  'integrations/n8n/workflows/wf14-customer-feedback.json',
  'integrations/n8n/workflows/wf15-account-management.json',
] as const;

function readWorkflow(path: string): WorkflowExport {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), path), 'utf8'),
  ) as WorkflowExport;
}

describe('n8n provider-agnostic AI workflow contract', () => {
  it.each(AI_WORKFLOWS)('%s reads provider configuration from the environment', (path) => {
    const workflow = readWorkflow(path);
    const names = new Set(workflow.nodes.map((node) => node.name));
    const aiRequest = workflow.nodes.find(
      (node) =>
        node.type === 'n8n-nodes-base.httpRequest' &&
        node.parameters?.url?.includes('$env.AI_PROVIDER'),
    );

    expect(aiRequest).toBeDefined();
    expect(aiRequest?.parameters?.url).toContain('$env.AI_PROVIDER');
    expect(aiRequest?.parameters?.url).toContain(':generateContent');
    expect(aiRequest?.parameters?.url).toContain('/chat/completions');
    expect(aiRequest?.parameters?.jsonBody).toContain('$env.AI_MODEL');

    const headers = aiRequest?.parameters?.headerParameters?.parameters ?? [];
    const aiKeyHeader = headers.find((header) => header.value?.includes('$env.AI_API_KEY'));
    expect(aiKeyHeader?.value).toContain('$env.AI_API_KEY');
    expect(aiKeyHeader?.name).toBe('Authorization');
    const geminiKeyHeader = headers.find((header) => header.name === 'x-goog-api-key');
    expect(geminiKeyHeader?.value).toContain('$env.AI_API_KEY');
    expect(aiRequest?.parameters?.url).toContain('generativelanguage.googleapis.com');
    expect(aiRequest?.parameters?.url).toContain('openrouter.ai');
    expect(aiRequest?.parameters?.url).not.toContain('/messages');
    expect(aiRequest?.parameters?.jsonBody).toContain('generationConfig');
    expect(aiRequest?.parameters?.jsonBody).toContain("provider === 'openrouter'");
    const serializedWorkflow = JSON.stringify(workflow);
    expect(serializedWorkflow).not.toMatch(/AI_API_FORMAT|AI_BASE_URL|GEMINI_API_KEY|OPENROUTER_API_KEY|OPENAI_API_KEY|DEEPSEEK_API_KEY|GEMINI_MODEL/);

    const parser = workflow.nodes.find(
      (node) =>
        node.type === 'n8n-nodes-base.code' &&
        node.parameters?.jsCode?.includes('function extractAiText'),
    );
    expect(parser).toBeDefined();
    expect(parser?.parameters?.jsCode).toContain('response.choices');
    expect(parser?.parameters?.jsCode).toContain('response.candidates');

    // Every provider-aware response parser must remain valid JavaScript.
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    expect(() => new Function(parser?.parameters?.jsCode ?? '')).not.toThrow();

    // Node-name changes must not leave broken connection references.
    for (const [source, output] of Object.entries(workflow.connections)) {
      expect(names.has(source)).toBe(true);
      for (const branch of output.main ?? []) {
        for (const edge of branch ?? []) {
          expect(names.has(edge.node)).toBe(true);
        }
      }
    }
  });

  it.each(AI_WORKFLOWS)(
    '%s builds valid Gemini and OpenRouter request bodies at runtime',
    (path) => {
      const workflow = readWorkflow(path);
      const aiRequest = workflow.nodes.find(
        (node) =>
          node.type === 'n8n-nodes-base.httpRequest' &&
          node.parameters?.url?.includes('generativelanguage.googleapis.com'),
      );
      const rawExpr = String(aiRequest?.parameters?.jsonBody ?? '');
      expect(rawExpr.startsWith('={{') && rawExpr.endsWith('}}')).toBe(true);
      const exprBody = rawExpr.slice(3, -2).trim();

      const input = {
        prompt: 'QA provider contract prompt',
        normalizedSafeContent: 'QA feedback',
        contractNumber: 'QA-CONTRACT-1',
        customerId: 'qa-customer',
        renewalDate: '2027-01-01',
        urgency: 'LOW',
        amount: 100,
        workflowRunId: 'qa-run',
        leadId: 'qa-lead',
        snapshotId: 'qa-snapshot',
        score: 72,
        status: 'HEALTHY',
        evidence: ['engagement is stable'],
        breakdown: { engagement: 80 },
        missingData: [],
      };
      const lookup = (name: string) => ({
        item: {
          json:
            name === '6. Normalize Account Data'
              ? { customerId: 'qa-customer', customerName: 'QA Customer' }
              : input,
        },
        first: () => ({ json: input }),
        all: () => [{ json: input }],
      });
      const nodeLookupTarget: Record<string, unknown> = {};
      const nodeLookup = new Proxy(nodeLookupTarget, {
        get: () => ({
          json: input,
          first: () => ({ json: input }),
          all: () => [{ json: input }],
        }),
      });
      const n8nInput = {
        first: () => ({ json: input }),
        all: () => [{ json: input }],
      };

      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const evaluate = new Function(
        '$env',
        '$json',
        '$',
        '$node',
        '$input',
        `return (${exprBody});`,
      ) as (
        env: Record<string, string>,
        json: Record<string, unknown>,
        lookup: (name: string) => unknown,
        nodeLookup: Record<string, unknown>,
        n8nInput: unknown,
      ) => unknown;

      const commonEnv = {
        AI_MODEL: 'gemini-2.5-flash',
        AI_API_KEY: 'test-key',
      };
      const gemini = evaluate(
        { ...commonEnv, AI_PROVIDER: 'gemini' },
        input,
        lookup,
        nodeLookup,
        n8nInput,
      ) as {
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
        generationConfig?: { temperature?: number };
        systemInstruction?: { parts?: Array<{ text?: string }> };
      };
      expect(gemini.contents?.length).toBeGreaterThan(0);
      expect(gemini.generationConfig?.temperature).toEqual(expect.any(Number));

      const openRouter = evaluate(
        { ...commonEnv, AI_PROVIDER: 'openrouter', AI_MODEL: 'openrouter/free' },
        input,
        lookup,
        nodeLookup,
        n8nInput,
      ) as {
        model?: string;
        messages?: Array<{ role?: string; content?: string }>;
      };
      expect(openRouter.model).toBe('openrouter/free');
      expect(openRouter.messages?.length).toBeGreaterThan(0);

      if (
        path.includes('wf06-churn-monitoring') ||
        path.includes('wf07-customer-segmentation') ||
        path.includes('wf15-account-management')
      ) {
        expect(gemini.systemInstruction?.parts?.[0]?.text).toBeTruthy();
        expect(openRouter.messages?.[0]?.role).toBe('system');
      }
    },
  );

  it('normalizes Chat Completions and native Gemini text responses', () => {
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
        candidates: [
          { content: { parts: [{ text: '{"status":"QUALIFIED"}' }] } },
        ],
      }),
    ).toBe('{"status":"QUALIFIED"}');
  });
});
