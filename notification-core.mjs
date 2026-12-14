export function countUniqueNotificationViews(receipts) {
  if (!receipts || typeof receipts !== 'object' || Array.isArray(receipts)) return 0;
  return Object.entries(receipts).reduce((count, [uid, receipt]) => {
    const viewedAt = Number(receipt?.viewedAt);
    return count + (uid && Number.isFinite(viewedAt) && viewedAt > 0 ? 1 : 0);
  }, 0);
}

export function isNotificationForUser(notification, uid) {
  if (typeof notification?.targetUid === 'string') return Boolean(uid) && notification.targetUid === uid;
  if (Array.isArray(notification?.targetUids)) return Boolean(uid) && notification.targetUids.includes(uid);
  return true;
}
