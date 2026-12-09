import { usePageTitle } from './page-title.js';
import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EditionPrice, OrderTotals, getCartItems, getCartPricing, formatPrice, useCatalog, useStorePrice } from './books.jsx';
import { ProductShell } from './ProductPage.jsx';
import './checkout.css';
import { checkoutRequest } from './checkout-api.js';

const paymentMethods = [
  ['upi', 'UPI', 'Pay with your UPI app'],
  ['card', 'Credit or debit card', 'Enter your card details on Razorpay'],
  ['netbanking', 'Net banking', 'Pay through your bank'],
];
let checkoutScript;

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  checkoutScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(window.Razorpay);
    script.onerror = () => {
      script.remove();
      checkoutScript = undefined;
      reject(new Error('Razorpay did not load. Please try again.'));
    };
    document.head.appendChild(script);
  });
  return checkoutScript;
}

function DeliveryForm({ details, user, onContinue }) {
  const [pin, setPin] = useState(details?.pin ?? '');
  const [city, setCity] = useState(details?.city ?? '');
  const [region, setRegion] = useState(details?.state ?? '');
  const [lookup, setLookup] = useState('');

  useEffect(() => {
    if (!/^[1-9][0-9]{5}$/.test(pin) || pin === details?.pin) return;
    let current = true;
    checkoutRequest(`pincode/${pin}`).then(place => {
      if (!current) return;
      setCity(place.city);
      setRegion(place.state);
      setLookup('City or district and state filled. You can edit them.');
    }).catch(() => {
      if (current) setLookup('Could not find the location. Enter your city and state manually.');
    });
    return () => { current = false; };
  }, [pin, details?.pin]);

  function changePin(event) {
    const value = event.target.value.replace(/[^0-9]/g, '').slice(0, 6);
    if (value === pin) return;
    setPin(value);
    setCity(value === details?.pin ? details.city : '');
    setRegion(value === details?.pin ? details.state : '');
    setLookup(/^[1-9][0-9]{5}$/.test(value) && value !== details?.pin ? 'Looking up PIN code…' : '');
  }

  function submit(event) {
    event.preventDefault();
    onContinue(Object.fromEntries(new FormData(event.currentTarget)));
  }

  return (
    <form className="checkout-panel checkout-form" onSubmit={submit}>
      <h2>Contact and delivery details</h2>
      <label>Full name<input className="entry" name="name" autoComplete="shipping name" maxLength={100} defaultValue={details?.name ?? user?.name} required /></label>
      <label>Email address<input className="entry" name="email" type="email" autoComplete="shipping email" defaultValue={details?.email ?? user?.email} required /></label>
      <label>Mobile number<input className="entry" name="phone" type="tel" autoComplete="shipping tel" pattern="(?:[+]91)?[6-9][0-9]{9}" placeholder="9876543210" defaultValue={details?.phone ?? user?.mobile} required /></label>
      <label>Street address<textarea className="entry" name="address" autoComplete="shipping street-address" minLength={4} maxLength={250} defaultValue={details?.address} required /></label>
      <label>Apartment or landmark (optional)<input className="entry" name="apartment" maxLength={100} autoComplete="shipping address-line2" defaultValue={details?.apartment} /></label>
      <div className="checkout-fields">
        <label>PIN code<input className="entry" name="pin" inputMode="numeric" autoComplete="shipping postal-code"
          pattern="[1-9][0-9]{5}" maxLength={6} value={pin} onChange={changePin} required /></label>
        <label>City<input className="entry" name="city" autoComplete="shipping address-level2" maxLength={100}
          value={city} onChange={event => setCity(event.target.value)} required /></label>
        <label>State<input className="entry" name="state" autoComplete="shipping address-level1" maxLength={100}
          value={region} onChange={event => setRegion(event.target.value)} required /></label>
      </div>
      {lookup && <p className="checkout-hint" role="status">{lookup}</p>}
      <p className="checkout-hint">Delivery within India.</p>
      <button className="shop-action" type="submit">Continue to payment</button>
    </form>
  );
}

function PaymentMethodOptions({ method, onChange, disabled }) {
  return (
    <fieldset className="product-variants" id="payment-method-options" disabled={disabled}>
      <legend>Pay securely with Razorpay</legend>
      {paymentMethods.map(([value, label, description]) => (
        <label className="product-variant checkout-method" key={value}>
          <input type="radio" name="payment-method" value={value}
            checked={method === value} onChange={() => onChange(value)} />
          <span><strong>{label}</strong><small>{description}</small></span>
        </label>
      ))}
    </fieldset>
  );
}

export default function CheckoutPage({ cart, user, onPaid }) {
  const [details, setDetails] = useState(null);
  const [step, setStep] = useState('delivery');
  const [ready, setReady] = useState(false);
  const [params, setParams] = useSearchParams();
  const resumeId = params.get('order');
  const [pending, setPending] = useState(null);
  const [resumeError, setResumeError] = useState('');
  const [method, setMethod] = useState(paymentMethods[0][0]);
  const [editingMethod, setEditingMethod] = useState(false);
  const [paid, setPaid] = useState(null);
  usePageTitle(paid ? 'Payment confirmed' : 'Checkout');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const paymentInProgress = useRef(false);
  const { books, loading: catalogLoading, error: catalogError } = useCatalog();
  const items = getCartItems(cart, books);
  const settings = useStorePrice();
  const pricing = getCartPricing(items, settings);
  const chargeAmount = pricing.total * (pricing.currency === 'USD' ? settings.inrPerUsd : 1);
  const summary = pending ? (pending.pricing || {
    currency: 'INR', subtotal: pending.regularAmount ?? pending.amount, total: pending.amount,
  }) : pricing;

  useEffect(() => {
    checkoutRequest('config').then(config => setReady(config.ready)).catch(() => setReady(false));
  }, []);

  useEffect(() => {
    if (!resumeId || pending?.orderId === resumeId || paid) return;
    let active = true;
    checkoutRequest('resume', { orderId: resumeId }).then(order => {
      if (!active) return;
      setPending(order);
      setMethod(order.method);
      setResumeError('');
    }).catch(error => { if (active) setResumeError(error.message); });
    return () => { active = false; };
  }, [resumeId, pending?.orderId, paid]);

  function finish(result, order) {
    if (result.status === 'paid') {
      setPaid({ id: result.orderId, amount: order.amount });
      onPaid(order.items);
      setPending(null);
      setParams({}, { replace: true });
      setMessage('');
    } else {
      setMessage(result.status === 'processing'
        ? 'Razorpay is processing the payment. Check payment status before trying again.'
        : 'Payment has not been confirmed. You can reopen Razorpay or check the status again.');
    }
  }

  async function checkStatus() {
    setBusy(true);
    try {
      finish(await checkoutRequest('status', { orderId: pending.orderId }), pending);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (paymentInProgress.current) return;
    paymentInProgress.current = true;
    setBusy(true);
    setMessage('');
    const release = () => {
      paymentInProgress.current = false;
      setBusy(false);
    };
    let verifying = false;
    try {
      const Razorpay = await loadRazorpay();
      let order = pending;
      if (order) {
        const result = await checkoutRequest('status', { orderId: order.orderId });
        if (result.status !== 'pending') {
          finish(result, order);
          release();
          return;
        }
        if (order.method !== method) {
          order = { ...order, method };
          setPending(order);
        }
      } else {
        const cartItems = items.map(({ book, variant }) => ({ bookId: book.id, variantId: variant.id }));
        const created = await checkoutRequest('orders', { items: cartItems, expectedAmount: chargeAmount, pricingCurrency: pricing.currency, delivery: details, method });
        order = { ...created, items: cartItems, method };
        setPending(order);
        setParams({ order: order.orderId }, { replace: true });
      }
      const instance = new Razorpay({
        key: order.key, order_id: order.orderId, amount: order.amount, currency: order.currency,
        name: 'Ehsaavya', description: 'Personalized hardcover storybooks',
        prefill: details ? { name: details.name, email: details.email, contact: details.phone } : undefined,
        config: { display: {
          blocks: { selected: { name: 'Selected payment method', instruments: [{ method: order.method }] } },
          sequence: ['block.selected'], preferences: { show_default_blocks: false },
        } },
        theme: { color: '#79334b' },
        modal: { ondismiss() { if (!verifying) release(); } },
        handler: async response => {
          verifying = true;
          try {
            if (response.razorpay_order_id !== order.orderId) throw new Error('Payment order does not match checkout.');
            finish(await checkoutRequest('verify', {
              orderId: order.orderId,
              paymentId: response.razorpay_payment_id, signature: response.razorpay_signature,
            }), order);
          } catch (error) {
            setMessage(error.message + ' Use Check payment status before paying again.');
          } finally {
            release();
          }
        },
      });
      instance.on('payment.failed', () => setMessage('Payment did not complete. You can retry in Razorpay.'));
      instance.open();
    } catch (error) {
      setMessage(error.message);
      release();
    }
  }

  if (paid) return <PaymentConfirmation order={paid} />;

  return (
    <ProductShell>
      <Link className="product-back" to="/cart">Back to cart</Link>
      <h1>Checkout</h1>
      {resumeId && !pending
        ? <p role={resumeError ? 'alert' : 'status'}>{resumeError || 'Loading the pending order…'} {resumeError && <Link to="/orders">View orders</Link>}</p>
        : !pending && (catalogLoading || catalogError) ? <p role={catalogError ? 'alert' : 'status'}>{catalogError || 'Loading checkout prices…'}</p>
        : items.length || pending ? <div className="checkout-layout">
        {pending ? <div className="checkout-panel">
          <h2>Complete your payment</h2>
          <p>Payment method <strong>{paymentMethods.find(([value]) => value === method)?.[1]}</strong></p>
          <button className="text-button" type="button" onClick={() => setEditingMethod(current => !current)}
            disabled={busy} aria-expanded={editingMethod}>
            {editingMethod ? 'Hide payment methods' : 'Change payment method'}
          </button>
          {editingMethod && <PaymentMethodOptions method={method} onChange={setMethod} disabled={busy} />}
          <div className="checkout-actions">
            <button className="shop-action" type="button" onClick={pay} disabled={busy || !ready}>Reopen Razorpay</button>
            <button className="text-button" type="button" onClick={checkStatus} disabled={busy}>Check payment status</button>
          </div>
          {message && <p className="checkout-message" role="status">{message}</p>}
        </div> : step === 'delivery' ? <DeliveryForm details={details} user={user} onContinue={value => {
          setDetails(value);
          setStep('payment');
          window.scrollTo(0, 0);
        }} /> : <div className="checkout-panel">
          <h2>Payment method</h2>
          <PaymentMethodOptions method={method} onChange={setMethod} disabled={busy} />
          {!ready && <p className="checkout-message" role="status">Online payment is unavailable until Razorpay is configured.</p>}
          {message && <p className="checkout-message" role="status">{message}</p>}
          <div className="checkout-actions">
            <button className="shop-action" type="button" disabled={busy || !ready} onClick={pay}>Pay {formatPrice(chargeAmount / 100)}</button>
            <button className="text-button" type="button" disabled={busy} onClick={() => setStep('delivery')}>Edit delivery details</button>
          </div>
        </div>}
        <aside className="checkout-panel">
          <h2>Order summary</h2>
          {!pending && items.map(({ book, variant }) => (
            <p key={`${book.id}:${variant.id}`}><span>{book.title} · {variant.name}</span><EditionPrice edition={variant} /></p>
          ))}
          <OrderTotals pricing={summary} chargeAmount={pending?.amount ?? chargeAmount} />
        </aside>
      </div> : <p>Your cart is empty. <Link to="/">Browse storybooks</Link></p>}
    </ProductShell>
  );
}

function PaymentConfirmation({ order }) {
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <ProductShell>
      <section className="payment-confirmation" aria-labelledby="payment-confirmed-heading">
        <header className="payment-confirmation-header">
          <span className="payment-confirmation-mark" aria-hidden="true">✓</span>
          <h1 id="payment-confirmed-heading" ref={heading} tabIndex={-1}>Payment confirmed</h1>
          <p>Your order is in. Now let’s personalize your book.</p>
        </header>
        <dl className="payment-confirmation-receipt">
          <div><dt>Order reference</dt><dd>{order.id}</dd></div>
          {Number.isFinite(order.amount) && <div><dt>Amount paid</dt><dd>{formatPrice(order.amount / 100)}</dd></div>}
        </dl>
        <section className="payment-confirmation-next" aria-labelledby="payment-next-heading">
          <h2 id="payment-next-heading">Share your story</h2>
          <p>Add your memories, photos and cover ideas to get your book started.</p>
          <div className="payment-confirmation-actions">
            <Link className="shop-action" to={`/orders/${order.id}/customize`}>Customize your book <span aria-hidden="true">→</span></Link>
            <Link className="shop-action shop-action-secondary" to={`/orders/${order.id}`}>View order</Link>
          </div>
        </section>
        <Link className="payment-confirmation-home" to="/">Continue browsing</Link>
      </section>
    </ProductShell>
  );
}
