const form = document.querySelector('#lead-form');
const sample = document.querySelector('#sample');
const submit = document.querySelector('#submit');
const status = document.querySelector('#status');
const preview = document.querySelector('#preview');
const consent = document.querySelector('#consent-label');
const modeBadge = document.querySelector('#mode');

function showStatus(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
  status.hidden = false;
}

sample.addEventListener('click', () => {
  const fixture = {
    firstName: 'Maya', lastName: 'Shah', email: 'maya@example.com', company: 'Studio North',
    service: 'Workflow automation', timeline: 'Within 2 weeks',
    brief: 'We receive 30 website inquiries each week and copy them manually to HubSpot. We need automatic contact matching and a first-draft reply for our sales team.'
  };
  for (const [key, value] of Object.entries(fixture)) form.elements.namedItem(key).value = value;
  preview.hidden = true;
  status.hidden = true;
  form.elements.firstName.focus();
});

let mode;
try {
  const response = await fetch('/api/leads');
  if (!response.ok) throw new Error();
  ({ mode } = await response.json());
  if (!['demo', 'live'].includes(mode)) throw new Error();
  modeBadge.textContent = mode === 'demo' ? 'Sample-data demo' : 'Live intake';
  modeBadge.hidden = false;
  sample.hidden = mode !== 'demo';
  consent.hidden = mode !== 'live';
  consent.querySelector('input').required = mode === 'live';
  if (mode === 'demo') {
    document.querySelector('#form-help').textContent = 'Use fictional details to preview a sample CRM and AI result.';
    submit.firstChild.textContent = 'Run sample ';
  }
  submit.disabled = false;
} catch {
  showStatus('Intake is currently unavailable. Reload the page to try again.', true);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!mode || submit.disabled) return;
  status.hidden = true;
  preview.hidden = true;
  submit.disabled = true;
  sample.disabled = true;
  try {
    const response = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    if (response.status === 429) {
      showStatus('Too many submissions. Try again in a minute.', true);
      return;
    }
    const result = await response.json();
    if (!response.ok || !result.ok) {
      showStatus(result.message || 'We could not confirm the inquiry.', true);
      return;
    }
    if (result.mode === 'demo') {
      document.querySelector('#priority').textContent = result.triage.priority + ' priority · simulated';
      document.querySelector('#summary').textContent = result.triage.summary;
      document.querySelector('#draft').textContent = result.triage.draft;
      preview.hidden = false;
      showStatus('Sample complete. No contact was created.');
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) preview.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    } else {
      form.reset();
      showStatus('Inquiry received. Your reference is ' + result.id + '.');
    }
  } catch {
    showStatus('We could not confirm the submission. If it was urgent, contact the agency directly.', true);
  } finally {
    submit.disabled = false;
    sample.disabled = false;
  }
});
