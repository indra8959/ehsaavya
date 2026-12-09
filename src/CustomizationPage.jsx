import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { checkoutRequest } from './checkout-api.js';
import { uploadWithProgress } from './upload-with-progress.js';
import { ProductShell } from './ProductPage.jsx';
import './customization.css';

const sections = [
  { id: 'front', title: 'Front cover', label: 'Front cover ideas', max: 6000 },
  { id: 'back', title: 'Back cover', label: 'Back cover text or ideas', max: 6000 },
  { id: 'story', title: 'Your story', label: 'Memories to include', max: 60000 },
  { id: 'chats', title: 'Chats', label: 'Chat excerpts', max: 60000 },
  { id: 'other', title: 'Other notes and files', label: 'Other notes', max: 6000 },
];

function uploadFile(orderId, category, file, onProgress) {
  const path = `/api/checkout/customization/files/${encodeURIComponent(orderId)}?category=${category}`;
  return uploadWithProgress(path, file, {
    'Content-Type': 'application/octet-stream',
    'X-File-Name': encodeURIComponent(file.name),
  }, onProgress);
}

export default function CustomizationPage() {
  const { orderId } = useParams();
  return <CustomizationEditor key={orderId} orderId={orderId} />;
}

function CustomizationEditor({ orderId }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState(null);
  const active = draft?.orderId === orderId ? draft : null;

  useEffect(() => {
    let current = true;
    checkoutRequest('customization', { orderId })
      .then(data => { if (current) setDraft({ ...data, orderId }); })
      .catch(error => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [orderId]);

  function editField(key, value) {
    setDraft(previous => ({ ...previous, fields: { ...previous.fields, [key]: value } }));
    setNotice('');
  }

  async function apply(action) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  async function attach(event, category) {
    const files = Array.from(event.currentTarget.files);
    event.currentTarget.value = '';
    if (!files.length || busy) return;
    await apply(async () => {
      const failures = [];
      let savedCount = 0;
      for (const [index, file] of files.entries()) {
        const status = { category, filename: file.name, number: index + 1, total: files.length };
        setUpload({ ...status, percent: 0 });
        try {
          if (!file.size) throw new Error('This file is empty.');
          const saved = await uploadFile(orderId, category, file, percent => setUpload({ ...status, percent }));
          setDraft(previous => ({ ...previous, files: [...previous.files, saved] }));
          savedCount += 1;
        } catch (failure) {
          failures.push(`${file.name}: ${failure.message}`);
        }
      }
      setUpload(null);
      if (savedCount) setNotice(`${savedCount} ${savedCount === 1 ? 'attachment' : 'attachments'} saved.`);
      if (failures.length) setError(failures.join('\n'));
    });
  }

  function remove(fileId) {
    return apply(async () => {
      await checkoutRequest('customization/remove-file', { orderId, fileId });
      setDraft(previous => ({ ...previous, files: previous.files.filter(file => file.id !== fileId) }));
      setNotice('Attachment removed.');
    });
  }

  function save(event) {
    event.preventDefault();
    const submit = event.nativeEvent.submitter?.value === 'submit';
    return apply(async () => {
      const data = await checkoutRequest('customization/save', { orderId, fields: active.fields, submit });
      setDraft({ ...data, orderId });
      setNotice(submit ? 'Your customization has been submitted.' : 'Draft saved.');
    });
  }

  const text = encodeURIComponent(`Hi Ehsaavya, I’d like to share customization details for order ${orderId}.`);
  return (
    <ProductShell>
      <div className="order-details-page">
        <Link className="product-back" to={`/orders/${orderId}`}>Order details</Link>
        <header className="order-hero">
          <div>
            <h1>Customize your book</h1>
            {active && <p className="order-hero-reference">Order reference <strong>{orderId}</strong></p>}
          </div>
        </header>
        {!active ? <p className="order-page-message" role={error ? 'alert' : 'status'}>{error || 'Loading customization…'}</p>
          : <div className="checkout-layout customization-layout">
            <form className="checkout-panel checkout-form" onSubmit={save}>
              <fieldset className="customization-fields" disabled={busy}>
                <legend>Book details</legend>
                <label>Book title<input className="entry" maxLength={150} value={active.fields.title}
                  onChange={event => editField('title', event.target.value)} /></label>
                <label>Author name<input className="entry" maxLength={150} value={active.fields.author}
                  onChange={event => editField('author', event.target.value)} /></label>
              </fieldset>
              {sections.map(section => (
                <fieldset key={section.id} className="customization-fields" disabled={busy}>
                  <legend>{section.title}</legend>
                  {section.label && <label>{section.label}
                    <textarea className="entry" maxLength={section.max} value={active.fields[section.id]}
                      onChange={event => editField(section.id, event.target.value)} />
                  </label>}
                  <label className="customization-upload">Attach files
                    <input className="entry" type="file" multiple onChange={event => attach(event, section.id)} />
                  </label>
                  {upload?.category === section.id && <div className="customization-progress">
                    <progress aria-label="File upload progress" max={100} value={upload.percent} />
                    <p role="status">File {upload.number} of {upload.total} · {upload.filename} · {upload.percent === 100 ? '100% transferred, saving…' : `${upload.percent}%`}</p>
                  </div>}
                  {active.files.some(file => file.category === section.id) && (
                    <ul className="customization-attachments">
                      {active.files.filter(file => file.category === section.id).map(file => (
                        <li key={file.id}>
                          <span>{file.name} <small>({formatFileSize(file.size)})</small></span>
                          {file.downloadable && <Link className="text-button"
                            to={`/orders/${orderId}/files/${file.id}`}>Download</Link>}
                          <button type="button" className="text-button" disabled={busy}
                            aria-label={`Remove ${file.name}`} onClick={() => remove(file.id)}>Remove</button>
                        </li>
                      ))}
                    </ul>
                  )}
                </fieldset>
              ))}
              {active.submittedAt && <p>Last submitted {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(active.submittedAt))}.</p>}
              {notice && <p role="status">{notice}</p>}
              {error && <p className="checkout-message customization-errors" role="alert">{error}</p>}
              <div className="checkout-actions">
                <button type="submit" value="submit" className="shop-action" disabled={busy}>Submit customization</button>
                <button type="submit" value="draft" className="text-button" disabled={busy}>Save draft</button>
              </div>
            </form>
            <aside className="checkout-panel customization-whatsapp">
              <h2>Share on WhatsApp</h2>
              <p>Send your story, chats, cover ideas, photos or files to <strong>+91 89596 90512</strong>.</p>
              <a className="shop-action" href={`https://wa.me/918959690512?text=${text}`}
                target="_blank" rel="noopener noreferrer">Open WhatsApp</a>
              <p className="checkout-hint">Your order reference is prefilled. Add your message and attachments in WhatsApp.</p>
            </aside>
          </div>}
      </div>
    </ProductShell>
  );
}


function formatFileSize(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function OrderFilePage() {
  const { orderId, fileId } = useParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function download() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { url } = await checkoutRequest('customization/download', { orderId, fileId });
      window.location.assign(url);
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ProductShell>
      <Link className="product-back" to={`/orders/${orderId}/customize`}>
        Back to customization
      </Link>
      <h1>Order attachment</h1>
      <button className="shop-action" type="button" disabled={busy} onClick={download}>
        {busy ? 'Preparing download…' : 'Download file'}
      </button>
      {error && <p role="alert">{error}</p>}
    </ProductShell>
  );
}
