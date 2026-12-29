# @pushary/durable

Phone approvals for Inngest, Temporal, Vercel Workflow and Trigger.dev runs. Your workflow asks, your user taps Approve or Deny.

[Human in the loop for AI agents](https://pushary.com/human-in-the-loop?utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=readme) · [Durable workflows guide](https://pushary.com/docs/agents/adapters?utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=readme#durable-workflows-inngest-temporal-vercel-workflow) · [Report a problem](https://github.com/Pushary/pushary-durable/issues)

[![CI](https://github.com/Pushary/pushary-durable/actions/workflows/ci.yml/badge.svg)](https://github.com/Pushary/pushary-durable/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@pushary/durable)](https://www.npmjs.com/package/@pushary/durable)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## What you need

- A Pushary Partner plan, from $99 a month. [Start the trial](https://pushary.com/sign-up?from=agent&plan=partner&utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=partner-start).
- An API key from [Partner onboarding](https://pushary.com/onboarding/partner?utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=partner-start), set as `PUSHARY_API_KEY`.
- Your users install the free Pushary app ([iPhone](https://apps.apple.com/us/app/pushary/id6785677563), [Android](https://play.google.com/store/apps/details?id=com.pushary.app)). They never sign up or pay.

## What your customer gets

1. They open your connect link once. It shows your product's name and logo and connects their phone.
2. When your workflow reaches the approval step, a push notification titled with your product name arrives, such as **Acme needs your approval**. The run is parked and uses no compute while they decide, for minutes or hours.
3. They tap Approve or Deny. Pushary posts the signed answer to your callback, and your code runs the action only on a yes.

**Miss the push and Pushary calls them.** With a full-access key, turn on calls and confirm your brand name in your Pushary dashboard under **Calls**. A yes-or-no approval your customer leaves unanswered then rings their phone: "Hi Sam, this is Pushary calling for Acme." They answer out loud, and your code gets the answer as if they had tapped it. They opt in first: they turn calls on in the Pushary app and confirm their number on a free test call. A key bound to one customer never places a call. The call rings 2 minutes after the decision opens unless you set another delay. Outside the customer's calling hours (8 to 21 by default) it waits for the next window if the decision is still open then, and past their daily call limit it does not ring. With about 20 seconds of ringing and up to 3 minutes of talk, the decision must stay open, and your code must still take the answer, for at least 6 minutes after it opens. The parked run waits that long, and your callback gets a spoken answer the same way as a tapped one. Partner Launch, Growth and Scale include 30, 300 and 1,000 call minutes a month, metered past that up to a monthly spend cap you set. Calls start once your Partner plan is paid. [How calls work](https://github.com/Pushary/pushary-server#ring-the-end-user-when-nobody-answers)

Pushary hosts the phone delivery, the decision record and the [audit log](https://pushary.com/docs/agents/audit-log?utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=readme). Inngest, Temporal, Vercel Workflow or Trigger.dev keeps the parked run. Your app keeps its own sign-in, the `correlationId` to run mapping and the action itself.

## Quick start

```bash
npm i @pushary/durable
```

```ts
import { connect, createApproval, deterministicKey, resolveTimestampedApproval } from '@pushary/durable'

const config = { apiKey: process.env.PUSHARY_API_KEY! }
const { universalLink } = await connect(config, user.id) // once per user: show them this link

const { correlationId, status } = await createApproval(config, {
  externalId: user.id,
  question: 'Approve a $480 refund?',
  callbackUrl: `${process.env.PUBLIC_URL}/pushary/callback`,
  idempotencyKey: deterministicKey([runId, 'refund-approval']),
})
if (status === 'stopped') throw new Error('The agent was stopped in Pushary.') // nobody was asked, nothing to wait for
// Save correlationId against the run, then park it. Nothing runs while it waits.

const approval = resolveTimestampedApproval(rawBody, request.headers.get('pushary-signature'), process.env.PUSHARY_WEBHOOK_SECRET!)
if (approval?.approved) await resumeRun(approval.correlationId)
```

The last two lines go in your callback route. `PUSHARY_WEBHOOK_SECRET` comes from `decisions.getWebhookSecret()`.

Works with [Inngest](https://www.inngest.com), [Temporal](https://temporal.io),
[Vercel Workflow](https://vercel.com/docs/workflows) and [Trigger.dev](https://trigger.dev), or any runner that can wait on
an external event. It adds no framework dependency of its own, so it drops into
whichever one you already run.

## The shape

1. `connect(config, externalId)` once per end-user. Show them the link, they tap to
   connect their phone.
2. `createApproval(config, { callbackUrl, idempotencyKey, ... })` opens a durable
   decision and returns immediately. Put your run's
   id in `callbackUrl`, keep the `correlationId`, and park the workflow.
3. When the human answers, Pushary POSTs your `callbackUrl`. `resolveTimestampedApproval(raw,
   request.headers.get('pushary-signature'), secret)` verifies the timestamped signature,
   refuses a replay, and hands you `{ approved, answer }`.
   Resume the run, and check there that the `correlationId` is the one it asked for.

The wait is durable on Pushary's side (a decisions ledger) and on yours (the
orchestrator's snapshot), so nothing is lost across a restart.

## Try the refund callback locally

A store asks its customer to approve a refund. The customer taps **Approve**, but the delivery service sends that same answer twice. How many refunds does the store record?

From a clone of this repository, run the following with Node 24 or later:

```sh
npm install
npm run build
node examples/refund-receipt.mjs
```

The example signs test answers locally and reopens a temporary SQLite database for each delivery. Two approvals for the same decision record one simulated refund. A denial or a missing answer records zero. No phone, account, model or payment provider is needed. In a live app, enroll the customer through Partner and give your payment provider a stable refund idempotency key as well.

## Recipes

Each recipe is a small project in [`recipes/`](recipes) that you can run. Its tests use the real framework (for Trigger.dev, its SDK with a simulated server) and cover a yes, a no, silence, a very fast answer or a forged callback, and a stopped agent. No phone or account is needed:

```sh
cd recipes/temporal # or inngest, vercel-workflow, trigger
npm install
npm test
```

All four follow the same rules:

- The question closes after a day (22 hours in Trigger.dev), and the run stops waiting an hour later. Silence never refunds.
- The answer must belong to the question this run asked.
- The refund carries the decision's id as its idempotency key. If you retry the job, your payment provider sees the same key and does not pay again. Providers forget old keys (Stripe keeps them for at least 24 hours), so check before you rerun an old job.

`issueRefund` stands for your own code.

## Inngest

The run starts waiting before it asks. Inngest only sees events sent after the wait begins, so asking first can lose a very fast answer.

<!-- recipe: inngest/refund.ts -->
```ts
import { Inngest } from 'inngest'
import { createApproval, deterministicKey, resolveTimestampedApproval } from '@pushary/durable'
import { issueRefund } from './payments'

export const inngest = new Inngest({ id: 'refunds' })

async function askCustomer(userId: string, amount: number, runId: string) {
  const question = await createApproval(
    { apiKey: process.env.PUSHARY_API_KEY! },
    {
      externalId: userId,
      question: `Approve a $${amount} refund?`,
      callbackUrl: `${process.env.PUBLIC_URL}/api/pushary?runId=${encodeURIComponent(runId)}`,
      idempotencyKey: deterministicKey([runId, 'refund-approval']),
      expiresInSeconds: 24 * 60 * 60,
    },
  )
  if (question.status === 'stopped') await resumeRun(runId, question.correlationId, false)
  return question
}

async function resumeRun(runId: string, correlationId: string, approved: boolean) {
  await inngest.send({
    id: deterministicKey([correlationId, 'resolved']),
    name: 'pushary/decision.resolved',
    data: { runId, correlationId, approved },
  })
}

export const refund = inngest.createFunction(
  { id: 'refund', triggers: { event: 'app/refund.requested' } },
  async ({ event, step, runId }) => {
    const { userId, amount } = event.data

    const [answer, question] = await Promise.all([
      step.waitForEvent('wait-for-answer', {
        event: 'pushary/decision.resolved',
        timeout: '25h',
        if: `async.data.runId == "${runId}"`,
      }),
      step.run('ask-customer', () => askCustomer(userId, amount, runId)),
    ])

    if (question.status === 'stopped') return 'stopped'
    if (!answer) return 'timed out'
    if (answer.data.correlationId !== question.correlationId || !answer.data.approved) return 'declined'

    await step.run('refund', () => issueRefund(userId, amount, question.correlationId))
    return 'refunded'
  },
)

export async function POST(request: Request) {
  const approval = resolveTimestampedApproval(
    await request.text(),
    request.headers.get('pushary-signature'),
    process.env.PUSHARY_WEBHOOK_SECRET!,
  )
  if (!approval) return new Response('bad signature', { status: 401 })

  const runId = new URL(request.url).searchParams.get('runId')
  if (!runId) return new Response('missing runId', { status: 400 })

  await resumeRun(runId, approval.correlationId, approval.approved)
  return new Response('ok')
}
```

Serve `refund` as usual and mount `POST` at `/api/pushary`. If Pushary cannot be reached after Inngest's own retries, the run ends when its wait does, without a refund.

## Temporal

The Activities talk to Pushary and to your payment provider:

<!-- recipe: temporal/activities.ts -->
```ts
import { createApproval, deterministicKey } from '@pushary/durable'

export { issueRefund } from './payments'

export async function askCustomer(userId: string, amount: number, workflowId: string, runId: string) {
  return createApproval(
    { apiKey: process.env.PUSHARY_API_KEY! },
    {
      externalId: userId,
      question: `Approve a $${amount} refund?`,
      callbackUrl: `${process.env.PUBLIC_URL}/api/pushary?workflowId=${encodeURIComponent(workflowId)}`,
      idempotencyKey: deterministicKey([runId, 'refund-approval']),
      expiresInSeconds: 24 * 60 * 60,
    },
  )
}
```

The Workflow asks, then waits for a Signal. A Workflow cannot use the network or Node's `crypto`, so import the Activities as a type and call them through `proxyActivities`:

<!-- recipe: temporal/workflow.ts -->
```ts
import { condition, defineSignal, proxyActivities, setHandler, workflowInfo } from '@temporalio/workflow'
import type * as activities from './activities'

const { askCustomer } = proxyActivities<typeof activities>({ startToCloseTimeout: '30 seconds', scheduleToCloseTimeout: '10 minutes' })
const { issueRefund } = proxyActivities<typeof activities>({ startToCloseTimeout: '30 seconds' })

export const customerAnswered = defineSignal<[{ correlationId: string; approved: boolean }]>('customerAnswered')

export async function refundWorkflow(userId: string, amount: number) {
  const { workflowId, runId } = workflowInfo()
  const answers = new Map<string, boolean>()
  setHandler(customerAnswered, ({ correlationId, approved }) => {
    if (!answers.has(correlationId)) answers.set(correlationId, approved)
  })

  const { correlationId, status } = await askCustomer(userId, amount, workflowId, runId)
  if (status === 'stopped') return 'stopped'

  const answered = await condition(() => answers.has(correlationId), '25 hours')
  if (!answered) return 'timed out'
  if (!answers.get(correlationId)) return 'declined'

  await issueRefund(userId, amount, correlationId)
  return 'refunded'
}
```

The callback route, mounted at `/api/pushary`, checks the signature and sends the Signal. An answer for a run that already ended is accepted and ignored. If the question cannot be asked within ten minutes, the Workflow fails:

<!-- recipe: temporal/callback.ts -->
```ts
import { Client, Connection, WorkflowNotFoundError } from '@temporalio/client'
import { resolveTimestampedApproval } from '@pushary/durable'
import { customerAnswered } from './workflow'

const client = new Client({ connection: Connection.lazy({ address: process.env.TEMPORAL_ADDRESS }) })

export async function POST(request: Request) {
  const approval = resolveTimestampedApproval(
    await request.text(),
    request.headers.get('pushary-signature'),
    process.env.PUSHARY_WEBHOOK_SECRET!,
  )
  if (!approval) return new Response('bad signature', { status: 401 })

  const workflowId = new URL(request.url).searchParams.get('workflowId')
  if (!workflowId) return new Response('missing workflowId', { status: 400 })

  try {
    await client.workflow.getHandle(workflowId).signal(customerAnswered, {
      correlationId: approval.correlationId,
      approved: approval.approved,
    })
  } catch (error) {
    if (!(error instanceof WorkflowNotFoundError)) throw error
  }
  return new Response('ok')
}
```

## Vercel Workflow

A `'use workflow'` function cannot use the network or Node's `crypto`, so the calls to `@pushary/durable` live in `'use step'` functions. Pushary posts straight to the run's own webhook, so there is no callback route to write. Set `PUBLIC_URL` to the public domain of the environment the run is in, or to an HTTPS tunnel on your machine: Vercel's Standard Protection blocks the generated deployment address that `webhook.url` contains.

<!-- recipe: vercel-workflow/refund.ts -->
```ts
import { createWebhook, getWorkflowMetadata, sleep } from 'workflow'
import { createApproval, deterministicKey, resolveTimestampedApproval } from '@pushary/durable'
import { issueRefund } from './payments'

async function askCustomer(userId: string, amount: number, webhookUrl: string, runId: string) {
  'use step'
  return createApproval(
    { apiKey: process.env.PUSHARY_API_KEY! },
    {
      externalId: userId,
      question: `Approve a $${amount} refund?`,
      callbackUrl: `${process.env.PUBLIC_URL}${new URL(webhookUrl).pathname}`,
      idempotencyKey: deterministicKey([runId, 'refund-approval']),
      expiresInSeconds: 24 * 60 * 60,
    },
  )
}

async function readAnswer(request: Request) {
  'use step'
  return resolveTimestampedApproval(
    await request.text(),
    request.headers.get('pushary-signature'),
    process.env.PUSHARY_WEBHOOK_SECRET!,
  )
}

async function refundCustomer(userId: string, amount: number, correlationId: string) {
  'use step'
  await issueRefund(userId, amount, correlationId)
}

export async function refundWorkflow(userId: string, amount: number) {
  'use workflow'
  const { workflowRunId } = getWorkflowMetadata()
  using webhook = createWebhook()

  const { correlationId, status } = await askCustomer(userId, amount, webhook.url, workflowRunId)
  if (status === 'stopped') return 'stopped'

  const deadline = sleep('25h').then(() => null)
  while (true) {
    const request = await Promise.race([webhook, deadline])
    if (!request) return 'timed out'

    const answer = await readAnswer(request)
    if (answer?.correlationId !== correlationId) continue
    if (!answer.approved) return 'declined'

    await refundCustomer(userId, amount, correlationId)
    return 'refunded'
  }
}
```

Anyone who learns the webhook's address can post to it. The run therefore ignores a request without a valid Pushary signature and keeps waiting for the real answer.

## Trigger.dev

A [wait token](https://trigger.dev/docs/wait-for-token) pauses the run without compute. Pushary posts the answer straight to the token's own address, so you write no callback route and need no public URL, also with `trigger dev` on your machine. Install `@pushary/server` next to `@pushary/durable`, and set `PUSHARY_API_KEY` in your Trigger.dev environment.

<!-- recipe: trigger/refund.ts -->
```ts
import { task, wait } from '@trigger.dev/sdk'
import { createApproval, deterministicKey } from '@pushary/durable'
import { createPusharyServer, isApproved } from '@pushary/server'
import { issueRefund } from './payments'

export const refund = task({
  id: 'refund',
  run: async ({ userId, amount }: { userId: string; amount: number }, { ctx }) => {
    const apiKey = process.env.PUSHARY_API_KEY!
    const idempotencyKey = deterministicKey([ctx.run.id, 'refund-approval'])

    const token = await wait.createToken({ timeout: '23h', idempotencyKey })
    const question = await createApproval(
      { apiKey },
      {
        externalId: userId,
        question: `Approve a $${amount} refund?`,
        callbackUrl: token.url,
        idempotencyKey,
        expiresInSeconds: 22 * 60 * 60,
      },
    )
    if (question.status === 'stopped') return 'stopped'

    await wait.forToken(token)

    const decision = await createPusharyServer({ apiKey }).decisions.get(question.correlationId)
    if (!decision.answered) return 'timed out'
    if (!isApproved(decision)) return 'declined'

    await issueRefund(userId, amount, question.correlationId)
    return 'refunded'
  },
})
```

The post only wakes the run. The answer comes from Pushary itself, so a forged post refunds nobody, and a yes still counts if its post was lost. Keep the token's address private: a forged post ends the wait early, and a later yes is then ignored.

A retry in Trigger.dev starts the function from the top. On some plans and in the sandbox, Pushary remembers a question's key for only 24 hours, so the question closes after 22 hours and the wait after 23. That leaves an hour for retries.

If you replay a run in the Trigger.dev dashboard, that is a new run: it asks again and can refund again. A retry of the same run within that time does neither. On a self-hosted server, Pushary must be able to reach the token's address over public HTTPS.

## API

- `connect(config, externalId)`: enroll an end-user's phone, returns `EnrollResult`.
- `createApproval(config, input)`: open a durable decision, returns `{ decisionId, correlationId, reachable, ... }`.
- `createApproval` returns `status: 'stopped'` when the agent was stopped. No decision was opened and no callback will come, so end the run instead of parking it.
- `resolveTimestampedApproval(rawBody, signature, secret)`: verify the `Pushary-Signature` header and parse the callback into `{ correlationId, answer, value, approved, context? }`, or `null` if invalid. Refuses a body-only signature and a timestamp more than 300 seconds from now, so a captured callback cannot be replayed.
- `resolveApproval(rawBody, signature, secret)`: the same over the body-only `X-Pushary-Signature`, which has no replay protection. Kept for existing routes; move them to `resolveTimestampedApproval`.
- `isAffirmative(answer)`: fail-closed yes/no check for a confirm answer.
- `deterministicKey(parts)`: a stable idempotency key from your run + step ids.
- Re-exports: `verifyTimestampedWebhookSignature`, `TIMESTAMPED_SIGNATURE_HEADER`, `verifyWebhookSignature`, `parseDecisionCallback`, `SIGNATURE_HEADER`.

## Links

- [Durable workflows guide](https://pushary.com/docs/agents/adapters?utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=readme#durable-workflows-inngest-temporal-vercel-workflow) in the Pushary docs.
- [Partner plan](https://pushary.com/partners?utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=readme), from $99 a month. All plans are on the [pricing page](https://pushary.com/pricing?utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=readme).
- [Browser demo](https://pushary.com/try?utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-durable&utm_content=readme) of one approval.
- Other adapters: [Mastra](https://github.com/Pushary/pushary-mastra), [LangGraph](https://github.com/Pushary/pushary-langgraph), and the [server SDK](https://github.com/Pushary/pushary-server) this package is built on.

## License

MIT
