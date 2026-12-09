export async function checkoutRequest(path, payload) {
  const options = payload === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  };
  const response = await fetch('/api/checkout/' + path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Check your details and try again.');
  return result;
}

const oldReceiptsKey = 'love-vault-order-receipts';
const oldPendingKey = 'love-vault-pending-checkout';

export async function loadOrderHistory() {
  let receipts = [];
  let pending = null;
  try {
    const value = JSON.parse(sessionStorage.getItem(oldReceiptsKey));
    if (Array.isArray(value)) receipts = value;
    pending = JSON.parse(sessionStorage.getItem(oldPendingKey));
  } catch { /* Browser storage is only read to migrate older guest receipts. */ }

  const legacy = [pending, ...receipts].filter(value => value
    && /^order_[a-zA-Z0-9]+$/.test(value.orderId)
    && /^[a-f0-9]{64}$/.test(value.token))
    .slice(0, 100)
    .map(({ orderId, token }) => ({ orderId, token }));
  const result = await checkoutRequest('order-history', { legacy });
  try {
    if (result.migrated.length) {
      const remaining = receipts.filter(value => !result.migrated.includes(value?.orderId));
      if (remaining.length) sessionStorage.setItem(oldReceiptsKey, JSON.stringify(remaining));
      else sessionStorage.removeItem(oldReceiptsKey);
      if (result.migrated.includes(pending?.orderId)) sessionStorage.removeItem(oldPendingKey);
    }
  } catch { /* An existing guest receipt may remain when storage is unavailable. */ }
  return result.orders;
}
