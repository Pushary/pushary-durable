import { beforeEach, expect, test, vi } from 'vitest'
import { answer, callBack, questions, refunds, reset, runTask, service, tokens } from './fake-services'
import './refund'

const requestRefund = (runId = 'run_1') => runTask('refund', { userId: 'customer-1', amount: 480 }, runId)

const firstQuestion = () =>
  vi.waitUntil(() => {
    const [question] = questions.values()
    return question
  })

beforeEach(reset)

test('a yes refunds once, even when the callback arrives twice', async () => {
  const run = requestRefund()
  const question = await firstQuestion()
  expect(question.externalId).toBe('customer-1')
  await answer(question, 'yes')
  await callBack(question, 'yes')
  expect(await run).toBe('refunded')
  expect(refunds).toEqual([{ userId: 'customer-1', amount: 480, key: question.correlationId }])
})

test('a no declines', async () => {
  const run = requestRefund()
  await answer(await firstQuestion(), 'no')
  expect(await run).toBe('declined')
  expect(refunds).toEqual([])
})

test('an answer that arrives before the ask returns is kept', async () => {
  service.onAsk = (question) => answer(question, 'yes')
  expect(await requestRefund()).toBe('refunded')
})

test('a forged callback never refunds', async () => {
  const run = requestRefund()
  await callBack(await firstQuestion(), 'yes')
  expect(await run).toBe('timed out')
  expect(refunds).toEqual([])
})

test('a stopped agent ends the run', async () => {
  service.stopped = true
  expect(await requestRefund()).toBe('stopped')
  expect(refunds).toEqual([])
})

test('silence times out without a refund', async () => {
  const run = requestRefund()
  await firstQuestion()
  for (const token of tokens.values()) token.timeOut()
  expect(await run).toBe('timed out')
  expect(refunds).toEqual([])
})

test('a yes whose callback was lost still counts when the wait ends', async () => {
  const run = requestRefund()
  Object.assign(await firstQuestion(), { status: 'answered', value: 'yes' })
  for (const token of tokens.values()) token.timeOut()
  expect(await run).toBe('refunded')
})

test('a retry after a failed payment uses the same yes', async () => {
  service.paymentFailures = 1
  service.onAsk = (question) => answer(question, 'yes')
  await expect(requestRefund()).rejects.toThrow('Refund failed with status 503')
  expect(await requestRefund()).toBe('refunded')
  expect(questions.size).toBe(1)
  expect(refunds).toHaveLength(1)
})

test('the wait ends after the question closes and an hour before Pushary forgets its key', async () => {
  const run = requestRefund()
  const question = await firstQuestion()
  const [token] = tokens.values()
  const waitHours = Number.parseInt(token!.timeout)
  expect(waitHours).toBeGreaterThan(question.expiresInSeconds / 3600)
  expect(waitHours).toBeLessThanOrEqual(23)
  await answer(question, 'no')
  await run
})

test('another run asks again', async () => {
  service.onAsk = (question) => answer(question, 'yes')
  await requestRefund('run_1')
  await requestRefund('run_2')
  expect(new Set(refunds.map(({ key }) => key)).size).toBe(2)
})
