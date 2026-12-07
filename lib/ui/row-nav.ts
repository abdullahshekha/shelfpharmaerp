/** Next highlighted row for ArrowDown (+1) / ArrowUp (-1). -1 = nothing highlighted yet. Stops at the ends. */
export function stepRow(current: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1
  if (current < 0) return dir === 1 ? 0 : count - 1
  return Math.min(count - 1, Math.max(0, current + dir))
}
