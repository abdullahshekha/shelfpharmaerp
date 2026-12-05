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
