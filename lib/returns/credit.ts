// Pure helpers for invoice-linked sales returns (no Prisma import, so unit tests need no client).
import { fromPaisa, toPaisa } from '@/lib/accounting/money'

/**
 * Line credits trimmed so cumulative credit for an order never exceeds its invoice total: the room left is
 * invoiceTotal - earlierReturns; lines keep their credit in order until the room runs out, so the LAST lines are
 * trimmed first. Computed in paisa.
 */
export function capCredit(lines: { lineTotal: number }[], invoiceTotal: number, earlierReturns: number): number[] {
  let room = Math.max(0, toPaisa(invoiceTotal) - toPaisa(earlierReturns))
  return lines.map((l) => {
    const want = Math.max(0, toPaisa(l.lineTotal))
    const give = Math.min(want, room)
    room -= give
    return fromPaisa(give)
  })
}

/** validateReturnLines message for "more than is still returnable": a conflict with current state (409), not 400. */
export function isOverReturnError(message: string): boolean {
  return message.startsWith('Quantity exceeds returnable quantity')
}
