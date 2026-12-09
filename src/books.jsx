import React, { createContext, useContext, useEffect, useState } from 'react';

const CatalogContext = createContext(null);

const defaultInrPerUsd = 90;
const usdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function browserCountry() {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (['Asia/Kolkata', 'Asia/Calcutta'].includes(timeZone)) return 'IN';
  for (const locale of navigator.languages || [navigator.language]) {
    try {
      const region = new Intl.Locale(locale).region;
      if (region && /^[A-Z]{2}$/.test(region)) return region;
    } catch {
      // Ignore malformed locale settings.
    }
  }
  return 'IN';
}

export function CatalogProvider({ children }) {
  const [fallbackCountry] = useState(browserCountry);
  const [revision, setRevision] = useState(0);
  const [catalog, setCatalog] = useState({ books: [], loading: true, error: '' });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/catalog', { signal: controller.signal, cache: 'no-store' })
      .then(response => {
        if (!response.ok) throw new Error('Could not load the storybook catalog. Refresh to try again.');
        return response.json();
      })
      .then(({ products, country, inrPerUsd }) => setCatalog({ books: products, country, inrPerUsd, loading: false, error: '' }))
      .catch(error => {
        if (!controller.signal.aborted) setCatalog({ books: [], loading: false, error: error.message });
      });
    return () => controller.abort();
  }, [revision]);

  return <CatalogContext.Provider value={{ ...catalog, currency: (catalog.country || fallbackCountry) === 'IN' ? 'INR' : 'USD', refresh: () => setRevision(value => value + 1) }}>{children}</CatalogContext.Provider>;
}

export function useCatalog() {
  return useContext(CatalogContext);
}

export function formatPrice(amount) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function useStorePrice() {
  const { currency, inrPerUsd = defaultInrPerUsd } = useCatalog();
  return { currency, inrPerUsd };
}

function displayMinor(amount, currency) {
  return currency === 'USD' ? usdFormatter.format(amount / 100) : formatPrice(amount / 100);
}

function editionPricing(edition, { currency, inrPerUsd }) {
  const { price, offerPrice, usdPriceCents, usdOfferCents } = edition;
  const inrPayable = Number.isInteger(offerPrice) && offerPrice > 0 && offerPrice < price ? offerPrice : price;
  if (currency === 'INR') return { regular: price * 100, payable: inrPayable * 100 };
  if (Number.isInteger(usdPriceCents) && usdPriceCents > 0) {
    const payable = Number.isInteger(usdOfferCents) && usdOfferCents > 0 && usdOfferCents < usdPriceCents
      ? usdOfferCents : usdPriceCents;
    return { regular: usdPriceCents, payable };
  }
  const convert = amount => Math.floor((amount * 100 + Math.floor(inrPerUsd / 2)) / inrPerUsd);
  return { regular: convert(price), payable: convert(inrPayable) };
}

export function editionPrice(edition, settings) {
  return editionPricing(edition, settings).payable;
}

export function EditionPrice({ edition }) {
  const settings = useStorePrice();
  const { regular, payable } = editionPricing(edition, settings);
  return <span className="edition-price">
    {payable < regular && <del aria-label={`Regular price ${displayMinor(regular, settings.currency)}`}>{displayMinor(regular, settings.currency)}</del>}
    <strong>{displayMinor(payable, settings.currency)}</strong>
  </span>;
}

export function getCartPricing(items, settings) {
  return items.reduce((totals, { variant }) => {
    const { regular, payable } = editionPricing(variant, settings);
    return { ...totals, subtotal: totals.subtotal + regular, total: totals.total + payable };
  }, { currency: settings.currency, subtotal: 0, total: 0 });
}

export function OrderTotals({ pricing, chargeAmount }) {
  const { currency, subtotal, total } = pricing;
  const discount = subtotal - total;
  return <>
    <p><span>Subtotal</span><strong>{displayMinor(subtotal, currency)}</strong></p>
    {discount > 0 && <p className="order-summary-discount"><span>Offer discount</span><strong>−{displayMinor(discount, currency)}</strong></p>}
    <p><span>Shipping</span><strong>Free</strong></p>
    <p><span>{currency === 'USD' ? 'Total (USD)' : 'Total payable'}</span><strong>{displayMinor(total, currency)}</strong></p>
    {currency === 'USD' && chargeAmount != null && <small className="checkout-hint">Razorpay will charge {formatPrice(chargeAmount / 100)} INR.</small>}
  </>;
}

export function BookCover({ book, name }) {
  return (
    <div className={`shop-cover shop-cover--${book.id}`}>
      <img src={book.image} alt="" width="760" height="1140" />
      <div className="shop-cover-title">
        <span>{name.trim() || book.example}</span>
        <span>{book.title}</span>
      </div>
    </div>
  );
}


export function getCartItems(cart, books) {
  return cart.flatMap(({ bookId, variantId }) => {
    const book = books.find(item => item.id === bookId);
    const variant = book?.variants.find(option => option.id === variantId);
    return book && variant ? [{ book, variant }] : [];
  });
}
