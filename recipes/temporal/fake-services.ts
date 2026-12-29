import { createHmac } from 'node:crypto'

export const SECRET = 'whsec_recipe_test'
process.env.PUSHARY_API_KEY = 'pk_test.sk_test'
process.env.PUSHARY_WEBHOOK_SECRET = SECRET
process.env.PUBLIC_URL = 'https://app.example.com'

export const asked: { callbackUrl: string; idempotencyKey: string; externalId: string; correlationId: string }[] = []
export const refunds: { userId: string; amount: number; key: string | null }[] = []
export const service: { status: string; onAsk?: (question: (typeof asked)[number]) => Promise<void> } = { status: 'pending' }

const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init)
  const { hostname, pathname } = new URL(request.url)
  if (hostname === 'payments.example.com') {
    refunds.push({ ...(await request.json()), key: request.headers.get('idempotency-key') })
    return Response.json({ ok: true })
  }
  if (hostname !== 'pushary.com') return realFetch(request)
  if (!pathname.endsWith('/decisions')) return new Response('unexpected', { status: 500 })
  const body = await request.json()
  const question = { ...body, correlationId: `decision-${body.idempotencyKey}` }
  asked.push(question)
  if (service.status === 'unavailable') return Response.json({ error: 'unavailable' }, { status: 503 })
  await service.onAsk?.(question)
  return Response.json({ decisionId: question.correlationId, correlationId: question.correlationId, status: service.status, answered: false })
}

export function reset() {
  asked.length = 0
  refunds.length = 0
  service.status = 'pending'
  service.onAsk = undefined
}

export async function until(condition: () => boolean) {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++) await new Promise((wake) => setTimeout(wake, 100))
  if (!condition()) throw new Error('Condition was not met in time')
}

export function signedCallback(url: string, correlationId: string, answer: 'yes' | 'no', secret = SECRET) {
  const body = JSON.stringify({ correlationId, answer, value: answer, answeredAt: new Date().toISOString() })
  const seconds = Math.floor(Date.now() / 1000)
  const signature = createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex')
  return new Request(url, { method: 'POST', body, headers: { 'pushary-signature': `t=${seconds},v1=${signature}` } })
}
