import React, { createContext, useContext } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import ProfileLink from './ProfileLink.jsx';
import './store-nav.css';

export const StoreNavContext = createContext(null);

function BagIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M5 8h14l1 12H4L5 8Z" />
      <path d="M9 10V6a3 3 0 0 1 6 0v4" />
    </svg>
  );
}

export default function StoreNavbar() {
  const { user, cartCount } = useContext(StoreNavContext);
  const { pathname, hash } = useLocation();
  return (
    <>
      <a className="shop-skip store-skip" href="#shop-main">Skip to content</a>
      <header className="shop-nav store-nav">
        <div className="shop-container store-nav-inner">
          <Link className="shop-brand store-brand" to="/"
            onClick={() => { if (pathname === '/' && !hash) window.scrollTo(0, 0); }}>
            <span className="store-brand-mark" aria-hidden="true">✦</span>
            <span className="store-brand-name">Ehsaavya</span>
          </Link>
          <nav className="store-nav-links" aria-label="Main navigation">
            <Link to="/#books" aria-current={pathname === '/' && hash === '#books' ? 'location' : undefined}>Storybooks</Link>
            <Link to="/#how-it-works" aria-current={pathname === '/' && hash === '#how-it-works' ? 'location' : undefined}>How it works</Link>
            <NavLink to="/orders">Orders</NavLink>
          </nav>
          <div className="store-nav-actions">
            <NavLink className="shop-profile-link store-cart" to="/cart"
              aria-label={cartCount ? `Cart, ${cartCount} ${cartCount === 1 ? 'item' : 'items'}` : 'Cart'} title="Cart">
              <BagIcon />
              {cartCount > 0 && <span className="store-cart-count" aria-hidden="true">{cartCount}</span>}
            </NavLink>
            {user ? <ProfileLink /> : (
              <Link className="shop-profile-link store-sign-in" to="/login">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>
    </>
  );
}
