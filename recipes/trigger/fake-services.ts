import { randomUUID } from 'node:crypto'
import { resourceCatalog, type WaitpointTokenResult } from '@trigger.dev/core/v3'
import { type MockTaskContextOptions, runInMockTaskContext } from '@trigger.dev/core/v3/test'
import { StandardResourceCatalog } from '@trigger.dev/core/v3/workers'

const TRIGGER_URL = 'https://trigger.example.com'
process.env.PUSHARY_API_KEY = 'pk_test.sk_test'
process.env.TRIGGER_SECRET_KEY = 'tr_dev_test'
process.env.TRIGGER_API_URL = TRIGGER_URL

const catalog = new StandardResourceCatalog()
catalog.setCurrentFileContext('refund.ts', 'refund')
resourceCatalog.setGlobalResourceCatalog(catalog)

type Question = {
  correlationId: string
  externalId: string
  callbackUrl: string
  expiresInSeconds: number
  status: 'pending' | 'answered'
  value: string | null
}

class Token {
  readonly result: Promise<WaitpointTokenResult>
  readonly #settle: (result: WaitpointTokenResult) => void

  constructor(
    readonly id: string,
    readonly timeout: string,
  ) {
    const { promise, resolve } = Promise.withResolvers<WaitpointTokenResult>()
    this.result = promise
    this.#settle = resolve
  }

  complete(body: string) {
    this.#settle({ ok: true, output: body, outputType: 'application/json' })
  }

  timeOut() {
    this.#settle({ ok: false, output: JSON.stringify({ message: 'Waitpoint timed out' }), outputType: 'application/json' })
  }
}

export const questions = new Map<string, Question>()
export const tokens = new Map<string, Token>()
export const refunds: { userId: string; amount: number; key: string | null }[] = []
export const service: { stopped: boolean; paymentFailures: number; onAsk?: (question: Question) => Promise<void> } = {
  stopped: false,
  paymentFailures: 0,
}

function openQuestion(body: { idempotencyKey: string; externalId: string; callbackUrl: string; expiresInSeconds: number }): Question {
  const known = questions.get(body.idempotencyKey)
  if (known) return known
  const question: Question = { ...body, correlationId: `decision-${randomUUID()}`, status: 'pending', value: null }
  questions.set(body.idempotencyKey, question)
  return question
}

const asDecision = ({ correlationId, status, value }: Question) => ({
  decisionId: correlationId,
  correlationId,
  type: 'confirm',
  status,
  value,
  answered: status === 'answered',
})

async function answerPushary(request: Request, path: string) {
  if (request.method === 'POST' && path.endsWith('/decisions')) {
    if (service.stopped) return Response.json({ decisionId: 'stopped', correlationId: 'stopped', status: 'stopped', answered: false })
    const question = openQuestion(await request.json())
    await service.onAsk?.(question)
    return Response.json(asDecision(question))
  }
  const question = [...questions.values()].find(({ correlationId }) => path.endsWith(`/decisions/${correlationId}`))
  return question ? Response.json(asDecision(question)) : new Response('unexpected', { status: 500 })
}

async function answerTrigger(request: Request, path: string) {
  if (path === '/api/v1/waitpoints/tokens') {
    const { idempotencyKey, timeout } = await request.json()
    const id = `waitpoint_${idempotencyKey}`
    const isCached = tokens.has(id)
    if (!isCached) tokens.set(id, new Token(id, timeout))
    return Response.json({ id, isCached, url: `${TRIGGER_URL}/callback/${id}` }, { headers: { 'x-trigger-jwt': 'test' } })
  }
  if (path.startsWith('/callback/')) {
    tokens.get(path.slice('/callback/'.length))?.complete(await request.text())
    return Response.json({ success: true })
  }
  if (path.endsWith('/wait')) return Response.json({ success: true })
  return new Response('unexpected', { status: 500 })
}

async function answerPayments(request: Request) {
  if (service.paymentFailures > 0) {
    service.paymentFailures--
    return new Response('unavailable', { status: 503 })
  }
  refunds.push({ ...(await request.json()), key: request.headers.get('idempotency-key') })
  return Response.json({ ok: true })
}

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init)
  const { hostname, origin, pathname } = new URL(request.url)
  if (origin === TRIGGER_URL) return answerTrigger(request, pathname)
  if (hostname === 'pushary.com') return answerPushary(request, pathname)
  if (hostname === 'payments.example.com') return answerPayments(request)
  throw new Error(`Unexpected request to ${request.url}`)
}

const unused = () => Promise.reject(new Error('The recipe does not use this'))

const runtimeManager: NonNullable<MockTaskContextOptions['runtimeManager']> = {
  disable: () => {},
  waitForTask: unused,
  waitForBatch: unused,
  waitForWaitpoint: ({ waitpointFriendlyId }) => tokens.get(waitpointFriendlyId)!.result,
}

export function runTask(id: string, payload: unknown, runId: string): Promise<unknown> {
  const task = resourceCatalog.getTask(id)
  if (!task) throw new Error(`No task with id ${id}`)
  return runInMockTaskContext(({ ctx }) => task.fns.run(payload, { ctx, signal: new AbortController().signal }), {
    ctx: { run: { id: runId } },
    runtimeManager,
  })
}

export function reset() {
  questions.clear()
  tokens.clear()
  refunds.length = 0
  Object.assign(service, { stopped: false, paymentFailures: 0, onAsk: undefined })
}

export const callBack = (question: Question, answer: string) =>
  fetch(question.callbackUrl, { method: 'POST', body: JSON.stringify({ correlationId: question.correlationId, answer, value: answer }) })

export async function answer(question: Question, value: 'yes' | 'no') {
  Object.assign(question, { status: 'answered', value })
  await callBack(question, value)
}
