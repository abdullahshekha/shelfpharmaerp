/** Pure: sums quantities per batch and orders by (medicineId, batchId) ascending. */
export function aggregateRestock(
  lines: { medicineId: string; batchId: string; quantity: number }[],
): { medicineId: string; batchId: string; quantity: number }[] {
  const m = new Map<string, { medicineId: string; batchId: string; quantity: number }>()
  for (const l of lines) {
    const cur = m.get(l.batchId)
    if (cur) cur.quantity += l.quantity
    else m.set(l.batchId, { ...l })
  }
  return Array.from(m.values()).sort((a, b) =>
    a.medicineId < b.medicineId ? -1 : a.medicineId > b.medicineId ? 1 : a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0,
  )
}
