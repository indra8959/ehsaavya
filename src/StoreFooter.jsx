import React from 'react';
import { Link } from 'react-router-dom';
import './store-footer.css';

export const supportEmail = 'support@ehsaavya.com';

const socialLinks = [
  ['Facebook', import.meta.env.VITE_FACEBOOK_URL],
  ['Instagram', import.meta.env.VITE_INSTAGRAM_URL],
];

export default function StoreFooter() {
  return (
    <footer className="store-footer">
      <div className="shop-container">
        <div className="store-footer-grid">
          <Link className="store-footer-brand" to="/"><span aria-hidden="true">✦</span> Ehsaavya</Link>
          <nav aria-label="Explore">
            <h2>Explore</h2>
            <Link to="/#books">Storybooks</Link>
            <Link to="/#how-it-works">How it works</Link>
            <Link to="/orders">Orders</Link>
          </nav>
          <nav aria-label="Policies">
            <h2>Policies</h2>
            <Link to="/privacy-policy">Privacy Policy</Link>
            <Link to="/terms-and-conditions">Terms &amp; Conditions</Link>
          </nav>
          <section aria-labelledby="footer-contact">
            <h2 id="footer-contact">Contact &amp; social</h2>
            <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
            <a href="https://wa.me/918959690512" target="_blank" rel="noopener noreferrer">WhatsApp support</a>
            <ul className="store-footer-social">
              {socialLinks.map(([label, url]) => (
                <li key={label}>{url
                  ? <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>
                  : <span>{label} · Coming soon</span>}</li>
              ))}
            </ul>
          </section>
        </div>
        <p className="store-footer-copyright">© {new Date().getFullYear()} Ehsaavya</p>
      </div>
    </footer>
  );
}
