import { beforeEach, expect, test } from 'vitest'
import { waitForSleep } from '@workflow/vitest'
import { getRun, resumeWebhook, start } from 'workflow/api'
import { asked, refunds, reset, service, signedCallback, until } from './fake-services'
import { refundWorkflow } from './refund'

beforeEach(reset)

const startRefund = async () => {
  const run = await start(refundWorkflow, ['customer-1', 480])
  await until(() => asked.length === 1)
  return { run, ...asked[0]! }
}

const deliver = (callbackUrl: string, request: Request) =>
  resumeWebhook(decodeURIComponent(new URL(callbackUrl).pathname.split('/').pop()!), request)

test('a yes refunds once', async () => {
  const { run, callbackUrl, correlationId } = await startRefund()
  expect(callbackUrl).toMatch(/^https:\/\/app\.example\.com\/\.well-known\/workflow\//)
  await deliver(callbackUrl, signedCallback(callbackUrl, correlationId, 'yes'))
  expect(await run.returnValue).toBe('refunded')
  expect(refunds).toEqual([{ userId: 'customer-1', amount: 480, key: correlationId }])
})

test('a no declines', async () => {
  const { run, callbackUrl, correlationId } = await startRefund()
  await deliver(callbackUrl, signedCallback(callbackUrl, correlationId, 'no'))
  expect(await run.returnValue).toBe('declined')
  expect(refunds).toEqual([])
})

test('an unsigned request does not use up the real answer', async () => {
  const { run, callbackUrl, correlationId } = await startRefund()
  await deliver(callbackUrl, signedCallback(callbackUrl, correlationId, 'yes', 'wrong'))
  await deliver(callbackUrl, signedCallback(callbackUrl, 'another-decision', 'yes'))
  await deliver(callbackUrl, signedCallback(callbackUrl, correlationId, 'yes'))
  expect(await run.returnValue).toBe('refunded')
})

test('silence times out without a refund', async () => {
  const { run } = await startRefund()
  const sleepId = await waitForSleep(run)
  await getRun(run.runId).wakeUp({ correlationIds: [sleepId] })
  expect(await run.returnValue).toBe('timed out')
  expect(refunds).toEqual([])
})

test('a stopped agent ends the run', async () => {
  service.status = 'stopped'
  const { run } = await startRefund()
  expect(await run.returnValue).toBe('stopped')
  expect(refunds).toEqual([])
})
