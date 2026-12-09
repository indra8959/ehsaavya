import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import StoreNavbar from './StoreNavbar.jsx';
import StoreFooter from './StoreFooter.jsx';
import { BookCover, EditionPrice, editionPrice, useCatalog, useStorePrice } from './books.jsx';
import './home.css';

function FeaturedSlider({ books, active, onSelect }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (hovered || focused) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer;
    function syncTimer() {
      window.clearInterval(timer);
      if (!motion.matches) {
        timer = window.setInterval(() => onSelect(index => (index + 1) % books.length), 3000);
      }
    }
    syncTimer();
    motion.addEventListener('change', syncTimer);
    return () => {
      window.clearInterval(timer);
      motion.removeEventListener('change', syncTimer);
    };
  }, [hovered, focused, onSelect, books.length]);

  return (
    <div className="shop-hero-art" role="region" aria-label="Featured storybooks"
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      <div className="shop-slides">
        {books.map((item, index) => (
          <div key={item.id} className="shop-slide" data-active={active === index}
            aria-hidden={active !== index}>
            <BookCover book={item} name={item.example} />
          </div>
        ))}
      </div>
      <div className="shop-slide-controls" aria-label="Select a featured book" role="group">
        {books.map((item, index) => (
          <button key={item.id} type="button" aria-label={`Show ${item.title}`}
            aria-pressed={active === index} onClick={() => onSelect(index)} />
        ))}
      </div>
    </div>
  );
}

export default function HomePage({ user }) {
  const { books, loading, error } = useCatalog();
  const pricing = useStorePrice();
  const [featured, setFeatured] = useState(1);
  const visibleSlide = Math.min(featured, Math.max(0, books.length - 1));

  return (
    <div className="storefront" id="top">
      <StoreNavbar />

      <main className="shop-main" id="shop-main">
        <section className="shop-hero" data-featured={books[visibleSlide]?.id} aria-labelledby="shop-heading">
          <div className="shop-hero-decoration" aria-hidden="true">
            <span className="shop-hero-glow" />
            <span className="shop-hero-orbit" />
            <span className="shop-hero-star">✦</span>
            <span className="shop-hero-star">✧</span>
            <span className="shop-hero-star">✦</span>
            <span className="shop-hero-star">✧</span>
          </div>
          <div className="shop-container shop-hero-inner">
            <div className="shop-hero-copy">
              {user && <p className="shop-greeting">Welcome, {user.name}</p>}
              <h1 id="shop-heading">Your story,<br /> <em>in print.</em></h1>
              <p>Turn a name, a memory, or a favorite person into a storybook made just for them.</p>
              <a className="shop-action" href="#books">Explore storybooks</a>
            </div>
            {books.length > 0 && <FeaturedSlider books={books} active={visibleSlide} onSelect={setFeatured} />}
          </div>
        </section>

        <section className="shop-container shop-catalog" id="books" aria-labelledby="books-heading">
          <h2 id="books-heading">Find your story</h2>
          {loading && <p role="status">Loading storybooks…</p>}
          {error && <p role="alert">{error}</p>}
          {!loading && !error && !books.length && <p>No storybooks are available at the moment.</p>}
          <div className="shop-grid">
            {books.map(item => {
              const cheapest = item.variants.reduce((best, variant) => !best || editionPrice(variant, pricing) < editionPrice(best, pricing) ? variant : best, null);
              return <article className="shop-card" key={item.id}>
                <Link className={`shop-card-art shop-card-art--${item.id}`} to={`/products/${item.id}`}
                  aria-label={`View details for ${item.title}`}>
                  <BookCover book={item} name={item.example} />
                </Link>
                <div className="shop-card-content">
                  <p className="shop-category">{item.category}</p>
                  <h3><Link to={`/products/${item.id}`}>{item.title}</Link></h3>
                  <p>{item.description}</p>
                  {cheapest && <p className="shop-from-price">From <EditionPrice edition={cheapest} /></p>}
                  <Link className="shop-action shop-action-secondary"
                    to={`/products/${item.id}`}>View details</Link>
                </div>
              </article>;
            })}
          </div>
        </section>

        <section className="shop-how" id="how-it-works" aria-labelledby="how-heading">
          <div className="shop-container shop-how-inner">
            <h2 id="how-heading">How it works</h2>
            <ol className="shop-how-steps">
              <li><strong>Choose a book</strong><span>Pick a storybook and edition, then add it to your cart.</span></li>
              <li><strong>Sign in and order</strong><span>Enter your delivery address. Your PIN code helps fill in the city and state. Choose a payment method and pay through Razorpay.</span></li>
              <li><strong>Share your story</strong><span>Once payment is confirmed, add your memories, cover ideas, chats, and files on the customization page.</span></li>
              <li><strong>Review and track</strong><span>Review your book before printing and follow its progress from your Orders page.</span></li>
            </ol>
            <a href="#books">Choose a storybook</a>
          </div>
        </section>
      </main>

      <StoreFooter />

    </div>
  );
}
