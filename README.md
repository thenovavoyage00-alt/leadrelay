# LeadRelay

LeadRelay helps a small service agency stop copying project inquiries from an inbox into its CRM. An intake form captures the brief, n8n records it against the right HubSpot contact, and OpenAI prepares a priority, summary, and draft reply for a human to review.

## Try the portfolio demo

Run `npm run dev` with Node.js 22 or newer and open [localhost:8888](http://127.0.0.1:8888). Select **Load example**, then **Run sample**. The demo exercises the form and server-side validation and displays a fixed fictional triage result. It makes zero calls to HubSpot, n8n, or OpenAI. Use fictional information in the demo.

## Live workflow

```mermaid
flowchart LR
  A[Project form] --> B[Netlify Function]
  B --> C[Authenticated n8n webhook]
  C --> D[Create or find HubSpot contact]
  D --> E[Save inquiry note]
  E --> F[Confirm receipt]
  F --> G[OpenAI triage]
  G --> H[Update the same HubSpot note]
```

An existing contact is reused by email. Each submission creates an inquiry note with an individual reference. The note starts in manual review and stays readable if model output is unavailable or refused. AI has no tools or send-email action. The workflow sends the selected service, timeline, and user-written brief to OpenAI. Names, company, and email fields are kept out of that request. Details typed inside the brief will still be processed.

The browser receives a receipt after HubSpot confirms the original note. If HubSpot is unavailable or the request times out, report the displayed reference to the operator. Search the contact and note for that reference before resubmitting. A repeated submission can create another inquiry note for the same contact.

## Connect n8n, HubSpot and OpenAI

1. Import [n8n/leadrelay.json](n8n/leadrelay.json) into n8n. Use n8n Cloud or a self-hosted instance reachable over HTTPS from Netlify. Netlify hosts the site and serverless API. n8n runs on its own host.
2. In n8n, create three **Header Auth** credentials and bind them to the indicated nodes.

   | Credential | Header and value | Nodes |
   | --- | --- | --- |
   | LeadRelay | `X-LeadRelay-Key` with a long random secret | LeadRelay webhook |
   | HubSpot | `Authorization` with `Bearer <HubSpot private app token>` | Create HubSpot contact, Find contact by email, Save inquiry in HubSpot, Attach AI draft to inquiry |
   | OpenAI | `Authorization` with `Bearer <OpenAI project API key>` | Generate triage with OpenAI |

   Give the HubSpot app the `crm.objects.contacts.read` and `crm.objects.contacts.write` scopes. Use a test CRM account and an OpenAI project with API access to `gpt-4.1-mini`. The model name is in the n8n HTTP request body. Generate a webhook secret locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep the three credentials out of Git and screenshots.
3. Publish the workflow in n8n and copy the **Production URL** from the webhook node.
4. In Netlify, set `N8N_WEBHOOK_URL` to that HTTPS URL and `N8N_WEBHOOK_SECRET` to the same random secret, with Functions access. Redeploy after adding the variables. Both must be absent for sample mode. A partially configured live mode fails closed.
5. Submit a fictional live inquiry and confirm the receipt reference appears on the HubSpot note. Refresh the note after the AI step, check the draft, and submit again using the same email to confirm HubSpot uses the same contact. Confirm the raw inquiry still shows for manual review when the AI credential is temporarily unavailable in a test workflow.

The workflow export disables routine execution data saving. For debugging, enable saving and use synthetic submissions, then restore the workflow settings. Review the form and data retention with the agency before accepting customer data.

## GitHub and Netlify

Create an empty GitHub repository. If you started from the ZIP, initialize and commit it first with `git init -b main`, `git add .`, and `git commit -m "Build LeadRelay"`. Replace the example URL with the repository URL.

```powershell
git remote add origin https://github.com/YOUR-ACCOUNT/leadrelay.git
git push -u origin main
```

In Netlify, add a project by importing the GitHub repository and select `main`. Netlify reads the publish directory and Functions directory from [netlify.toml](netlify.toml). The sample demo deploys without environment variables. To keep a public portfolio demo after connecting an agency CRM, use a separate Netlify project for live mode.

## Verify the build

```powershell
npm test
npm run dev
```

The test suite covers the Netlify handler and locally exercises the workflow against simulated provider responses. The live setup above is the credentialed smoke test.

## Freelance portfolio walkthrough

1. Explain the agency’s problem in one line. Inquiries arrive in one place and the sales team does the same CRM work on every lead.
2. Run the sample on the site, then open the imported workflow and trace the contact match, inquiry note, and AI update.
3. With a connected test CRM, show a fictional inquiry from form to HubSpot. Point out how manual review handles a failed AI call. Use measured timings from your own test if you want to discuss time saved.

## Integration references

- [n8n webhook node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/)
- [HubSpot contacts API](https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/contacts/guide)
- [HubSpot notes API](https://developers.hubspot.com/docs/api-reference/legacy/crm/activities/notes/guide)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [Netlify Functions](https://docs.netlify.com/build/functions/api/)
