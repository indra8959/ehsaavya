import React from 'react';

export default function AccountActionIcon({ signOut = false }) {
  return (
    <svg className="account-action-icon" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {signOut
        ? <path d="M10 4H5v16h5m-1-8h12m-4-4 4 4-4 4" />
        : <path d="M14 4h5v16h-5m-11-8h12m-4-4 4 4-4 4" />}
    </svg>
  );
}
