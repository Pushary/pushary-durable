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
