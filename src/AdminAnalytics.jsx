import React from 'react';
import { useCatalog } from './books.jsx';

const numbers = new Intl.NumberFormat('en-IN');
const dates = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const pageNames = {
  '/': 'Home',
  '/cart': 'Cart',
  '/checkout': 'Checkout',
  '/login': 'Sign in',
  '/signup': 'Sign up',
  '/privacy-policy': 'Privacy Policy',
  '/terms-and-conditions': 'Terms & Conditions',
};
const sources = { direct: 'Direct or unknown', search: 'Search', social: 'Social', referral: 'Other referrals' };

function Counts({ title, rows }) {
  return (
    <section className="admin-panel">
      <h2>{title}</h2>
      {rows.length ? <dl className="analytics-counts">
        {rows.map(({ label, count }) => <div key={label}><dt>{label}</dt><dd>{numbers.format(count)}</dd></div>)}
      </dl> : <p>No views recorded in this period.</p>}
    </section>
  );
}

export default function AdminAnalytics({ data }) {
  const { books } = useCatalog();
  const metrics = [
    ['Browsing sessions', data.sessions],
    ['Page views', data.pageViews],
    ['Add to cart clicks', data.cartClicks],
    ['Checkout views', data.checkoutViews],
    ['Paid orders', data.paidOrders],
  ];
  const peak = Math.max(1, ...data.daily.map(day => day.count));

  return (
    <>
      <dl className="analytics-metrics">
        {metrics.map(([label, value]) => (
          <div key={label} className="admin-panel"><dt>{label}</dt><dd>{numbers.format(value)}</dd></div>
        ))}
      </dl>
      <p className="analytics-note">Sessions are approximate and counted per browser tab. Paid orders come from checkout records.</p>
      <section className="admin-panel">
        <h2>Daily page views (IST)</h2>
        {data.pageViews ? <details open>
          <summary>Views by date</summary>
          <div className="analytics-trend">
            {data.daily.map(day => <div key={day.date} className="analytics-day">
              <time dateTime={day.date}>{dates.format(new Date(day.date + 'T00:00:00Z'))}</time>
              <progress aria-hidden="true" value={day.count} max={peak} />
              <span>{numbers.format(day.count)}</span>
            </div>)}
          </div>
        </details> : <p>No views recorded in this period.</p>}
      </section>
      <div className="admin-order-grid">
        <Counts title="Most viewed pages" rows={data.pages.map(row => ({ label: pageNames[row.page] || books.find(book => '/products/' + book.id === row.page)?.title || row.page, count: row.count }))} />
        <Counts title="Page views by traffic source" rows={data.sources.map(row => ({ label: sources[row.source], count: row.count }))} />
      </div>
    </>
  );
}
