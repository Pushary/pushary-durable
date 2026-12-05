import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolveTimestampedApproval } from '@pushary/durable'

const directory = mkdtempSync(join(tmpdir(), 'pushary-refund-'))
const database = join(directory, 'orders.sqlite')
const secret = randomBytes(32).toString('hex')

function receiveCallback(body, signature) {
  const decision = resolveTimestampedApproval(body, signature, secret)
  if (!decision) return 401

  const db = new DatabaseSync(database)
  try {
    const result = db.prepare(`
      UPDATE orders SET review = ?
      WHERE decision_id = ? AND review = 'waiting'
    `).run(decision.approved ? 'refunded' : 'declined', decision.correlationId)
    if (result.changes) return 200
    const order = db.prepare('SELECT 1 FROM orders WHERE decision_id = ?').get(decision.correlationId)
    return order ? 200 : 404
  } finally {
    db.close()
  }
}

function deliver(decisionId, answer) {
  const body = JSON.stringify({ correlationId: decisionId, answer, answeredAt: new Date().toISOString() })
  const timestamp = Math.floor(Date.now() / 1000)
  const signature = `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
  return receiveCallback(body, signature)
}

try {
  const db = new DatabaseSync(database)
  db.exec(`
    CREATE TABLE orders (decision_id TEXT PRIMARY KEY, review TEXT NOT NULL);
    INSERT INTO orders VALUES ('refund-1', 'waiting'), ('refund-2', 'waiting'), ('refund-3', 'waiting');
    CREATE TABLE refunds (decision_id TEXT PRIMARY KEY);
    CREATE TRIGGER record_simulated_refund AFTER UPDATE OF review ON orders
    WHEN NEW.review = 'refunded'
    BEGIN INSERT INTO refunds VALUES (NEW.decision_id); END;
  `)
  db.close()

  assert.equal(receiveCallback('{}', 'invalid'), 401)
  assert.equal(deliver('unknown-order', 'yes'), 404)
  assert.equal(deliver('refund-1', 'yes'), 200)
  assert.equal(deliver('refund-1', 'yes'), 200)
  assert.equal(deliver('refund-2', 'no'), 200)
  assert.equal(deliver('refund-2', 'yes'), 200)

  const receipts = new DatabaseSync(database)
  try {
    assert.deepEqual(receipts.prepare('SELECT decision_id FROM refunds').all().map(row => row.decision_id), ['refund-1'])
    assert.equal(receipts.prepare("SELECT review FROM orders WHERE decision_id = 'refund-2'").get().review, 'declined')
    assert.equal(receipts.prepare("SELECT review FROM orders WHERE decision_id = 'refund-3'").get().review, 'waiting')
  } finally {
    receipts.close()
  }
  console.log('Simulated refunds: approved twice → one refund; denied → zero; unanswered → zero.')
} finally {
  rmSync(directory, { recursive: true, force: true })
}
