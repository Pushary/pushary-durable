import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { WorkflowFailedError } from '@temporalio/client'
import { TestWorkflowEnvironment } from '@temporalio/testing'
import { Worker } from '@temporalio/worker'
import { asked, refunds, reset, service, signedCallback, until } from './fake-services'
import * as activities from './activities'
import { refundWorkflow } from './workflow'

let environment: TestWorkflowEnvironment
let worker: Worker
let running: Promise<void>
let callback: typeof import('./callback')

beforeAll(async () => {
  environment = await TestWorkflowEnvironment.createTimeSkipping()
  process.env.TEMPORAL_ADDRESS = environment.address
  callback = await import('./callback')
  worker = await Worker.create({
    connection: environment.nativeConnection,
    taskQueue: 'refunds',
    workflowsPath: fileURLToPath(new URL('./workflow.ts', import.meta.url)),
    activities,
  })
  running = worker.run()
}, 60_000)

afterAll(async () => {
  worker?.shutdown()
  await running
  await environment?.teardown()
})

beforeEach(reset)

const start = (workflowId: string) =>
  environment.client.workflow.start(refundWorkflow, { taskQueue: 'refunds', workflowId, args: ['customer-1', 480] })

test('a yes refunds once, even when the callback arrives twice', async () => {
  const run = await start('refund/yes & more')
  await until(() => asked.length === 1)
  const { callbackUrl, correlationId } = asked[0]!
  expect((await callback.POST(signedCallback(callbackUrl, correlationId, 'yes'))).status).toBe(200)
  expect((await callback.POST(signedCallback(callbackUrl, correlationId, 'yes'))).status).toBe(200)
  expect(await run.result()).toBe('refunded')
  expect(refunds).toEqual([{ userId: 'customer-1', amount: 480, key: correlationId }])
})

test('a no declines, and a later yes changes nothing', async () => {
  const run = await start('refund-no')
  await until(() => asked.length === 1)
  const { callbackUrl, correlationId } = asked[0]!
  await callback.POST(signedCallback(callbackUrl, correlationId, 'no'))
  expect(await run.result()).toBe('declined')
  expect((await callback.POST(signedCallback(callbackUrl, correlationId, 'yes'))).status).toBe(200)
  expect(refunds).toEqual([])
})

test('an answer that arrives before the ask returns is kept', async () => {
  service.onAsk = async ({ callbackUrl, correlationId }) => {
    await callback.POST(signedCallback(callbackUrl, correlationId, 'yes'))
  }
  expect(await (await start('refund-fast')).result()).toBe('refunded')
})

test('silence, a wrong signature and an answer to another question never refund', async () => {
  const run = await start('refund-silence')
  await until(() => asked.length === 1)
  const { callbackUrl, correlationId } = asked[0]!
  expect((await callback.POST(signedCallback(callbackUrl, correlationId, 'yes', 'wrong'))).status).toBe(401)
  await callback.POST(signedCallback(callbackUrl, 'another-decision', 'yes'))
  expect(await run.result()).toBe('timed out')
  expect(refunds).toEqual([])
})

test('a stopped agent ends the run', async () => {
  service.status = 'stopped'
  expect(await (await start('refund-stopped')).result()).toBe('stopped')
  expect(refunds).toEqual([])
})

test('a run that cannot ask fails instead of retrying forever', async () => {
  service.status = 'unavailable'
  await expect((await start('refund-unavailable')).result()).rejects.toThrow(WorkflowFailedError)
  expect(refunds).toEqual([])
})
