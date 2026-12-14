import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import handler from '../netlify/functions/leads.mjs';

const sample = {
  firstName: 'Maya', lastName: 'Shah', email: 'MAYA@example.com', company: 'Studio North',
  service: 'Workflow automation', timeline: 'Within 2 weeks',
  brief: 'We want <automation> for all of our agency project inquiries.', consent: 'yes',
};
const url = 'https://example.com/api/leads';
function post(payload, headers = {}) {
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload) });
}

test('demo does not call live providers, and validation handles malformed and abusive requests', async context => {
  context.mock.method(globalThis, 'fetch', () => assert.fail('unexpected provider call'));
  delete process.env.N8N_WEBHOOK_URL;
  delete process.env.N8N_WEBHOOK_SECRET;
  assert.deepEqual(await (await handler(new Request(url))).json(), { mode: 'demo' });
  const result = await (await handler(post(sample))).json();
  assert.equal(result.mode, 'demo');
  assert.equal(result.triage.priority, 'High');
  assert.equal((await handler(post({ ...sample, email: 'wrong' }))).status, 422);
  assert.equal((await handler(post({ ...sample, website: 'filled' }))).status, 400);
  assert.equal((await handler(post('not json'))).status, 400);
  assert.equal((await handler(post(' '.repeat(12001)))).status, 413);
  assert.equal((await handler(post(sample, { Origin: 'https://elsewhere.com' }))).status, 403);
});

test('live mode requires consent and only confirms a matching receipt', async context => {
  process.env.N8N_WEBHOOK_URL = 'https://workflow.example.com/webhook/leadrelay';
  context.after(() => {
    delete process.env.N8N_WEBHOOK_URL;
    delete process.env.N8N_WEBHOOK_SECRET;
  });
  assert.equal((await handler(new Request(url))).status, 503);
  process.env.N8N_WEBHOOK_SECRET = 'test-secret';
  let receiptMatches = true;
  const fetch = context.mock.method(globalThis, 'fetch', async (endpoint, options) => {
    assert.equal(String(endpoint), process.env.N8N_WEBHOOK_URL);
    assert.equal(options.headers['X-LeadRelay-Key'], 'test-secret');
    const body = JSON.parse(options.body);
    assert.equal(body.email, 'maya@example.com');
    assert.equal(body.consent, undefined);
    return Response.json({ ok: true, id: receiptMatches ? body.id : 'different' }, { status: 202 });
  });
  assert.equal((await handler(post({ ...sample, consent: 'no' }))).status, 422);
  assert.equal(fetch.mock.callCount(), 0);
  const accepted = await handler(post(sample));
  assert.equal(accepted.status, 202);
  assert.match((await accepted.json()).id, /^[\da-f-]{36}$/u);
  receiptMatches = false;
  assert.equal((await handler(post(sample))).status, 502);
});

const workflow = JSON.parse(readFileSync(new URL('../n8n/leadrelay.json', import.meta.url), 'utf8'));
function trace({ contact = 201, lookup = 200, note = 201, ai = 200, brief = sample.brief } = {}) {
  const nodes = new Map(workflow.nodes.map(node => [node.name, node]));
  let name = 'LeadRelay webhook';
  const calls = [];
  const memory = new Map();
  const id = '8412dce5-6b0e-43a0-9e89-67ebbf61786a';
  let item = { body: { ...sample, brief, id, receivedAt: '2026-12-15T10:00:00Z' } };
  let receipt;
  const mock = {
    'Create HubSpot contact': { statusCode: contact, body: { id: '392' } },
    'Find contact by email': { statusCode: lookup, body: { id: '392' } },
    'Save inquiry in HubSpot': { statusCode: note, body: { id: '581' } },
    'Generate triage with OpenAI': { statusCode: ai, body: { status: 'completed', output: [
      { type: 'message', role: 'assistant', content: [{ type: 'output_text',
        text: JSON.stringify({ priority: 'High', summary: 'Connect intake.', draft: 'Hi, <script> how can we help?' }) }] },
    ] } },
    'Attach AI draft to inquiry': { statusCode: 200 },
  };
  while (name) {
    const node = nodes.get(name);
    const params = node.parameters;
    const env = { $json: item, $input: { first: () => ({ json: item }) }, $: key => ({ first: () => ({ json: memory.get(key) }) }) };
    const evalExpression = value => value?.startsWith('={{ ') ? runInNewContext(value.slice(4, -3), env) : value;
    let branch = 0;
    switch (node.type.split('.').at(-1)) {
      case 'code': {
        const result = runInNewContext('(function () {' + params.jsCode + '\n})()', env);
        if (!result.length) return { calls, receipt };
        item = result[0].json;
        break;
      }
      case 'if': {
        const rule = params.conditions.conditions[0];
        const left = evalExpression(rule.leftValue);
        branch = (rule.operator.operation === 'true' ? left === true : left === rule.rightValue) ? 0 : 1;
        break;
      }
      case 'httpRequest':
        calls.push({ name, url: evalExpression(params.url), body: params.jsonBody && JSON.parse(evalExpression(params.jsonBody)) });
        item = mock[name];
        break;
      case 'respondToWebhook':
        receipt = { status: params.options.responseCode, body: evalExpression(params.responseBody), callsBefore: calls.length };
        break;
    }
    memory.set(name, item);
    name = workflow.connections[name]?.main[branch]?.[0]?.node;
  }
  return { calls, receipt };
}

test('workflow matches an existing CRM contact and stores the inquiry before AI runs', () => {
  const { calls, receipt } = trace({ contact: 409 });
  assert.equal(receipt.status, 202);
  assert.equal(receipt.callsBefore, 3);
  assert.match(calls[1].url, /maya%40example\.com\?idProperty=email$/u);
  assert.equal(calls[2].body.associations[0].to.id, '392');
  assert.match(calls[2].body.properties.hs_note_body, /&lt;automation&gt;/u);
  assert.equal(calls[3].body.store, false);
  assert.equal(JSON.parse(calls[3].body.input).email, undefined);
  assert.match(calls[4].url, /\/notes\/581$/u);
  assert.match(calls[4].body.properties.hs_note_body, /&lt;script&gt;/u);
});

test('workflow preserves manual review on AI failure and rejects unconfirmed inquiries', () => {
  const failedAI = trace({ ai: 429 });
  assert.equal(failedAI.receipt.status, 202);
  assert.match(failedAI.calls[1].body.properties.hs_note_body, /Manual review/u);
  assert.equal(failedAI.calls.some(call => call.name === 'Attach AI draft to inquiry'), false);
  assert.equal(trace({ note: 503 }).receipt.status, 502);
  assert.equal(trace({ contact: 409, lookup: 404 }).receipt.status, 502);
  assert.equal(trace({ brief: 'short' }).receipt.status, 422);
});
