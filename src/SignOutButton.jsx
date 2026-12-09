import React, { useRef, useState } from 'react';
import AccountActionIcon from './AccountActionIcon.jsx';
import './sign-out.css';

export default function SignOutButton({ onSignOut, error }) {
  const dialog = useRef(null);
  const [busy, setBusy] = useState(false);

  async function confirmSignOut() {
    setBusy(true);
    try {
      await onSignOut();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="sign-out-trigger with-account-icon" type="button" onClick={() => dialog.current.showModal()}>
        <AccountActionIcon signOut /> Sign out
      </button>
      <dialog ref={dialog} className="sign-out-dialog" aria-labelledby="sign-out-title"
        onCancel={event => { if (busy) event.preventDefault(); }}>
        <h2 id="sign-out-title">Sign out of your account?</h2>
        {error && <p role="alert">{error}</p>}
        <div className="sign-out-dialog-actions">
          <button type="button" autoFocus disabled={busy} onClick={() => dialog.current.close()}>Stay signed in</button>
          <button type="button" disabled={busy} onClick={confirmSignOut}>
            {busy ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </dialog>
    </>
  );
}
