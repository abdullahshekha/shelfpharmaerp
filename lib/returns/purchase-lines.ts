export function purchaseReturnedByLine(
  returnItems: { purchaseInvoiceItemId: string | null; quantity: number }[],
): Map<string, number> {
  const out = new Map<string, number>()
  for (const it of returnItems) {
    if (!it.purchaseInvoiceItemId) continue
    out.set(it.purchaseInvoiceItemId, (out.get(it.purchaseInvoiceItemId) ?? 0) + it.quantity)
  }
  return out
}

export function purchaseLineLimit(invoiced: number, alreadyReturned: number, batchCurrentQty: number): number {
  return Math.min(Math.max(0, invoiced - alreadyReturned), batchCurrentQty)
}

/**
 * The stock batch a purchase line created: the stored batch, else (rows predating PurchaseInvoiceItem.batchId)
 * a best-effort match on (medicine, batch number, expiry) among `candidates`.
 */
export function resolvePurchaseLineBatch<B extends { id: string; medicineId: string; batchNumber: string; expiryDate: Date }>(
  item: { medicineId: string; batchNumber: string; expiryDate: Date; batch?: B | null },
  candidates: B[],
): B | null {
  return (
    item.batch ??
    candidates.find(
      (b) => b.medicineId === item.medicineId && b.batchNumber === item.batchNumber && b.expiryDate.getTime() === item.expiryDate.getTime(),
    ) ??
    null
  )
}
