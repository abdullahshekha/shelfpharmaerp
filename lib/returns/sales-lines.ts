export function salesReturnedByLine(
  lines: { id: string; medicineId: string }[],
  returnItems: { orderItemId: string | null; medicineId: string; quantity: number; status: string }[],
): Map<string, number> {
  const out = new Map<string, number>(lines.map((l) => [l.id, 0]))
  for (const it of returnItems) {
    if (it.status === 'REJECTED') continue
    if (it.orderItemId) {
      if (out.has(it.orderItemId)) out.set(it.orderItemId, out.get(it.orderItemId)! + it.quantity)
    } else {
      // Legacy delivery-linked returns carry no line id: match by medicine
      const line = lines.find((l) => l.medicineId === it.medicineId)
      if (line) out.set(line.id, out.get(line.id)! + it.quantity)
    }
  }
  return out
}
