import React, { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import StoreNavbar from './StoreNavbar.jsx';
import { trackStorefront } from './analytics.js';
import StoreFooter from './StoreFooter.jsx';
import { BookCover, EditionPrice, OrderTotals, getCartItems, getCartPricing, useCatalog, useStorePrice } from './books.jsx';
import './product.css';

export function ProductShell({ children }) {
  return (
    <div className="storefront product-store">
      <StoreNavbar />
      <main id="shop-main" className="shop-main shop-container product-main">{children}</main>
      <StoreFooter />
    </div>
  );
}

function CustomerMoments({ videos }) {
  const strip = useRef(null);
  const [autoplay] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function move(direction) {
    const list = strip.current;
    const distance = list.firstElementChild.getBoundingClientRect().width + 16;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.scrollBy({ left: distance * direction, behavior: reducedMotion ? 'instant' : 'smooth' });
  }

  return (
    <section className="customer-moments" aria-labelledby="moments-heading">
      <div className="moments-heading">
        <div>
          <p className="product-format">Customer moments</p>
          <h2 id="moments-heading">Real stories in motion</h2>
          <p>Short glimpses from our readers. Swipe through the moments.</p>
        </div>
        <div className="moments-controls">
          <button type="button" onClick={() => move(-1)} aria-label="Previous moment">‹</button>
          <button type="button" onClick={() => move(1)} aria-label="Next moment">›</button>
        </div>
      </div>
      <ul className="moments-strip" ref={strip} tabIndex={0} aria-label="Customer videos">
        {videos.map((file, index) => (
          <li key={file}>
            <div className="moment-art">
              <video
                src={file}
                aria-label={`Customer moment ${index + 1}`}
                autoPlay={autoplay} muted loop playsInline controls preload="metadata"
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ProductPage({ onAdd }) {
  const { productId } = useParams();
  const navigate = useNavigate();
  const { books, loading, error } = useCatalog();
  const [selection, setSelection] = useState(null);
  const book = books.find(item => item.id === productId);
  const variants = book?.variants || [];
  const variant = variants.find(item => selection?.productId === productId && item.id === selection.variantId) || variants[0];

  if (loading || error) return <ProductShell><p role={error ? 'alert' : 'status'}>{error || 'Loading storybook…'}</p></ProductShell>;

  if (!book) return <ProductShell><h1>Storybook not found</h1><Link to="/">Browse storybooks</Link></ProductShell>;

  function addToCart() {
    onAdd(book.id, variant.id);
    trackStorefront('add_to_cart', `/products/${book.id}`);
    navigate('/cart');
  }

  return (
    <ProductShell>
      <a className="product-back" href="/#books">All storybooks</a>
      <section className="product-hero" aria-labelledby="product-heading">
        <div className={`product-art shop-card-art--${book.id}`}>
          <BookCover book={book} name={book.example} />
        </div>
        <div className="product-offer">
          <p className="product-format">{book.format}</p>
          <h1 id="product-heading">{book.title}</h1>
          <p className="product-description">{book.description}</p>
          <fieldset className="product-variants">
            <legend>Choose your edition</legend>
            {variants.map(option => (
              <label className="product-variant" key={option.id}>
                <input type="radio" name="book-variant" value={option.id}
                  checked={option.id === variant?.id} onChange={() => setSelection({ productId, variantId: option.id })} />
                <span><strong>{option.name}</strong>
                  <small>{option.pages} pages · Storage for {option.media} photos or videos</small>
                </span>
                <EditionPrice edition={option} />
              </label>
            ))}
          </fieldset>
          {variant ? <>
            <p className="product-price"><EditionPrice edition={variant} /></p>
            <button type="button" className="shop-action product-add" onClick={addToCart}>Add to Cart</button>
          </> : <p>No editions are currently available.</p>}
        </div>
      </section>

      {book.moments?.length > 0 && <CustomerMoments videos={book.moments} />}

      <div className="product-sections">
        <section className="product-section" aria-labelledby="spec-heading">
          <h2 id="spec-heading">The details</h2>
          <div className="product-section-content">
            <ul className="product-features">
              {(book.features || []).map(feature => <li key={feature}>{feature}</li>)}
              {variant && <><li>{variant.pages} pages in the {variant.name} edition</li>
              <li>Storage for up to {variant.media} photos or videos</li></>}
            </ul>
          </div>
        </section>

        <section className="product-section" aria-labelledby="timeline-heading">
          <h2 id="timeline-heading">Production and delivery timeline</h2>
          <div className="product-section-content">
            <p>{book.delivery}</p>
            <ol className="product-timeline">
              {(book.timeline || []).map(([step, duration]) => <li key={step}><span>{step}</span>{duration && <strong>{duration}</strong>}</li>)}
            </ol>
          </div>
        </section>

        <section className="product-section" aria-labelledby="steps-heading">
          <h2 id="steps-heading">How it works</h2>
          <div className="product-section-content">
            <ol className="product-steps">
              {(book.howItWorks || []).map(step => <li key={step}>{step}</li>)}
            </ol>
          </div>
        </section>

        <section className="product-section" aria-labelledby="faq-heading">
          <h2 id="faq-heading">Frequently asked questions</h2>
          <div className="product-section-content">
            {(book.questions || []).map(([question, answer]) => (
              <details key={question}><summary>{question}</summary>{answer.split('\n').map(paragraph => <p key={paragraph}>{paragraph}</p>)}</details>
            ))}

          </div>
        </section>
      </div>
    </ProductShell>
  );
}

export function CartPage({ cart, onRemove }) {
  const { books, loading, error } = useCatalog();
  const items = getCartItems(cart, books);
  const settings = useStorePrice();
  const pricing = getCartPricing(items, settings);
  return (
    <ProductShell>
      <div className="cart-page">
        <Link className="cart-back" to="/#books"><span aria-hidden="true">←</span> Continue shopping</Link>
        <header className="cart-heading">
          <h1>Your cart</h1>
          {!loading && !error && items.length > 0 && <p aria-live="polite">{items.length} {items.length === 1 ? 'edition' : 'editions'}</p>}
        </header>
        {loading || error ? <p role={error ? 'alert' : 'status'}>{error || 'Loading your cart…'}</p> : items.length ? (
          <div className="checkout-layout cart-layout">
            <ul className="cart-items" aria-label="Cart items">
              {items.map(({ book, variant }) => <li className="cart-item" key={`${book.id}:${variant.id}`}>
                <Link className="cart-item-cover" to={`/products/${book.id}`} tabIndex={-1} aria-hidden="true">
                  <img src={book.image} alt="" width="72" height="108" />
                </Link>
                <div className="cart-item-details">
                  <p className="cart-item-edition">{variant.name} edition</p>
                  <h2><Link to={`/products/${book.id}`}>{book.title}</Link></h2>
                  <p>{variant.pages} pages · {variant.media} photos or videos</p>
                </div>
                <div className="cart-item-actions">
                  <EditionPrice edition={variant} />
                  <button className="text-button cart-remove" type="button"
                    aria-label={`Remove ${book.title}, ${variant.name}`}
                    onClick={() => onRemove(book.id, variant.id)}>Remove</button>
                </div>
              </li>)}
            </ul>
            <aside className="checkout-panel cart-summary" aria-labelledby="cart-summary-heading">
              <h2 id="cart-summary-heading">Order summary</h2>
              <OrderTotals pricing={pricing} />
              <Link className="shop-action" to="/checkout">Proceed to checkout <span aria-hidden="true">→</span></Link>
            </aside>
          </div>
        ) : (
          <section className="cart-empty" aria-labelledby="cart-empty-heading">
            <span className="cart-empty-mark" aria-hidden="true">✦</span>
            <h2 id="cart-empty-heading">Your cart is empty</h2>
            <p>Choose a storybook and edition to get started.</p>
            <Link className="shop-action" to="/#books">Browse storybooks</Link>
          </section>
        )}
      </div>
    </ProductShell>
  );
}
