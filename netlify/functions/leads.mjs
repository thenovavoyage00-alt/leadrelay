import { randomUUID } from 'node:crypto';

export const config = {
  path: '/api/leads',
  rateLimit: { action: 'rate_limit', windowLimit: 12, windowSize: 60, aggregateBy: ['domain', 'ip'] },
};

const services = ['CRM setup', 'Workflow automation', 'API integration', 'AI integration', 'Other'];
const timelines = ['Within 2 weeks', 'Within 1 month', 'Within 3 months', 'Exploring'];
const maxBytes = 12000;
const fixture = {
  priority: 'High',
  summary: 'Studio North wants to automate 30 weekly website inquiries, match them to HubSpot contacts, and prepare sales follow-ups within two weeks.',
  draft: 'Hi Maya, thanks for sharing your workflow. We can help connect your intake form to HubSpot and give your sales team a draft to review. What platform hosts your current form?',
};

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function readPayload(request) {
  if (!request.body) throw new SyntaxError('Missing body');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new RangeError('Request too large');
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

function normalize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const keys = ['firstName', 'lastName', 'email', 'company', 'service', 'timeline', 'brief'];
  const lead = Object.fromEntries(keys.map(key => [key, typeof input[key] === 'string' ? input[key].trim() : '']));
  lead.email = lead.email.toLowerCase();
  if (!lead.firstName || lead.firstName.length > 80 || !lead.lastName || lead.lastName.length > 80 ||
      !lead.company || lead.company.length > 120 || lead.email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(lead.email) ||
      !services.includes(lead.service) || !timelines.includes(lead.timeline) ||
      lead.brief.length < 20 || lead.brief.length > 1500) return;
  return lead;
}

export default async function handler(request) {
  const webhook = process.env.N8N_WEBHOOK_URL;
  const secret = process.env.N8N_WEBHOOK_SECRET;
  const mode = webhook || secret ? 'live' : 'demo';
  const endpoint = webhook && URL.canParse(webhook) ? new URL(webhook) : null;
  if (mode === 'live' && (!secret || endpoint?.protocol !== 'https:' || endpoint.username || endpoint.password)) {
    return json({ message: 'Intake configuration is incomplete.' }, 503);
  }

  if (request.method === 'GET') return json({ mode });
  if (request.method !== 'POST') return json({ message: 'Method not allowed.' }, 405, { Allow: 'GET, POST' });
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ message: 'Origin rejected.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return json({ message: 'Expected a JSON request.' }, 415);
  }

  let input;
  try {
    input = await readPayload(request);
  } catch (error) {
    return json({ message: error instanceof RangeError ? 'Inquiry exceeds the size limit.' : 'Invalid JSON request.' },
      error instanceof RangeError ? 413 : 400);
  }
  if (input?.website) return json({ message: 'Invalid inquiry.' }, 400);
  const lead = normalize(input);
  if (!lead || (mode === 'live' && input.consent !== 'yes')) {
    return json({ message: 'Check the required fields and complete the project brief.' }, 422);
  }

  if (mode === 'demo') return json({ ok: true, mode, triage: fixture });

  const id = randomUUID();
  try {
    const result = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-LeadRelay-Key': secret },
      body: JSON.stringify({ ...lead, id, receivedAt: new Date().toISOString() }),
      redirect: 'error',
      signal: AbortSignal.timeout(18000),
    });
    if (result.ok) {
      const receipt = await result.json();
      if (receipt.ok === true && receipt.id === id) return json({ ok: true, mode, id }, 202);
    }
  } catch {
    // Return the same receipt reference when the workflow state is uncertain.
  }
  return json({ message: 'We could not confirm this inquiry. Reference ' + id + '.' }, 502);
}
