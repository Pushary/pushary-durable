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
