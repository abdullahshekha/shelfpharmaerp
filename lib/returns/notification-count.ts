/**
 * Pure: the notification badge number. Delete approvals are ADMIN-only; pending sales returns count for every
 * role that can review them (ADMIN and MANAGER); own unread notification rows come first.
 */
export function badgeCount(
  role: string,
  parts: { ownUnread: number; deleteApprovalsPending: number; salesReturnsPending: number },
): number {
  let n = parts.ownUnread
  if (role === 'ADMIN') n += parts.deleteApprovalsPending
  if (role === 'ADMIN' || role === 'MANAGER') n += parts.salesReturnsPending
  return n
}
