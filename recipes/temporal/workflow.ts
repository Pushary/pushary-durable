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
