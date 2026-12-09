import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatPrice, useCatalog } from './books.jsx';
import { checkoutRequest, loadOrderHistory } from './checkout-api.js';
import { ProductShell } from './ProductPage.jsx';
import './checkout.css';
import './order-details.css';

const methodNames = { upi: 'UPI', card: 'Card', netbanking: 'Net banking' };

export function OrderListPage() {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    loadOrderHistory().then(receipts => { if (active) setOrders(receipts); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, []);
  const receipts = orders ?? [];
  return (
    <ProductShell>
      <div className="order-details-page orders-page">
        <header className="order-hero">
          <div>
            <h1>Your orders</h1>
            <p className="order-hero-reference">Find your storybook orders and follow their progress.</p>
          </div>
          {receipts.length > 0 && <Link className="shop-action" to="/">Browse storybooks</Link>}
        </header>

        {error ? <p className="order-page-message" role="alert">{error}</p>
          : !orders ? <p className="order-page-message" role="status">Loading your orders…</p>
          : receipts.length ? (
          <section className="orders-history" aria-labelledby="orders-history-heading">
            <div className="orders-history-heading">
              <h2 id="orders-history-heading">Order history</h2>
              <span>{receipts.length} {receipts.length === 1 ? 'order' : 'orders'}</span>
            </div>
            <ul className="orders-receipts">
              {receipts.map(({ orderId, amount, status, cancellationStatus }, index) => (
                <li key={orderId} className="orders-receipt" style={{ '--receipt-delay': `${Math.min(index, 4) * 55}ms` }}>
                  <div className="orders-receipt-ref">
                    <span>Order reference</span>
                    <strong>{orderId}</strong>
                  </div>
                  <div className="orders-receipt-total">
                    <span>Order total</span>
                    <strong>{formatPrice(amount / 100)}</strong>
                    <span>{cancellationStatus === 'approved' ? 'Cancelled' : cancellationStatus === 'requested' ? 'Cancellation requested' : status === 'paid' ? 'Paid' : 'Payment pending'}</span>
                  </div>
                  <Link className="shop-action shop-action-secondary" to={`/orders/${orderId}`}
                    aria-label={`View order ${orderId}`}>View order</Link>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section className="orders-empty" aria-labelledby="orders-empty-heading">
            <div className="orders-empty-icon" aria-hidden="true">✦</div>
            <h2 id="orders-empty-heading">No orders yet</h2>
            <p>After checkout, your order and its tracking details will appear here.</p>
            <Link className="shop-action" to="/">Browse storybooks</Link>
          </section>
        )}
      </div>
    </ProductShell>
  );
}

const orderDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

function OrderTracking({ tracking, onRefresh, refreshing }) {
  if (!tracking) return null;
  const { current, steps, shipment } = tracking;
  const currentStep = steps.findIndex(step => step.state === 'current');
  return (
    <section className="checkout-panel order-tracking" aria-labelledby="order-tracking">
      <div className="order-tracking-heading">
        <h2 id="order-tracking">Track your order</h2>
        <button className="text-button" type="button" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? 'Refreshing…' : 'Refresh tracking'}
        </button>
      </div>
      {!current && <p>Tracking starts after your payment is confirmed.</p>}
      <ol className="order-timeline">
        {steps.map((step, index) => (
          <li key={step.label} data-state={step.state} data-progress={index < currentStep}
            aria-current={step.state === 'current' ? 'step' : undefined}
            style={{ '--milestone-delay': `${index * 45}ms` }}>
            <div className="tracking-milestone">
              <strong>{step.label}</strong>
              {step.date && <time dateTime={step.date}>{orderDate.format(new Date(step.date))}</time>}
            </div>
            {step.state === 'current' && <span className="tracking-current">Current status</span>}
          </li>
        ))}
      </ol>
      {shipment && <div className="tracking-shipment">
        <p><strong>{shipment.carrier}</strong> · {shipment.number}</p>
        {shipment.url?.startsWith('https://') && (
          <a href={shipment.url} target="_blank" rel="noopener noreferrer">Track with courier</a>
        )}
      </div>}
    </section>
  );
}

function OrderCancellation({ order, onRequested }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(null);
  const deadline = Date.parse(order.cancellationDeadline);
  const [withinWindow, setWithinWindow] = useState(() => Date.now() < deadline);
  const cancellation = order.cancellation || submitted;

  useEffect(() => {
    const remaining = deadline - Date.now();
    setWithinWindow(remaining > 0);
    if (remaining > 0) {
      const timer = setTimeout(() => setWithinWindow(false), remaining);
      return () => clearTimeout(timer);
    }
  }, [deadline]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !withinWindow) return;
    const reason = new FormData(event.currentTarget).get('reason');
    setBusy(true);
    setError('');
    try {
      const result = await checkoutRequest('cancellation', { orderId: order.orderId, reason });
      setSubmitted(result.cancellation);
      onRequested(result.cancellation);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  if (!cancellation && !withinWindow && !busy && !error) return null;
  const messages = {
    requested: 'Your cancellation request is awaiting review.',
    approved: 'Your cancellation request was approved.',
    rejected: 'Your cancellation request was declined.',
  };
  return <section className="order-cancellation" aria-label="Order cancellation">
    {cancellation ? <>
      <h2>Cancellation status</h2>
      <p role="status">{messages[cancellation.status]}</p>
      {cancellation.note && <p>{cancellation.note}</p>}
    </> : <>
      {withinWindow && <button type="button" className="text-button order-cancel-trigger" aria-expanded={open}
        onClick={() => setOpen(value => !value)} disabled={busy}>Request cancellation</button>}
      {withinWindow && open && <form className="checkout-form" onSubmit={submit}>
        <label>Reason (optional)<textarea className="entry" name="reason" maxLength={500} disabled={busy} /></label>
        <button className="shop-action" disabled={busy}>{busy ? 'Sending…' : 'Send cancellation request'}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}

export function OrderPage() {
  const { books } = useCatalog();
  const { orderId } = useParams();
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [loadedRefresh, setLoadedRefresh] = useState(0);
  const [refreshError, setRefreshError] = useState('');
  const activeResult = result?.orderId === orderId ? result : null;

  useEffect(() => {
    let current = true;
    checkoutRequest('order-details', { orderId }).then(order => {
      if (current) {
        setResult({ orderId, order });
        setRefreshError('');
      }
    }).catch(error => {
      if (current) {
        setRefreshError(error.message);
        setResult(previous => previous?.orderId === orderId && previous.order
          ? previous : { orderId, error: error.message });
      }
    }).finally(() => {
      if (current) setLoadedRefresh(refresh);
    });
    return () => { current = false; };
  }, [orderId, refresh]);

  const order = activeResult?.order;
  const delivery = order?.delivery;
  const cancellationStatus = order?.cancellation?.status;
  const currentMilestone = order?.tracking?.steps.find(step => step.state === 'current')?.label;
  return (
    <ProductShell>
      <div className="order-details-page">
        <Link className="product-back" to="/orders">Your orders</Link>
        <header className="order-hero">
          <div>
            <h1>Order details</h1>
            {order && <p className="order-hero-reference"><span>Order reference</span> {order.orderId}</p>}
          </div>
          {order && <div className="order-hero-progress">
            <span>Latest milestone</span>
            <strong>{cancellationStatus === 'approved' ? 'Cancelled' : currentMilestone ?? 'Awaiting payment'}</strong>
          </div>}
        </header>
        {activeResult?.error ? <p className="order-page-message" role="alert">{activeResult.error}</p>
        : !order ? <p className="order-page-message" role="status">Loading order details…</p>
        : <>
          {order.status === 'paid' && cancellationStatus !== 'approved' && <div className="checkout-actions">
            <Link className="shop-action" to={`/orders/${orderId}/customize`}>Customize your book</Link>
          </div>}
          {order.status === 'pending' && !['requested', 'approved'].includes(cancellationStatus) && <div className="checkout-actions">
            <Link className="shop-action" to={`/checkout?order=${orderId}`}>Continue payment</Link>
          </div>}
          <OrderTracking tracking={order.tracking} refreshing={loadedRefresh !== refresh}
            onRefresh={() => setRefresh(value => value + 1)} />
          {refreshError && <p role="status">{refreshError}</p>}
          <div className="checkout-layout order-details-grid">
          <section className="checkout-panel" aria-labelledby="order-items">
            <h2 id="order-items">Storybooks</h2>
            <ul className="order-list">
              {order.items.map(({ bookId, variantId, unit_price, bookTitle, variantName }) => {
                const book = books.find(item => item.id === bookId);
                const variant = book?.variants.find(item => item.id === variantId);
                return (
                  <li key={`${bookId}:${variantId}`}>
                    {book && <img className="order-book-cover" src={book.image} alt="" width="48" height="72" />}
                    <div className="order-book-label">
                      {book ? <Link to={`/products/${bookId}`}>{bookTitle || book.title}</Link> : <span>{bookTitle || bookId}</span>}
                      <span>{variantName || variant?.name || variantId}</span>
                    </div>
                    {Number.isFinite(unit_price) && <strong>{formatPrice(unit_price / 100)}</strong>}
                  </li>
                );
              })}
            </ul>
            <p className="order-total"><span>Total</span><strong>{formatPrice(order.amount / 100)}</strong></p>
          </section>
          <div className="order-side">
            <section className="checkout-panel" aria-labelledby="order-payment">
              <h2 id="order-payment">Payment</h2>
              <p className="order-status" data-paid={order.status === 'paid'}>{order.status === 'paid' ? 'Paid' : 'Pending'}</p>
              <dl className="order-reference">
                {order.paymentId && <><dt>Payment reference</dt><dd>{order.paymentId}</dd></>}
                {order.paymentMethod && <><dt>Payment method</dt><dd>{methodNames[order.paymentMethod] ?? order.paymentMethod}</dd></>}
                <dt>Order date</dt><dd>{orderDate.format(new Date(order.createdAt))}</dd>
              </dl>
            </section>
            <section className="checkout-panel" aria-labelledby="order-delivery">
              <h2 id="order-delivery">Delivery address</h2>
              <address className="order-address">
                <strong>{delivery.name}</strong>
                <span>{delivery.address}</span>
                {delivery.apartment && <span>{delivery.apartment}</span>}
                <span>{delivery.city}, {delivery.state} {delivery.pin}</span>
                <span>{delivery.phone}</span>
                <span>{delivery.email}</span>
              </address>
            </section>
          </div>
          </div>
          <OrderCancellation key={orderId} order={order} onRequested={cancellation => {
            setResult(previous => previous?.orderId === orderId
              ? { ...previous, order: { ...previous.order, cancellation } } : previous);
          }} />
        </>}
      </div>
    </ProductShell>
  );
}
