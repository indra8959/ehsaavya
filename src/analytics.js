const preferenceKey = 'love-vault-analytics-disabled';
const sessionKey = 'love-vault-analytics-session';
const publicPages = new Set([
  '/', '/cart', '/checkout', '/login', '/signup', '/privacy-policy', '/terms-and-conditions',
]);

export function analyticsDisabled() {
  if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return true;
  try {
    return localStorage.getItem(preferenceKey) === '1';
  } catch {
    return true;
  }
}

export function disableAnalytics(disabled) {
  if (disabled) {
    localStorage.setItem(preferenceKey, '1');
    sessionStorage.removeItem(sessionKey);
  } else {
    localStorage.removeItem(preferenceKey);
  }
}

function referrerSource() {
  if (!document.referrer) return 'direct';
  const referrer = new URL(document.referrer);
  if (referrer.origin === location.origin) return 'direct';
  const host = referrer.hostname;
  if (/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com)$/.test(host)) return 'search';
  if (/(^|\.)(facebook\.com|instagram\.com|tiktok\.com|youtube\.com|pinterest\.com|t\.co|x\.com|linkedin\.com)$/.test(host)) return 'social';
  return 'referral';
}

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function trackStorefront(event, page) {
  if ((!publicPages.has(page) && !/^\/products\/[a-z0-9-]{1,80}$/.test(page)) || analyticsDisabled()) return;
  try {
    let session = JSON.parse(sessionStorage.getItem(sessionKey));
    if (!session || !/^[a-f0-9]{32}$/.test(session.id)) {
      session = { id: randomId(), source: referrerSource() };
      sessionStorage.setItem(sessionKey, JSON.stringify(session));
    }
    fetch('/api/analytics/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: randomId(), sessionId: session.id, event, page, source: session.source }),
      credentials: 'omit',
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics must not interrupt store activity.
  }
}
