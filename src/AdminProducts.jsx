import React, { useEffect, useState } from 'react';
import { useCatalog } from './books.jsx';

export default function AdminProducts({ request }) {
  const [products, setProducts] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    request('products').then(result => {
      if (active) setProducts(result.products);
    }).catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [request]);

  return <>
    <h1>Products</h1>
    {error && <p className="admin-feedback" role="alert">{error}</p>}
    {!products && !error && <p role="status">Loading products…</p>}
    {products?.length === 0 && <p>No products found.</p>}
    {products?.map(product => <section className="admin-panel" key={product.id}>
      <h2>{product.title}</h2>
      {!product.active && <p>Inactive</p>}
      {product.variants.map(edition => <EditionPricing key={edition.id} productId={product.id} edition={edition} request={request} />)}
    </section>)}
  </>;
}

function EditionPricing({ productId, edition, request }) {
  const { refresh } = useCatalog();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const price = Number(fields.get('price'));
    const offer = fields.get('offerPrice');
    const offerPrice = offer === '' ? null : Number(offer);
    const toCents = name => {
      const value = fields.get(name);
      return value === '' ? null : Math.round(Number(value) * 100);
    };
    const usdPriceCents = toCents('usdPrice');
    const usdOfferCents = toCents('usdOffer');
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await request(`products/${encodeURIComponent(productId)}/editions/${encodeURIComponent(edition.id)}/pricing`, 'PATCH', { price, offerPrice, usdPriceCents, usdOfferCents });
      refresh();
      setNotice('Prices saved.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <form className="admin-edition-pricing" onSubmit={save}>
    <h3>{edition.name}</h3>
    <fieldset className="admin-price-region" disabled={busy}>
      <legend>India (INR)</legend>
      <label>Regular price (₹)<input name="price" type="number" min={1} max={1000000} step={1} defaultValue={edition.price} required /></label>
      <label>Offer price (₹)<input name="offerPrice" type="number" min={1} max={1000000} step={1} defaultValue={edition.offerPrice ?? ''} placeholder="No offer" /></label>
    </fieldset>
    <fieldset className="admin-price-region" disabled={busy}>
      <legend>Other countries (USD)</legend>
      <label>Regular price ($)<input name="usdPrice" type="number" min=".01" max={10000} step=".01" defaultValue={edition.usdPriceCents != null ? (edition.usdPriceCents / 100).toFixed(2) : ''} placeholder="Auto conversion" /></label>
      <label>Offer price ($)<input name="usdOffer" type="number" min=".01" max={10000} step=".01" defaultValue={edition.usdOfferCents != null ? (edition.usdOfferCents / 100).toFixed(2) : ''} placeholder="No custom offer" /></label>
    </fieldset>
    <button disabled={busy}>{busy ? 'Saving…' : 'Save prices'}</button>
    {notice && <p role="status">{notice}</p>}
    {error && <p className="admin-feedback" role="alert">{error}</p>}
  </form>;
}
