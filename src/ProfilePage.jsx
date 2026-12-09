import React from 'react';
import { Link } from 'react-router-dom';
import SignOutButton from './SignOutButton.jsx';
import { ProductShell } from './ProductPage.jsx';
import './profile.css';

export default function ProfilePage({ user, onSignOut, signOutError }) {
  const initials = user.name.trim().split(/\s+/).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toLocaleUpperCase();

  return (
    <ProductShell>
      <div className="order-details-page profile-page">
        <Link className="product-back" to="/">Home</Link>
        <header className="order-hero profile-hero">
          <div className="profile-avatar" aria-hidden="true">{initials || '♥'}</div>
          <div>
            <h1>My profile</h1>
            <p className="order-hero-reference">{user.name}</p>
          </div>
        </header>
        <div className="checkout-layout">
          <section className="checkout-panel" aria-labelledby="profile-details">
            <h2 id="profile-details">Account details</h2>
            <dl className="profile-details">
              <div><dt>Full name</dt><dd>{user.name}</dd></div>
              <div><dt>Email address</dt><dd>{user.email}</dd></div>
              <div><dt>Mobile number</dt><dd>{user.mobile || 'Not provided'}</dd></div>
            </dl>
          </section>
          <section className="checkout-panel profile-actions" aria-labelledby="profile-actions">
            <h2 id="profile-actions">Your account</h2>
            <Link className="shop-action" to="/orders">View orders</Link>
            <SignOutButton onSignOut={onSignOut} error={signOutError} />
          </section>
        </div>
      </div>
    </ProductShell>
  );
}
