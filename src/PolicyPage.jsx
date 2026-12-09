import React, { useState } from 'react';
import { analyticsDisabled, disableAnalytics } from './analytics.js';
import { Link } from 'react-router-dom';
import { ProductShell } from './ProductPage.jsx';
import { supportEmail } from './StoreFooter.jsx';
import './policy.css';

const privacySections = [
  ['Information you share', 'We use your name, email and mobile number to manage your account and communicate about your order. We use your delivery address to ship your book. Your story, cover ideas, photos, videos, voice notes, chats and other files help our team write and design your book.'],
  ['Services used for your order', 'Razorpay processes payments. If you choose Google sign-in or contact us through WhatsApp, those services handle your activity on their platforms. We use delivery information for shipping and tracking.'],
  ['Your story and files', 'Share materials you have permission to use. If you want to update or request removal of personal information or files you shared with us, contact support and include your order reference if you have one.'],
];

const termsSections = [
  ['Ordering your book', 'Choose your edition and review the price shown at checkout. Sign in, provide a valid delivery address and complete payment through Razorpay. After payment, use your order customization page to send your story and cover details.'],
  ['Review and printing', 'Share only text, images and other materials you have permission to use. Our team prepares your personalized book and sends it for review before printing. Printing begins after you approve the book and cover.'],
  ['Shipping and tracking', 'Shipping is free. Estimated delivery is 4–6 weeks after you share your story. Track progress from your Orders page or use the tracking information emailed to you.'],
  ['Cancellations and returns', 'Because each book is made for your order, customized books are ineligible for routine returns. You can request cancellation within 24 hours of placing the order from your order details page. Any refund is handled separately. Contact support promptly if you need to change or cancel an order, or if your book arrives damaged or incorrect.'],
];

export default function PolicyPage({ terms = false }) {
  const title = terms ? 'Terms & Conditions' : 'Privacy Policy';
  const sections = terms ? termsSections : privacySections;

  return (
    <ProductShell>
      <article className="store-policy">
        <Link className="product-back" to="/">Back to home</Link>
        <h1>{title}</h1>
        {sections.map(([heading, copy]) => (
          <section key={heading}>
            <h2>{heading}</h2>
            <p>{copy}</p>
          </section>
        ))}
        {!terms && <AnalyticsPreference />}
        <section>
          <h2>Contact</h2>
          <p>Email us at <a href={`mailto:${supportEmail}`}>{supportEmail}</a>.</p>
        </section>
      </article>
    </ProductShell>
  );
}

function AnalyticsPreference() {
  const [disabled, setDisabled] = useState(analyticsDisabled);
  const [error, setError] = useState('');
  const browserOptOut = navigator.globalPrivacyControl || navigator.doNotTrack === '1';

  function changePreference(event) {
    const next = event.target.checked;
    try {
      disableAnalytics(next);
      setDisabled(next);
      setError('');
    } catch {
      setError('Your browser could not save this preference.');
    }
  }

  return (
    <section>
      <h2>Website analytics</h2>
      <p>We count visits to storefront pages and clicks on Add to Cart to understand how visitors use the store. Analytics keeps a random browser-tab session ID, the storefront page, a broad traffic source and the time of the event for up to 90 days. These events contain no account ID, contact details, full referral URLs or uploaded content.</p>
      <label className="analytics-preference">
        <input type="checkbox" checked={disabled} onChange={changePreference} disabled={!!browserOptOut} />
        Turn off website analytics in this browser
      </label>
      {browserOptOut && <p>Your browser’s privacy setting has turned off analytics.</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
