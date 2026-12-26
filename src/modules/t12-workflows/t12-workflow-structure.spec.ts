import { compileFunction } from 'node:vm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type WorkflowNode = {
  name: string;
  type: string;
  parameters?: {
    jsCode?: string;
    url?: string;
    jsonBody?: string;
    contentType?: string;
    specifyBody?: string;
    bodyParameters?: { parameters?: Array<{ name?: string; value?: string }> };
    options?: { timeout?: number };
    conditions?: {
      conditions?: Array<{ leftValue?: string }>;
    };
  };
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
  credentials?: Record<string, { id?: string; name?: string }>;
};

type WorkflowConnection = {
  main?: Array<Array<{ node: string }>>;
};

type WorkflowExport = {
  name: string;
  nodes: WorkflowNode[];
  connections: Record<string, WorkflowConnection>;
  settings?: Record<string, unknown>;
};

const workflows = [
  'integrations/n8n/workflows/wf01-lead-qualification.json',
  'integrations/n8n/workflows/wf08-data-cleaning.json',
  'integrations/n8n/workflows/wf10-next-best-action.json',
  'integrations/n8n/workflows/wf11-sales-meeting.json',
  'integrations/n8n/workflows/wf12-quote-proposal.json',
];

function readWorkflow(path: string): WorkflowExport {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), path), 'utf8'),
  ) as WorkflowExport;
}

function readFixture<T>(path: string): T {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), path), 'utf8'),
  ) as T;
}

describe('Tuấn Anh WF01/WF08/WF10/WF11/WF12 exports', () => {
  it.each(workflows)(
    '%s has exactly 12 reachable functional nodes and one trigger',
    (path) => {
      const workflow = readWorkflow(path);
      const functionalNodes = workflow.nodes.filter(
        (node) => node.type !== 'n8n-nodes-base.stickyNote',
      );
      const triggers = functionalNodes.filter((node) =>
        /(?:webhook|Trigger)$/i.test(node.type.split('.').at(-1) ?? ''),
      );
      expect(functionalNodes).toHaveLength(12);
      expect(triggers).toHaveLength(1);

      const names = new Set(functionalNodes.map((node) => node.name));
      const trigger = triggers[0];
      if (!trigger) throw new Error(`No trigger found in ${path}`);
      const visited = new Set<string>();
      const pending: string[] = [trigger.name];
      while (pending.length > 0) {
        const current = pending.pop();
        if (!current || visited.has(current)) continue;
        visited.add(current);
        for (const output of workflow.connections[current]?.main ?? []) {
          for (const edge of output ?? []) {
            if (names.has(edge.node)) pending.push(edge.node);
          }
        }
      }
      expect(visited.size).toBe(12);

      for (const [source, output] of Object.entries(workflow.connections)) {
        expect(names.has(source)).toBe(true);
        for (const branch of output.main ?? []) {
          for (const edge of branch ?? []) {
            expect(names.has(edge.node)).toBe(true);
          }
        }
      }

      for (const node of functionalNodes) {
        if (node.type === 'n8n-nodes-base.rabbitmqTrigger') {
          expect(node.credentials?.rabbitmq?.id).toBe('CONFIGURE_AFTER_IMPORT');
        }
        if (node.type === 'n8n-nodes-base.webhook') {
          expect(node.credentials?.httpHeaderAuth?.id).toBe('CONFIGURE_AFTER_IMPORT');
        }
        if (node.type === 'n8n-nodes-base.httpRequest') {
          expect(node.parameters?.options?.timeout).toBeGreaterThan(0);
          expect(node.retryOnFail).toBe(true);
          expect(node.maxTries).toBeGreaterThanOrEqual(3);
          expect(node.waitBetweenTries).toBeGreaterThan(0);
        }
        if (node.type === 'n8n-nodes-base.if') {
          const conditions = node.parameters?.conditions?.conditions ?? [];
          expect(conditions.length).toBeGreaterThan(0);
          for (const condition of conditions) {
            expect(condition.leftValue?.startsWith('={{')).toBe(true);
            expect(condition.leftValue?.endsWith('}}')).toBe(true);
          }
        }
      }
    },
  );

  it('uses key-value JSON parameters for the WF10 entity profile request body', () => {
    const workflow = readWorkflow(
      'integrations/n8n/workflows/wf10-next-best-action.json',
    );
    const profile = workflow.nodes.find(
      (node) => node.name === 'HTTP Request: Get Entity Profile',
    );

    expect(profile?.parameters?.contentType).toBe('json');
    expect(profile?.parameters?.specifyBody).toBe('keypair');
    expect(profile?.parameters?.jsonBody).toBeUndefined();
    expect(profile?.parameters?.bodyParameters?.parameters?.map((item) => item.name)).toEqual([
      'entityType',
      'entityId',
      'workflowRunId',
      'n8nExecutionId',
    ]);
    expect(
      profile?.parameters?.bodyParameters?.parameters?.[0]?.value,
    ).toContain("Code: Validate Entity Reference");
    expect(
      profile?.parameters?.bodyParameters?.parameters?.[3]?.value,
    ).toContain("Code: Validate Entity Reference");
    expect(
      profile?.parameters?.bodyParameters?.parameters?.[3]?.value,
    ).toContain('.json.n8nExecutionId');
  });

  it('keeps the WF10 candidate-action Code node valid JavaScript', () => {
    const workflow = readWorkflow(
      'integrations/n8n/workflows/wf10-next-best-action.json',
    );
    const code = workflow.nodes.find(
      (node) => node.name === 'Code: Generate Candidate Actions',
    )?.parameters?.jsCode ?? '';

    expect(() => compileFunction(code)).not.toThrow();
  });

  it('captures WF10 execution identity in the first Code node and reuses it downstream', () => {
    const workflow = readWorkflow(
      'integrations/n8n/workflows/wf10-next-best-action.json',
    );
    const validate = workflow.nodes.find(
      (node) => node.name === 'Code: Validate Entity Reference',
    )?.parameters?.jsCode ?? '';
    const profile = workflow.nodes.find(
      (node) => node.name === 'HTTP Request: Get Entity Profile',
    );
    const followup = workflow.nodes.find(
      (node) => node.name === 'HTTP Request: Get Follow-up and Segment Context',
    );
    const action = workflow.nodes.find(
      (node) => node.name === 'Code: Validate Action',
    )?.parameters?.jsCode ?? '';
    const review = workflow.nodes.find(
      (node) => node.name === 'HTTP Request: Create Review and Notification',
    )?.parameters?.jsonBody ?? '';

    expect(validate).toContain('String($execution.id ?? \'\').trim()');
    expect(validate).toContain("if (!n8nExecutionId)");
    expect(validate).toContain('n8nExecutionId,');
    expect(profile?.parameters?.bodyParameters?.parameters?.[3]?.value).toContain(
      '.json.n8nExecutionId',
    );
    expect(followup?.parameters?.url).toContain('.json.n8nExecutionId');
    expect(action).toContain('n8nExecutionId:prep.n8nExecutionId');
    expect(review).toContain("json.n8nExecutionId");
    expect(profile?.parameters?.bodyParameters?.parameters?.[3]?.value).not.toContain(
      '$execution.id',
    );
    expect(followup?.parameters?.url).not.toContain('$execution.id');
  });

  it('keeps WF08 reviewer routing bound to pre-callback findings after the HTTP response replaces $json', () => {
    const workflow = readWorkflow(
      'integrations/n8n/workflows/wf08-data-cleaning.json',
    );
    const condition = workflow.nodes.find(
      (node) => node.name === 'IF: Manual Review Needed',
    )?.parameters?.conditions?.conditions?.[0]?.leftValue;
    const findings = workflow.nodes.find(
      (node) => node.name === 'Code: Validate Findings and Safety Flags',
    )?.parameters?.jsCode ?? '';
    const trueBranch =
      workflow.connections['IF: Manual Review Needed']?.main?.[0] ?? [];

    expect(condition).toBe(
      "={{ $node['Code: Validate Findings and Safety Flags'].json.manualReviewNeeded }}",
    );
    expect(condition).not.toBe('={{ $json.manualReviewNeeded }}');
    expect(findings).toContain('manualReviewNeeded,duplicateCandidates');
    expect(trueBranch).toContainEqual(
      expect.objectContaining({
        node: 'HTTP Request: Backend Notify Reviewer',
      }),
    );
  });

  it('does not auto-apply incomplete phone numbers in WF08', () => {
    const workflow = readWorkflow(
      'integrations/n8n/workflows/wf08-data-cleaning.json',
    );
    const code = workflow.nodes.find(
      (node) => node.name === 'Code: Detect Deterministic Issues',
    )?.parameters?.jsCode ?? '';

    expect(code).toContain('const digitCount=digitsOnly.length;');
    expect(code).toContain('assessPhone(lead.phone).normalizedPhone');
    expect(code).not.toContain('key.length>=8');
    expect(code).toContain('isNanpNumber?digitCount===11');
    expect(code).toContain("add(lead,'phone','INVALID_PHONE','HIGH',lead.phone,null");
    expect(code).toContain("add(lead,'phone','INCONSISTENT_PHONE','LOW',lead.phone,assessment.normalizedPhone");
    expect(code).not.toContain('cleaned.length>=9');
  });

  it('provides synthetic trigger/request fixtures for all five owned workflows', () => {
    const wf01 = readFixture<{
      eventType: string;
      version: number;
      data: { leadId: string; workflowRunId: string };
    }>('integrations/n8n/fixtures/wf01-qualification.event.json');
    expect(wf01.eventType).toBe('lead.qualification.requested');
    expect(wf01.version).toBe(1);
    expect(wf01.data.leadId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(wf01.data.workflowRunId).toMatch(/^[0-9a-f-]{36}$/i);

    const wf08 = readFixture<{
      eventType: string;
      version: number;
      data: { workflowRunId: string; scope: string };
    }>('integrations/n8n/fixtures/wf08-data-cleaning.event.json');
    expect(wf08.eventType).toBe('data.cleaning.requested');
    expect(wf08.version).toBe(1);
    expect(wf08.data.scope).toBe('FILTER');
    expect(wf08.data.workflowRunId).toMatch(/^[0-9a-f-]{36}$/i);

    const wf10 = readFixture<{
      entityType: string;
      entityId: string;
      workflowRunId: string;
    }>('integrations/n8n/fixtures/wf10-next-best-action.request.json');
    expect(wf10.entityType).toBe('Lead');
    expect(wf10.entityId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(wf10.workflowRunId).toMatch(/^[0-9a-f-]{36}$/i);

    const wf11 = readFixture<{
      meetingId: string;
      workflowRunId: string;
      attendeeIds: string[];
      transcript: string;
      idempotencyKey: string;
    }>('integrations/n8n/fixtures/wf11-sales-meeting.dispatch.json');
    expect(wf11.meetingId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(wf11.workflowRunId).toBe(wf11.idempotencyKey);
    expect(wf11.attendeeIds.length).toBeGreaterThan(0);
    expect(wf11.transcript).toContain('jane@example.test');

    const wf12 = readFixture<{
      workflowRunId: string;
      customerId: string;
      requestedItems: Array<{ catalogItemId: string; quantity: number }>;
      currency: string;
    }>('integrations/n8n/fixtures/wf12-quote-proposal.dispatch.json');
    expect(wf12.workflowRunId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(wf12.customerId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(wf12.requestedItems).toEqual([
      expect.objectContaining({
        catalogItemId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
        quantity: expect.any(Number),
      }),
    ]);
    expect(wf12.currency).toBe('VND');
  });

  it('uses a separate shared Error Trigger workflow with a sanitized failure callback', () => {
    const handler = readWorkflow(
      'integrations/n8n/workflows/t12-error-handler.json',
    );
    expect(
      handler.nodes.some(
        (node) => node.type === 'n8n-nodes-base.errorTrigger',
      ),
    ).toBe(true);
    const callback = handler.nodes.find(
      (node) => node.name === 'HTTP Request: Record Workflow Failure',
    );
    expect(callback?.parameters?.url).toContain('/workflow-executions/failure');
    expect(callback?.parameters?.jsonBody).toContain('errorCategory');
    expect(callback?.parameters?.jsonBody).not.toContain('error.message');
    const normalizer = handler.nodes.find(
      (node) => node.name === 'Code: Normalize Failure Event',
    )?.parameters?.jsCode ?? '';
    expect(normalizer).toContain('findWorkflowRunId(execution.data) || findWorkflowRunId(event.data)');
    expect(normalizer).toContain("['WF01','lead-qualification']");
    expect(normalizer).toContain("['WF08','UC10_DATA_CLEANING']");
    expect(handler.settings?.errorWorkflow).toBeUndefined();
  });

  it('passes the backend-redacted transcript returned by WF11 to the configured AI provider', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const builder = wf11.nodes.find(
      (node) => node.name === 'Code: Build Meeting Prompt',
    )?.parameters?.jsCode ?? '';
    expect(builder).toContain('transcript.redactedTranscript');
    expect(builder).toContain('Backend-redacted transcript is missing');
  });

  it('caps WF11 OpenRouter reasoning and requires strict meeting-analysis JSON', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const aiRequest = wf11.nodes.find(
      (node) => node.name === 'HTTP Request: AI Meeting Analysis',
    )?.parameters?.jsonBody ?? '';
    const parser = wf11.nodes.find(
      (node) => node.name === 'Code: Parse and Validate Meeting Output',
    )?.parameters?.jsCode ?? '';

    expect(aiRequest).toContain("reasoning: { effort: 'low', max_tokens: 1024, exclude: true }");
    expect(aiRequest).toContain('max_tokens: 4096');
    expect(aiRequest).toContain("type: 'json_schema'");
    expect(aiRequest).toContain("name: 'wf11_meeting_analysis'");
    expect(aiRequest).toContain('provider: { require_parameters: true }');
    expect(aiRequest).toContain('"ownerAttendeeId":{"type":["string","null"]}');
    expect(parser).toContain('finish_reason=length');
    expect(() => compileFunction(parser)).not.toThrow();
  });

  it('uses n8n execution metadata in every WF12 backend callback', () => {
    const wf12 = readWorkflow(
      'integrations/n8n/workflows/wf12-quote-proposal.json',
    );
    const callbackNames = [
      'HTTP Request: Get Customer Context',
      'HTTP Request: Get Product and Pricing Catalog',
      'HTTP Request: Backend Pricing Validation',
      'HTTP Request: Save Draft',
      'HTTP Request: Create Approval Task',
    ];

    for (const name of callbackNames) {
      const node = wf12.nodes.find((item) => item.name === name);
      expect(node).toBeDefined();
      const parameters = JSON.stringify(node?.parameters ?? {});
      expect(parameters).toContain('$execution.id');
      expect(parameters).not.toContain('$exec.id');
    }
  });

  it('unwraps the nested backend entity for WF12 proposal context', () => {
    const wf12 = readWorkflow(
      'integrations/n8n/workflows/wf12-quote-proposal.json',
    );
    const builder = wf12.nodes.find(
      (node) => node.name === 'Code: Normalize Requirements',
    )?.parameters?.jsCode ?? '';
    expect(builder).toContain('c.data?.entity||c.entity||c.data||c');
    expect(builder).toContain('sourceCustomer.companyName');
    expect(builder).toContain('sourceCustomer.companyWebsite');
    expect(builder).toContain('c.entityType||c.data?.entityType');
    expect(builder).toContain("req.leadId?'Lead':'Customer'");
  });

 

  it('preserves the WF12 proposal draft after the pricing HTTP response replaces input data', () => {
    const wf12 = readWorkflow(
      'integrations/n8n/workflows/wf12-quote-proposal.json',
    );
    const approval = wf12.nodes.find(
      (node) => node.name === 'Code: Determine Approval Requirement',
    )?.parameters?.jsCode ?? '';
    const saveDraft = wf12.nodes.find(
      (node) => node.name === 'HTTP Request: Save Draft',
    )?.parameters?.jsonBody ?? '';

    expect(approval).toContain(
      "const parsed=$node['Code: Parse Line Items'].json",
    );
    expect(approval).toContain('...parsed');
    expect(approval).toContain('pricingResult:result');
    expect(approval).toContain('Parsed proposal draft is missing required fields');
    expect(() => compileFunction(approval)).not.toThrow();

    for (const field of [
      'proposalDraft.title',
      'proposalDraft.executiveSummary',
      'proposalDraft.body',
      'proposalDraft.lineItems',
    ]) {
      expect(saveDraft).toContain(field);
    }
  });

  it('sends only catalog item IDs and quantities to WF12 pricing and draft APIs', () => {
    const wf12 = readWorkflow(
      'integrations/n8n/workflows/wf12-quote-proposal.json',
    );
    const parser = wf12.nodes.find(
      (node) => node.name === 'Code: Parse Line Items',
    )?.parameters?.jsCode ?? '';
    const promptBuilder = wf12.nodes.find(
      (node) => node.name === 'Code: Normalize Requirements',
    )?.parameters?.jsCode ?? '';

    expect(promptBuilder).toContain(
      '"lineItems":[{"catalogItemId":"...","quantity":1}]',
    );
    expect(parser).toContain(
      'lineItems:ctx.catalogItems.map(x=>({catalogItemId:x.catalogItemId,quantity:x.quantity}))',
    );
    expect(parser).not.toContain('description:x.name');

    for (const name of [
      'HTTP Request: Backend Pricing Validation',
      'HTTP Request: Save Draft',
    ]) {
      const node = wf12.nodes.find((item) => item.name === name);
      expect(node?.parameters?.jsonBody).toContain('proposalDraft.lineItems');
    }
  });

  it('preserves WF11 identifiers across the attendee-context HTTP node for downstream saves', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const builder = wf11.nodes.find(
      (node) => node.name === 'Code: Build Meeting Prompt',
    )?.parameters?.jsCode ?? '';
    for (const field of ['meetingId', 'workflowRunId', 'transcriptId', 'attendeeIds']) {
      expect(builder).toContain(field);
    }
    const parse = wf11.nodes.find(
      (node) => node.name === 'Code: Parse and Validate Meeting Output',
    )?.parameters?.jsCode ?? '';
    expect(parse).toContain('new Set(p.attendeeIds)');
    for (const name of [
      'HTTP Request: Save Meeting Summary',
      'HTTP Request: Save Meeting Action Items',
      'HTTP Request: Notify Owner and Attendees',
    ]) {
      const node = wf11.nodes.find((item) => item.name === name);
      const bodyConfiguration = JSON.stringify(node?.parameters ?? {});
      expect(bodyConfiguration).toContain('workflowRunId');
      expect(bodyConfiguration).toContain('n8nExecutionId');
    }
  });

  it('normalizes WF11 decision and risk arrays before persisting the meeting summary', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const body = wf11.nodes.find(
      (node) => node.name === 'HTTP Request: Save Meeting Summary',
    )?.parameters?.jsonBody ?? '';

    expect(body).toContain("$node['Code: Parse and Validate Meeting Output'].json");
    expect(body).toContain('value.flat(Infinity)');
    expect(body).toContain("decisions: normalizeFindings(analysis.decisions, 'decision')");
    expect(body).toContain("risks: normalizeFindings(analysis.risks, 'risk')");
    expect(body).not.toContain('decisions: $json.meetingAnalysis.decisions');
    expect(body).not.toContain('risks: $json.meetingAnalysis.risks');
  });

  it('extracts explicit Decision and Risk transcript labels as structured findings', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const parser = wf11.nodes.find(
      (node) => node.name === 'Code: Parse and Validate Meeting Output',
    )?.parameters?.jsCode ?? '';
    const start = parser.indexOf('function findingText');
    const end = parser.indexOf('const ai =');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const helpersSource = parser.slice(start, end);
    const createHelpers = compileFunction(
      helpersSource + '\nreturn { normalizeFindings, extractTranscriptFindings };',
    ) as unknown as () => {
      normalizeFindings: (items: unknown[], kind: string) => unknown[];
      extractTranscriptFindings: (transcript: string, kind: string) => unknown[];
    };
    const helpers = createHelpers();
    const transcript = [
      'Decision: Both parties agreed to prepare a technical proposal.',
      '',
      'Risk: The ERP vendor has not confirmed API compatibility.',
      'The project may be delayed until compatibility is verified.',
    ].join('\n');

    expect(helpers.normalizeFindings([{}, [], { text: '' }], 'decision')).toEqual([]);
    expect(helpers.extractTranscriptFindings(transcript, 'decision')).toEqual([
      {
        text: 'Both parties agreed to prepare a technical proposal.',
        evidence: 'Decision: Both parties agreed to prepare a technical proposal.',
      },
    ]);
    expect(helpers.extractTranscriptFindings(transcript, 'risk')).toEqual([
      {
        text: 'The ERP vendor has not confirmed API compatibility. The project may be delayed until compatibility is verified.',
        evidence: 'Risk: The ERP vendor has not confirmed API compatibility. The project may be delayed until compatibility is verified.',
      },
    ]);
  });

  it('recovers explicit decision and risk labels when AI returns empty findings', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const builder = wf11.nodes.find(
      (node) => node.name === 'Code: Build Meeting Prompt',
    )?.parameters?.jsCode ?? '';
    const parser = wf11.nodes.find(
      (node) => node.name === 'Code: Parse and Validate Meeting Output',
    )?.parameters?.jsCode ?? '';

    expect(builder).toContain('every line beginning with "Decision:" or "Decisions:"');
    expect(builder).toContain('every line beginning with "Risk:" or "Risks:"');
    expect(parser).toContain('function normalizeFindings(items, kind)');
    expect(parser).toContain('function extractTranscriptFindings(transcript, kind)');
    expect(parser).toContain("extractTranscriptFindings(transcript, 'decision')");
    expect(parser).toContain("extractTranscriptFindings(transcript, 'risk')");
    expect(() => compileFunction(parser)).not.toThrow();
  });

  it('sends only backend-supported action item fields from WF11', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const parser = wf11.nodes.find(
      (node) => node.name === 'Code: Parse and Validate Meeting Output',
    )?.parameters?.jsCode ?? '';

    expect(parser).toContain(
      'requiresConfirmation: item.requiresConfirmation !== false',
    );
    expect(parser).toContain('function mergeFindings(modelFindings, transcriptFindings)');
    expect(parser).toContain("extractTranscriptFindings(transcript, 'decision')");
    expect(parser).toContain("extractTranscriptFindings(transcript, 'risk')");
    expect(parser).not.toMatch(/status\\s*:/);
  });

  it('normalizes WF11 action-item due dates to ISO 8601 and leaves invalid values unset', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const parser = wf11.nodes.find(
      (node) => node.name === 'Code: Parse and Validate Meeting Output',
    )?.parameters?.jsCode ?? '';
    const start = parser.indexOf('function normalizeDueDate(value)');
    const end = parser.indexOf('const attendees = new Set(p.attendeeIds);');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    const createNormalizer = compileFunction(
      parser.slice(start, end) + '\nreturn normalizeDueDate;',
    ) as unknown as () => (value: unknown) => string | null;
    const normalizeDueDate = createNormalizer();

    expect(normalizeDueDate('2027-01-05')).toBe('2027-01-05T00:00:00.000Z');
    expect(normalizeDueDate('Jan 5, 2027')).toBe('2027-01-05T00:00:00.000Z');
    expect(normalizeDueDate('5 January 2027')).toBe('2027-01-05T00:00:00.000Z');
    expect(normalizeDueDate('2027-01-05T09:30:00+07:00')).toBe(
      '2027-01-05T02:30:00.000Z',
    );
    expect(normalizeDueDate('2027-02-30')).toBeNull();
    expect(normalizeDueDate('next Friday')).toBeNull();
    expect(parser).toContain('manual confirmation required');
    expect(parser).toContain('const dueDate = normalizeDueDate(item.dueDate);');
    const promptBuilder = wf11.nodes.find(
      (node) => node.name === 'Code: Build Meeting Prompt',
    )?.parameters?.jsCode ?? '';
    expect(promptBuilder).toContain(
      'date-only ISO 8601 string in YYYY-MM-DD format',
    );
    expect(() => compileFunction(parser)).not.toThrow();
  });

  it('uses n8n execution metadata in every WF11 backend callback', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const callbackNames = [
      'HTTP Request: Save Redacted Meeting Transcript',
      'HTTP Request: Get CRM Attendee Context',
      'HTTP Request: Save Meeting Summary',
      'HTTP Request: Save Meeting Action Items',
      'HTTP Request: Notify Owner and Attendees',
    ];

    for (const name of callbackNames) {
      const node = wf11.nodes.find((item) => item.name === name);
      expect(node).toBeDefined();
      const parameters = JSON.stringify(node?.parameters ?? {});
      expect(parameters).toContain('$execution.id');
      expect(parameters).not.toContain('$exec.id');
    }
  });

  it('returns native objects from every WF11 HTTP Request JSON body expression', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const jsonBodyNodes = wf11.nodes.filter(
      (node) =>
        node.type === 'n8n-nodes-base.httpRequest' &&
        node.parameters?.specifyBody === 'json',
    );

    expect(jsonBodyNodes).toHaveLength(5);
    for (const node of jsonBodyNodes) {
      expect(node.parameters?.jsonBody).toMatch(/^=\{\{\s*(?:\(|\(\(\)\s*=>)/);
      expect(node.parameters?.jsonBody).not.toContain('JSON.stringify');
      expect(node.parameters?.jsonBody).toMatch(/\}\}$/);
    }
  });

  it('routes WF11 failures to the shared error handler', () => {
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    expect(wf11.settings?.errorWorkflow).toBe('T12 Shared Error Handler');
  });

  it('keeps execution identity in the WF10 and WF11 lease-renewing context URLs', () => {
    const wf10 = readWorkflow(
      'integrations/n8n/workflows/wf10-next-best-action.json',
    );
    const wf11 = readWorkflow(
      'integrations/n8n/workflows/wf11-sales-meeting.json',
    );
    const wf10Url = wf10.nodes.find(
      (node) => node.name === 'HTTP Request: Get Follow-up and Segment Context',
    )?.parameters?.url;
    const wf11Url = wf11.nodes.find(
      (node) => node.name === 'HTTP Request: Get CRM Attendee Context',
    )?.parameters?.url;
    expect(wf10Url).toContain('&n8nExecutionId=');
    expect(wf11Url).toContain('?n8nExecutionId=');
    expect(wf10Url).toMatch(/^=\{=?.*\}\}$/);
    expect(wf11Url).toMatch(/^=\{=?.*\}\}$/);
  });

  it('keeps WF10 AI context free of free-form CRM explanations and labels', () => {
    const workflow = readWorkflow(
      'integrations/n8n/workflows/wf10-next-best-action.json',
    );
    const builder = workflow.nodes.find(
      (node) => node.name === 'Code: Generate Candidate Actions',
    )?.parameters?.jsCode ?? '';
    for (const field of [
      'qualification.reason',
      'qualification.intent',
      'score.reason',
      'sequenceName',
      'segmentName',
      'subject',
      'content',
    ]) {
      expect(builder).not.toContain(field);
    }
    expect(builder).toContain('qualificationStatus');
    expect(builder).toContain('scoreLabel');
    expect(builder).toContain('sequenceId');
    expect(builder).toContain('segmentId');
  });

  it('routes WF10 approval using the backend policy and forwards the execution identity', () => {
    const workflow = readWorkflow(
      'integrations/n8n/workflows/wf10-next-best-action.json',
    );
    const condition = workflow.nodes.find(
      (node) => node.name === 'IF: Human Approval Required',
    )?.parameters?.conditions?.conditions?.[0]?.leftValue;
    expect(condition).toContain('requiresHumanApproval');

    const callback = workflow.nodes.find(
      (node) => node.name === 'Code: Validate Action',
    )?.parameters?.jsCode ?? '';
    expect(callback).toContain('n8nExecutionId:prep.n8nExecutionId');

    const review = workflow.nodes.find(
      (node) => node.name === 'HTTP Request: Create Review and Notification',
    );
    expect(review?.parameters?.jsonBody).toContain(
      "n8nExecutionId: $('Code: Validate Entity Reference').first().json.n8nExecutionId",
    );
    expect(review?.parameters?.jsonBody).not.toContain("$node['Code: Validate Action'].json.n8nExecutionId");

    const trueBranch =
      workflow.connections['IF: Human Approval Required']?.main?.[0] ?? [];
    expect(trueBranch).toContainEqual(
      expect.objectContaining({
        node: 'HTTP Request: Create Review and Notification',
      }),
    );
  });

  it('keeps the WF12 catalog lease heartbeat URL inside one n8n expression', () => {
    const wf12 = readWorkflow(
      'integrations/n8n/workflows/wf12-quote-proposal.json',
    );
    const catalogUrl = wf12.nodes.find(
      (node) => node.name === 'HTTP Request: Get Product and Pricing Catalog',
    )?.parameters?.url;
    expect(catalogUrl).toContain('&n8nExecutionId=');
    expect(catalogUrl).toMatch(/^=\{=?.*\}\}$/);
  });

  it('keeps direct contact identifiers and free-form communication content out of AI prompts', () => {
    const checks = [
      [
        'integrations/n8n/workflows/wf01-lead-qualification.json',
        'Code: Normalize Qualification Input',
      ],
      [
        'integrations/n8n/workflows/wf10-next-best-action.json',
        'Code: Generate Candidate Actions',
      ],
      [
        'integrations/n8n/workflows/wf11-sales-meeting.json',
        'Code: Build Meeting Prompt',
      ],
      [
        'integrations/n8n/workflows/wf12-quote-proposal.json',
        'Code: Normalize Requirements',
      ],
      [
        'integrations/n8n/workflows/wf08-data-cleaning.json',
        'Code: Build Duplicate and AI Context',
      ],
    ] as const;

    for (const [path, name] of checks) {
      const workflow = readWorkflow(path);
      const node = workflow.nodes.find((item) => item.name === name);
      expect(node?.parameters?.jsCode).toBeDefined();
      const code = node?.parameters?.jsCode ?? '';
      expect(code).not.toMatch(
        /(?:lead|sourceProfile|sourceCustomer|meeting\.(?:lead|customer|attendees))\.(?:email|phone|firstName|lastName|name)\b/i,
      );
      if (path.endsWith('wf08-data-cleaning.json')) {
        expect(code).not.toMatch(/l\.(?:firstName|lastName|email|phone)\b/);
      }
    }
  });
});
