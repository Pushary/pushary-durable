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
