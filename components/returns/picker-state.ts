/**
 * Whether Enter may pick the highlighted row. While a search for the current input text is still pending
 * (debounce + network), the visible rows belong to the previous query, so Enter must not pick from them.
 */
export function canPickOnEnter(s: { pending: boolean; open: boolean; rowCount: number; active: number }): boolean {
  return !s.pending && s.open && s.active >= 0 && s.active < s.rowCount
}
