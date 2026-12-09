let identityScript;

export function loadGoogleIdentity() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  identityScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve(window.google.accounts.id);
    script.onerror = () => {
      script.remove();
      identityScript = undefined;
      reject(new Error('Could not load Google sign-in. Reload to try again.'));
    };
    document.head.appendChild(script);
  });
  return identityScript;
}

export async function authRequest(path, body) {
  const response = await fetch('/api/auth/' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || (typeof result.detail === 'string' ? result.detail : 'Sign-in request failed.'));
  return result;
}
