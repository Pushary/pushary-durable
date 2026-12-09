import { describe, it, expect, afterEach } from 'vitest'
import { createHmac } from 'crypto'
import {
  createApproval,
  resolveApproval,
  resolveTimestampedApproval,
  isAffirmative,
  connect,
  SIGNATURE_HEADER,
  TIMESTAMPED_SIGNATURE_HEADER,
} from './index'

interface Recorded {
  readonly url: string
  readonly method: string
  readonly body: Record<string, unknown> | undefined
}

const realFetch = globalThis.fetch
const installFetch = (json: unknown): Recorded[] => {
  const calls: Recorded[] = []
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
    })
    return { ok: true, status: 200, json: async () => json } as Response
  }) as typeof fetch
  return calls
}
afterEach(() => {
  globalThis.fetch = realFetch
})

const CONFIG = { apiKey: 'pk_x.sk_y', baseUrl: 'https://pushary.com/api/v1/server' }
const SECRET = 'whsec_test'
const sign = (body: string) => createHmac('sha256', SECRET).update(body).digest('hex')
const signTimestamped = (body: string, unixSeconds: number) =>
  `t=${unixSeconds},v1=${createHmac('sha256', SECRET).update(`${unixSeconds}.${body}`).digest('hex')}`
const nowSeconds = () => Math.floor(Date.now() / 1000)

describe('isAffirmative', () => {
  it('is true only for affirmative confirm answers', () => {
    expect(isAffirmative('yes')).toBe(true)
    expect(isAffirmative('approve')).toBe(true)
    expect(isAffirmative('OK')).toBe(true)
    expect(isAffirmative('no')).toBe(false)
    expect(isAffirmative('Option B')).toBe(false)
    expect(isAffirmative(null)).toBe(false)
    expect(isAffirmative(undefined)).toBe(false)
  })
})

describe('createApproval', () => {
  it('surfaces stopped, so a run is not parked on a decision that was never opened', async () => {
    installFetch({ decisionId: 'never-stored', status: 'stopped', answered: false, handoffAction: 'stop' })
    const out = await createApproval(CONFIG, { externalId: 'u', question: 'Go?', callbackUrl: 'https://a.example', idempotencyKey: 'k' })
    expect(out.status).toBe('stopped')
  })

  it('creates a non-waiting decision with the callback and surfaces reachability', async () => {
    const calls = installFetch({
      decisionId: 'd1',
      status: 'pending',
      reachable: true,
      reachableChannels: 2,
      deviceCount: 1,
    })
    const out = await createApproval(CONFIG, {
      externalId: 'user_1',
      question: 'Approve $50 refund?',
      callbackUrl: 'https://app.example.com/webhooks/pushary',
      idempotencyKey: 'run_9:approve',
      fallback: { team: { targetKind: 'role', targetRole: 'admin' }, afterSeconds: 300 } as const,
    })
    expect(calls[0].body?.fallback).toEqual({ team: { targetKind: 'role', targetRole: 'admin' }, afterSeconds: 300 })
    expect(calls[0].url).toBe('https://pushary.com/api/v1/server/decisions')
    expect(calls[0].method).toBe('POST')
    expect(calls[0].body?.wait).toBe(false)
    expect(calls[0].body?.callbackUrl).toBe('https://app.example.com/webhooks/pushary')
    expect(calls[0].body?.idempotencyKey).toBe('run_9:approve')
    expect(out.correlationId).toBe('d1')
    expect(out.reachable).toBe(true)
    expect(out.reachableChannels).toBe(2)
  })
})

describe('connect', () => {
  it('enrolls an end-user and returns the universal link', async () => {
    const calls = installFetch({ externalId: 'user_1', universalLink: 'https://pushary.com/e/tok' })
    const res = await connect(CONFIG, 'user_1')
    expect(calls[0].url).toBe('https://pushary.com/api/v1/server/enroll')
    expect(calls[0].body?.externalId).toBe('user_1')
    expect(res.universalLink).toBe('https://pushary.com/e/tok')
  })
})

describe('resolveApproval', () => {
  it('verifies the signature, then parses answer + fail-closed approved', () => {
    const body = JSON.stringify({
      correlationId: 'd1',
      answer: 'yes',
      answeredAt: '2026-07-17T00:00:00Z',
      context: 'run_9',
    })
    const out = resolveApproval(body, sign(body), SECRET)
    expect(out).not.toBeNull()
    expect(out?.correlationId).toBe('d1')
    expect(out?.answer).toBe('yes')
    expect(out?.approved).toBe(true)
    expect(out?.context).toBe('run_9')
  })

  it('rejects a body whose signature does not match', () => {
    const body = JSON.stringify({ correlationId: 'd1', answer: 'yes', answeredAt: '' })
    expect(resolveApproval(body, 'deadbeef', SECRET)).toBeNull()
  })

  it('rejects a validly-signed body that is not a decision callback', () => {
    const body = JSON.stringify({ hello: 'world' })
    expect(resolveApproval(body, sign(body), SECRET)).toBeNull()
  })

  it('marks a decline as not approved but still returns the answer', () => {
    const body = JSON.stringify({ correlationId: 'd2', answer: 'no', answeredAt: '' })
    const out = resolveApproval(body, sign(body), SECRET)
    expect(out?.approved).toBe(false)
    expect(out?.answer).toBe('no')
  })
})

describe('resolveTimestampedApproval', () => {
  const body = JSON.stringify({
    correlationId: 'd1',
    answer: 'yes',
    answeredAt: '2026-07-17T00:00:00Z',
    context: 'run_9',
  })

  it('verifies a fresh timestamped signature, then parses answer + fail-closed approved', () => {
    const out = resolveTimestampedApproval(body, signTimestamped(body, nowSeconds()), SECRET)
    expect(out?.correlationId).toBe('d1')
    expect(out?.approved).toBe(true)
    expect(out?.context).toBe('run_9')
  })

  it('refuses a replayed callback whose timestamp is past the tolerance', () => {
    expect(resolveTimestampedApproval(body, signTimestamped(body, nowSeconds() - 301), SECRET)).toBeNull()
  })

  it('refuses a body-only signature moved into the timestamped header', () => {
    expect(resolveTimestampedApproval(body, sign(body), SECRET)).toBeNull()
  })

  it('refuses a validly-signed body that is not a decision callback', () => {
    const other = JSON.stringify({ hello: 'world' })
    expect(resolveTimestampedApproval(other, signTimestamped(other, nowSeconds()), SECRET)).toBeNull()
  })

  it('marks a decline as not approved but still returns the answer', () => {
    const declined = JSON.stringify({ correlationId: 'd2', answer: 'no', answeredAt: '' })
    const out = resolveTimestampedApproval(declined, signTimestamped(declined, nowSeconds()), SECRET)
    expect(out?.approved).toBe(false)
    expect(out?.answer).toBe('no')
  })
})

describe('exports', () => {
  it('re-exports the signature header for callback routes', () => {
    expect(SIGNATURE_HEADER).toBe('x-pushary-signature')
    expect(TIMESTAMPED_SIGNATURE_HEADER).toBe('pushary-signature')
  })
})
