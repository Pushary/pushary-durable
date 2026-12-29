export async function issueRefund(userId: string, amount: number, refundKey: string) {
  const response = await fetch('https://payments.example.com/refunds', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': refundKey },
    body: JSON.stringify({ userId, amount }),
  })
  if (!response.ok) throw new Error(`Refund failed with status ${response.status}`)
}
