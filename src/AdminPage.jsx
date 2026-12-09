import { useAdminPageTitle } from './page-title.js';
import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { formatPrice, useCatalog } from './books.jsx';
import './admin.css';
import AdminAnalytics from './AdminAnalytics.jsx';
import AdminProducts from './AdminProducts.jsx';
import AdminQrPage from './AdminQrPage.jsx';
import AdminScannedFiles from './AdminScannedFiles.jsx';

const AdminChatBook = lazy(() => import('./AdminChatBook.jsx'));

async function adminRequest(path, method = 'GET', payload) {
  const response = await fetch('/api/admin/' + path, {
    method,
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(typeof result.detail === 'string' ? result.detail : 'Check your details and try again.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function useAdminData(path) {
  const [state, setState] = useState({});
  useEffect(() => {
    let active = true;
    adminRequest(path).then(data => {
      if (active) setState({ path, data });
    }).catch(error => {
      if (active) setState(previous => ({ path, error, stages: previous.data?.stages || previous.stages }));
    });
    return () => { active = false; };
  }, [path]);
  return state.path === path ? state : { stages: state.data?.stages || state.stages };
}

function Feedback({ error }) {
  return error && <p className="admin-feedback" role="alert">{error.message}</p>;
}

export default function AdminPage() {
  const session = useAdminData('session');
  const [override, setOverride] = useState(undefined);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const admin = override === undefined ? session.data : override;
  const loading = override === undefined && !session.data && !session.error;
  useAdminPageTitle(Boolean(admin), loading);

  async function submit(action) {
    setBusy(true);
    setError(null);
    try {
      setOverride(await action());
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  function login(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    submit(() => adminRequest('login', 'POST', Object.fromEntries(fields)));
  }

  return (
    <div className="admin">
      <header className="admin-top">
        <Link to="/">✦ Ehsaavya</Link>
        {admin && <nav aria-label="Admin navigation">
          <NavLink to="/admin" end>Orders</NavLink>
          <NavLink to="/admin/users">Users</NavLink>
          <NavLink to="/admin/products">Products</NavLink>
          <NavLink to="/admin/analytics">Analytics</NavLink>
          <NavLink to="/admin/qr">QR codes</NavLink>
        </nav>}
        {admin && <button type="button" disabled={busy} onClick={() => submit(async () => {
          await adminRequest('logout', 'POST');
          return null;
        })}>Sign out</button>}
      </header>
      <main className="admin-main">
        <Feedback error={error || (session.error?.status !== 401 && session.error)} />
        {loading ? <p role="status">Loading…</p> : admin ? (
          <Routes>
            <Route index element={<AdminList key="orders" />} />
            <Route path="orders/:orderId" element={<AdminOrder />} />
            <Route path="orders/:orderId/chat-book/:documentId?" element={<Suspense fallback={<p role="status">Loading editor…</p>}><AdminChatBook /></Suspense>} />
            <Route path="orders/:orderId/scanned-files" element={<AdminScannedFiles />} />
            <Route path="users" element={<AdminList key="users" users />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="products" element={<AdminProducts request={adminRequest} />} />
            <Route path="qr" element={<AdminQrPage />} />
            <Route path="*" element={<Link to="/admin">Back to orders</Link>} />
          </Routes>
        ) : (
          <form className="admin-panel admin-login" onSubmit={login}>
            <h1>Admin sign in</h1>
            <label>Admin ID<input name="adminId" autoComplete="username" required maxLength={64} /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={128} /></label>
            <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
        )}
      </main>
    </div>
  );
}

function AnalyticsPage() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('days');
  const days = ['7', '30', '90'].includes(selected) ? selected : '7';
  const { data, error } = useAdminData(`analytics?days=${days}`);

  return (
    <>
      <div className="analytics-heading">
        <h1>Website analytics</h1>
        <label>Date range<select value={days} onChange={event => setParams({ days: event.target.value })}>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </select></label>
      </div>
      <Feedback error={error} />
      {data ? <AdminAnalytics data={data} /> : !error && <p role="status">Loading analytics…</p>}
    </>
  );
}

function date(value) {
  return value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '—';
}

function AdminList({ users = false }) {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number.parseInt(params.get('page'), 10) || 1);
  const filterNames = users ? ['q'] : ['q', 'date_from', 'date_to', 'payment', 'stage', 'cancellation', 'min_price', 'max_price'];
  const filters = new URLSearchParams(filterNames.flatMap(name => {
    const value = params.get(name);
    return value ? [[name, value]] : [];
  }));
  const query = (filters.get('q') || '').slice(0, 100);
  const filterKey = filters.toString();
  const { data, error, stages } = useAdminData(`${users ? 'users' : 'orders'}?${new URLSearchParams({ ...Object.fromEntries(filters), page })}`);
  const title = users ? 'Users' : 'Orders';

  function changePage(nextPage) {
    const next = new URLSearchParams(filters);
    next.set('page', nextPage);
    setParams(next);
  }

  return (
    <>
      <h1>{title}</h1>
      <form className={users ? 'admin-search' : 'admin-panel admin-order-filters'} key={filterKey} onSubmit={event => {
        event.preventDefault();
        const values = [...new FormData(event.currentTarget)]
          .map(([name, value]) => [name, value.trim()])
          .filter(([, value]) => value);
        setParams(new URLSearchParams(values));
      }}>
        <label>{users ? 'Search by name, email or mobile' : 'Search by order ID, customer name or email'}
          <input name="q" defaultValue={query} maxLength={100} />
        </label>
        {!users && <OrderFilterFields filters={filters} stages={data?.stages || stages} />}
        <div className="admin-filter-actions">
          <button>{users ? 'Search' : 'Apply filters'}</button>
          {filterKey && <button type="button" onClick={() => setParams({})}>Clear {users ? 'search' : 'filters'}</button>}
        </div>
      </form>
      <Feedback error={error} />
      {!data && !error && <p role="status">Loading…</p>}
      {data?.items.length === 0 && <p>No matching {title.toLowerCase()}.</p>}
      {data?.items.length > 0 && (
        <div className="admin-table-wrap">
          <table aria-label={title}>
            <thead><tr>{(users ? ['Name', 'Email', 'Mobile', 'User ID'] : ['Order', 'Customer', 'Total', 'Payment', 'Fulfillment', 'Cancellation', 'Created', 'Scanned files']).map(item => <th key={item} scope="col">{item}</th>)}</tr></thead>
            <tbody>{data.items.map(item => users ? (
              <tr key={item.id}><th scope="row">{item.name || '—'}</th><td>{item.email || '—'}</td><td>{item.mobile || '—'}</td><td>{item.id}</td></tr>
            ) : (
              <tr key={item.id}>
                <th scope="row"><Link to={`/admin/orders/${item.id}`}>{item.id}</Link></th>
                <td>{item.customer || '—'}</td><td>{formatPrice(item.amount / 100)}</td><td>{item.status}</td>
                <td>{data.stages[item.stage] || '—'}</td><td>{cancellationLabels[item.cancellationStatus] || '—'}</td><td>{date(item.createdAt)}</td>
                <td><Link className="admin-scan-link" to={`/admin/orders/${item.id}/scanned-files`}>Scanned files</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {data && (page > 1 || data.hasNext) && <nav className="admin-pagination" aria-label="Pagination">
        <button type="button" disabled={page === 1} onClick={() => changePage(page - 1)}>Previous</button>
        <span>Page {page}</span>
        <button type="button" disabled={!data.hasNext} onClick={() => changePage(page + 1)}>Next</button>
      </nav>}
    </>
  );
}

function OrderFilterFields({ filters, stages }) {
  const [stage, setStage] = useState(filters.get('stage') || '');

  return (
    <div className="admin-filter-grid">
      <label>Order date from (IST)<input type="date" name="date_from" defaultValue={filters.get('date_from') || ''} /></label>
      <label>Order date to (IST)<input type="date" name="date_to" defaultValue={filters.get('date_to') || ''} /></label>
      <label>Payment status<select name="payment" defaultValue={filters.get('payment') || ''}>
        <option value="">Any payment status</option>
        <option value="pending">Pending</option>
        <option value="paid">Paid</option>
      </select></label>
      <label>Fulfillment status<select name="stage" value={stage} onChange={event => setStage(event.target.value)}>
        <option value="">Any fulfillment status</option>
        {stage && !stages?.[stage] && <option value={stage}>{stage}</option>}
        {Object.entries(stages || {}).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Cancellation<select name="cancellation" defaultValue={filters.get('cancellation') || ''}>
        <option value="">Any cancellation status</option>
        {Object.entries(cancellationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Minimum total (₹)<input type="number" name="min_price" min="0" step="0.01" defaultValue={filters.get('min_price') || ''} /></label>
      <label>Maximum total (₹)<input type="number" name="max_price" min="0" step="0.01" defaultValue={filters.get('max_price') || ''} /></label>
    </div>
  );
}

function AdminOrder() {
  const { orderId } = useParams();
  const { data, error } = useAdminData('orders/' + encodeURIComponent(orderId));
  return <>
    <Link to="/admin">← Orders</Link>
    <Feedback error={error} />
    {data?.id === orderId ? <OrderEditor key={orderId} initial={data} /> : !error && <p role="status">Loading order…</p>}
  </>;
}

const bookFields = [
  ['title', 'Book title', 150], ['author', 'Author name', 150],
  ['front', 'Front cover', 6000], ['back', 'Back cover', 6000],
  ['story', 'Story', 60000], ['chats', 'Chats', 60000], ['other', 'Other notes', 6000],
];

const cancellationLabels = { requested: 'Requested', approved: 'Approved', rejected: 'Rejected' };

function OrderEditor({ initial }) {
  const { books } = useCatalog();
  const [order, setOrder] = useState(initial);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const path = 'orders/' + encodeURIComponent(order.id);
  const stages = Object.entries(order.stages);
  const currentIndex = stages.findIndex(([stage]) => stage === order.stage);
  const shipment = order.tracking.shipment;
  const delivery = order.delivery;
  const [revision, setRevision] = useState(0);

  async function run(action, work, message) {
    setBusy(action);
    setError(null);
    setNotice('');
    try {
      await work();
      setNotice(message);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy('');
    }
  }

  function decideCancellation(event) {
    event.preventDefault();
    const status = event.nativeEvent.submitter?.value;
    if (!['approved', 'rejected'].includes(status)) return;
    if (status === 'approved' && !window.confirm('Approve cancellation for this order?')) return;
    const note = new FormData(event.currentTarget).get('note');
    run('cancellation', async () => {
      const { cancellation } = await adminRequest(path + '/cancellation', 'PATCH', { status, note });
      setOrder(current => ({ ...current, cancellation, cancellationStatus: cancellation.status }));
    }, status === 'approved' ? 'Cancellation approved.' : 'Cancellation rejected.');
  }

  function save(event, section) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const payload = section === 'tracking' ? fields : { fields, version: order.bookVersion };
    run(section, async () => {
      const saved = await adminRequest(`${path}/${section}`, 'PATCH', payload);
      if (section === 'tracking') {
        setOrder(current => ({ ...current, stage: saved.stage, tracking: saved.tracking }));
      } else {
        setOrder(current => ({ ...current, customization: saved.customization, bookVersion: saved.bookVersion, submittedAt: saved.submittedAt }));
      }
    }, section === 'tracking' ? 'Tracking updated.' : 'Book details saved.');
  }

  function download(file) {
    run('file', async () => {
      const { url } = await adminRequest(`${path}/files/${encodeURIComponent(file.id)}`);
      window.location.assign(url);
    }, 'Opening attachment…');
  }

  return (
    <>
      <h1>{order.id}</h1>
      <div className="admin-filter-actions">
        <Link className="admin-scan-link" to={`/admin/orders/${order.id}/scanned-files`}>Scanned files</Link>
        <Link className="admin-scan-link" to={`/admin/orders/${order.id}/chat-book`}>Create chats book</Link>
      </div>
      <div className="admin-order-grid">
        <section className="admin-panel">
          <h2>Order summary</h2>
          <p>{formatPrice(order.amount / 100)} · Payment {order.status} · {date(order.createdAt)}</p>
          <ul>{order.items.map(item => {
            const book = books.find(book => book.id === item.bookId);
            return (
            <li key={`${item.bookId}:${item.variantId}`}>
              {item.bookTitle || book?.title || item.bookId} · {item.variantName || book?.variants.find(variant => variant.id === item.variantId)?.name || item.variantId}
            </li>
            );
          })}</ul>
        </section>
        <section className="admin-panel">
          <h2>Customer &amp; delivery</h2>
          <address>{delivery.name}<br />{delivery.email}<br />{delivery.phone}<br />
            {[delivery.address, delivery.apartment, delivery.city, delivery.state, delivery.pin].filter(Boolean).join(', ')}
          </address>
          {order.customerAccount && <p>Account email · {order.customerAccount.email}</p>}
        </section>
      </div>
      {order.cancellation && <section className="admin-panel">
        <h2>Cancellation request</h2>
        <p>{cancellationLabels[order.cancellation.status]} · {date(order.cancellation.requestedAt)}</p>
        {order.cancellation.reason && <p>Customer reason · {order.cancellation.reason}</p>}
        {order.cancellation.note && <p>Decision note · {order.cancellation.note}</p>}
        {order.cancellation.status === 'requested' && <form onSubmit={decideCancellation}>
          <label>Note for customer (optional)<textarea name="note" maxLength={500} rows={2} /></label>
          {order.status === 'paid' && <p>Any refund must be handled separately in Razorpay.</p>}
          <div className="admin-filter-actions">
            <button type="submit" value="approved" disabled={!!busy}>Approve cancellation</button>
            <button type="submit" value="rejected" disabled={!!busy}>Reject request</button>
          </div>
        </form>}
        {!order.customization && <Feedback error={error} />}
        {!order.customization && notice && <p role="status">{notice}</p>}
      </section>}
      {order.customization ? <>
        <div className="admin-update-bar">
          <div><Feedback error={error} />{notice && <p role="status">{notice}</p>}</div>
          <button type="button" disabled={!!busy} onClick={() => run('reload', async () => {
            setOrder(await adminRequest(path));
            setRevision(value => value + 1);
          }, 'Order reloaded.')}>Reload order</button>
        </div>
        <form className="admin-panel" key={`tracking:${revision}`} onSubmit={event => save(event, 'tracking')}>
          <h2>Order status &amp; tracking</h2>
          <fieldset disabled={!!busy || order.cancellationStatus === 'approved'}>
            <div className="admin-order-grid">
              <label>Fulfillment status<select name="stage" defaultValue={order.stage}>
                {stages.slice(Math.max(0, currentIndex)).map(([stage, label]) => <option key={stage} value={stage}>{label}</option>)}
              </select></label>
              <label>Courier<input name="carrier" defaultValue={shipment?.carrier} maxLength={120} /></label>
              <label>Tracking number<input name="number" defaultValue={shipment?.number} maxLength={120} /></label>
              <label>Courier tracking URL<input name="url" type="url" defaultValue={shipment?.url} maxLength={500} /></label>
            </div>
            <button>Update tracking</button>
          </fieldset>
        </form>
        <form className="admin-panel" key={`book:${revision}`} onSubmit={event => save(event, 'customization')}>
          <h2>Book customization</h2>
          <p>{order.submittedAt ? `Customer submitted on ${date(order.submittedAt)}` : 'Awaiting customer submission'}</p>
          <fieldset disabled={!!busy}>
            <div className="admin-order-grid">
              {bookFields.map(([name, label, maxLength]) => (
                <label key={name}>{label}{maxLength <= 150
                  ? <input name={name} maxLength={maxLength} defaultValue={order.customization.fields[name]} />
                  : <textarea name={name} rows={4} maxLength={maxLength} defaultValue={order.customization.fields[name]} />}</label>
              ))}
            </div>
            <button>Save book details</button>
          </fieldset>
        </form>
        <section className="admin-panel">
          <h2>Attachments</h2>
          {order.customization.files.length === 0 ? <p>No attachments yet.</p> : (
            <ul className="admin-files">
              {order.customization.files.map(file => <li key={file.id}>
                <span>{file.name} · {bookFields.find(([name]) => name === file.category)?.[1] || file.category}</span>
                {file.downloadable
                  ? <button type="button" disabled={!!busy} onClick={() => download(file)}>Download</button>
                  : <span>Unavailable</span>}
              </li>)}
            </ul>
          )}
        </section>
      </> : <p>Fulfillment and book customization open after payment is confirmed.</p>}
    </>
  );
}
