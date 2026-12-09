import React from 'react';
import { NavLink } from 'react-router-dom';

export default function ProfileLink() {
  return (
    <NavLink className="shop-profile-link" to="/profile" aria-label="Profile" title="Profile">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <circle cx="12" cy="8" r="3.25" />
        <path d="M5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1" />
      </svg>
    </NavLink>
  );
}
