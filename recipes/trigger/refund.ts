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
