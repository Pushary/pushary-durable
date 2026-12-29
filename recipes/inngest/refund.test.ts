import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { type AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { type Inngest } from 'inngest'
import { serve } from 'inngest/edge'
import { asked, refunds, reset, service, signedCallback, until } from './fake-services'

let app: Server
let devServer: ChildProcess
let recipe: typeof import('./refund')

const listen = (server: Server) =>
  new Promise<number>((ready) => server.listen(0, '127.0.0.1', () => ready((server.address() as AddressInfo).port)))

const freePort = async () => {
  const server = createServer()
  const port = await listen(server)
  await new Promise((closed) => server.close(closed))
  return port
}

let shortenedWait: string | undefined

const serveRecipe = (handler: (request: Request) => Promise<Response>) => async (incoming: IncomingMessage, outgoing: ServerResponse) => {
  const chunks: Buffer[] = []
  for await (const chunk of incoming) chunks.push(chunk)
  const response = await handler(
    new Request(`http://${incoming.headers.host}${incoming.url}`, {
      method: incoming.method,
      headers: incoming.headers as Record<string, string>,
      body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
    }),
  )
  response.headers.forEach((value, name) => name !== 'content-length' && outgoing.setHeader(name, value))
  outgoing.statusCode = response.status
  outgoing.end(shortenedWait ? (await response.text()).replace(/"timeout":"[^"]+"/, `"timeout":"${shortenedWait}"`) : await response.text())
}

const outcomes = new Map<string, { result?: unknown; error?: unknown }>()

const recordOutcome = (client: Inngest) =>
  client.createFunction(
    { id: 'record-outcome', triggers: { event: 'inngest/function.finished' } },
    async ({ event }) => void outcomes.set(event.data.event.id, event.data),
  )

const finished = async (eventId: string) => {
  await until(() => outcomes.has(eventId))
  return outcomes.get(eventId)
}

const requestRefund = async () => {
  const { ids } = await recipe.inngest.send({ name: 'app/refund.requested', data: { userId: 'customer-1', amount: 480 } })
  return ids[0]!
}

beforeAll(async () => {
  const devPort = await freePort()
  process.env.INNGEST_DEV = `http://127.0.0.1:${devPort}`
  recipe = await import('./refund')
  app = createServer(serveRecipe(serve({ client: recipe.inngest, functions: [recipe.refund, recordOutcome(recipe.inngest)] })))
  const appUrl = `http://127.0.0.1:${await listen(app)}/api/inngest`
  devServer = spawn(
    fileURLToPath(new URL('./node_modules/.bin/inngest', import.meta.url)),
    ['dev', '--no-discovery', '--port', String(devPort), '--connect-gateway-port', String(await freePort()), '-u', appUrl],
    { stdio: 'ignore' },
  )
  let registered = false
  for (let attempt = 0; attempt < 300 && !registered; attempt++) {
    registered = await fetch(appUrl, { method: 'PUT' }).then((response) => response.ok, () => false)
    if (!registered) await new Promise((wake) => setTimeout(wake, 100))
  }
  if (!registered) throw new Error('The Inngest dev server did not start')
}, 60_000)

afterAll(() => {
  devServer?.kill('SIGKILL')
  app?.close()
})

beforeEach(() => {
  reset()
  shortenedWait = undefined
})

test('a yes refunds once, even when the callback arrives twice', async () => {
  const eventId = await requestRefund()
  await until(() => asked.length === 1)
  const { callbackUrl, correlationId } = asked[0]!
  expect((await recipe.POST(signedCallback(callbackUrl, correlationId, 'yes'))).status).toBe(200)
  expect((await recipe.POST(signedCallback(callbackUrl, correlationId, 'yes'))).status).toBe(200)
  expect(await finished(eventId)).toMatchObject({ result: 'refunded' })
  expect(refunds).toEqual([{ userId: 'customer-1', amount: 480, key: correlationId }])
})

test('a no declines', async () => {
  const eventId = await requestRefund()
  await until(() => asked.length === 1)
  const { callbackUrl, correlationId } = asked[0]!
  await recipe.POST(signedCallback(callbackUrl, correlationId, 'no'))
  expect(await finished(eventId)).toMatchObject({ result: 'declined' })
  expect(refunds).toEqual([])
})

test('an answer that arrives before the ask returns is kept', async () => {
  service.onAsk = async ({ callbackUrl, correlationId }) => {
    await recipe.POST(signedCallback(callbackUrl, correlationId, 'yes'))
    await new Promise((wake) => setTimeout(wake, 1_500))
  }
  expect(await finished(await requestRefund())).toMatchObject({ result: 'refunded' })
})

test('a wrong signature is refused, and an answer to another question never refunds', async () => {
  const eventId = await requestRefund()
  await until(() => asked.length === 1)
  const { callbackUrl, correlationId } = asked[0]!
  expect((await recipe.POST(signedCallback(callbackUrl, correlationId, 'yes', 'wrong'))).status).toBe(401)
  await recipe.POST(signedCallback(callbackUrl, 'another-decision', 'yes'))
  expect(await finished(eventId)).toMatchObject({ result: 'declined' })
  expect(refunds).toEqual([])
})

test('a stopped agent ends the run', async () => {
  service.status = 'stopped'
  expect(await finished(await requestRefund())).toMatchObject({ result: 'stopped' })
  expect(refunds).toEqual([])
})

test('silence times out without a refund', async () => {
  shortenedWait = '2s'
  expect(await finished(await requestRefund())).toMatchObject({ result: 'timed out' })
  expect(asked).toHaveLength(1)
  expect(refunds).toEqual([])
})
