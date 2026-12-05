// Pure helpers for invoice-linked sales returns (no Prisma import, so unit tests need no client).
import { fromPaisa, toPaisa } from '@/lib/accounting/money'
import { returnCreditPaisa } from '@/lib/deliveries/outcome-rules'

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

export type CreditLineInput = {
  // Stored OrderItem values (what the invoice was built from)
  item: { quantity: number; lineTotal: number; salesTaxAmount: number }
  qty: number
  // ADMIN/MANAGER override of the credit per unit; never passed for a SALESMAN
  overrideUnitPrice?: number
}

/**
 * Credit per returned line, then capped (capCredit) so the order's cumulative credit never exceeds its invoice total.
 * Default credit = the proportional share of the stored lineTotal + salesTaxAmount (returnCreditPaisa, the same rule
 * as the delivery-outcome path), so returning a whole line credits exactly what was invoiced for it, tax included.
 * With an override the credit is overrideUnitPrice x qty. The stored unitPrice is the entered override when the line
 * was not trimmed by the cap, otherwise lineTotal / qty rounded to paisa (lineTotal is what the ledger posts).
 */
export function computeReturnCredits(
  lines: CreditLineInput[],
  invoiceTotal: number,
  earlierReturns: number,
): { unitPrice: number; lineTotal: number }[] {
  const raw = lines.map((l) =>
    l.overrideUnitPrice !== undefined
      ? toPaisa(l.overrideUnitPrice) * l.qty
      : returnCreditPaisa({ id: '', ...l.item }, l.qty),
  )
  const capped = capCredit(raw.map((p) => ({ lineTotal: fromPaisa(p) })), invoiceTotal, earlierReturns)
  return lines.map((l, i) => {
    const lineTotal = capped[i]
    const untrimmed = toPaisa(lineTotal) === raw[i]
    const unitPrice =
      l.overrideUnitPrice !== undefined && untrimmed
        ? fromPaisa(toPaisa(l.overrideUnitPrice))
        : fromPaisa(Math.round(toPaisa(lineTotal) / l.qty))
    return { unitPrice, lineTotal }
  })
}
