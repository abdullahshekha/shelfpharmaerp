export const APPROVAL_AGE_DAYS = 15

export function returnableQty(invoicedQty: number, alreadyReturned: number[]): number {
  const sum = alreadyReturned.reduce((a, b) => a + b, 0)
  return Math.max(0, invoicedQty - sum)
}

export function salesReturnStatus(
  role: string,
  invoiceDate: Date,
  ownDelivery: boolean,
  now: Date = new Date(),
): 'APPROVED' | 'PENDING_APPROVAL' {
  if (role !== 'SALESMAN') return 'APPROVED'
  const tooOld = now.getTime() - invoiceDate.getTime() > APPROVAL_AGE_DAYS * 86_400_000
  return tooOld || !ownDelivery ? 'PENDING_APPROVAL' : 'APPROVED'
}

export function validateReturnLines(
  lines: { id: string; qty: number }[],
  returnable: Map<string, number>,
): string | null {
  const seen = new Set<string>()
  for (const l of lines) {
    if (!Number.isInteger(l.qty) || l.qty <= 0) return 'Quantity must be a whole number greater than 0'
    if (seen.has(l.id)) return 'Duplicate line in return'
    seen.add(l.id)
    const max = returnable.get(l.id)
    if (max === undefined) return 'Unknown invoice line'
    if (l.qty > max) return `Quantity exceeds returnable quantity (${max})`
  }
  return null
}
