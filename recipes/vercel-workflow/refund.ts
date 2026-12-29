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
