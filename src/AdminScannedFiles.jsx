import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { uploadWithProgress } from './upload-with-progress.js';
import { QrImagePreview } from './AdminQrPage.jsx';

async function scanRequest(path, options) {
  const response = await fetch(path, options);
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Check the file details and try again.');
  return result;
}

export default function AdminScannedFiles() {
  const { orderId } = useParams();
  return <ScannedFiles key={orderId} orderId={orderId} />;
}

function ScannedFiles({ orderId }) {
  const endpoint = '/api/admin/orders/' + encodeURIComponent(orderId) + '/scanned-files';
  const [files, setFiles] = useState(null);
  const [galleries, setGalleries] = useState([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [pageFilter, setPageFilter] = useState('');
  const batch = useRef(null);
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeQr, setActiveQr] = useState(null);
  const [selection, setSelection] = useState([]);
  const source = selection[0];
  const [showPreview, setShowPreview] = useState(false);
  const canPreview = /^(image|video)\//.test(source?.type || '');
  const galleryFileIds = new Set(galleries.flatMap(gallery => gallery.fileIds || []));
  const activeGallery = galleries.find(gallery => gallery.id === activeQr);
  const qrFile = activeGallery || files?.find(file => file.id === activeQr && file.shareUrl && !galleryFileIds.has(file.id));

  const query = search.trim().toLowerCase();
  const filtering = Boolean(query || status || pageFilter);
  const matchesText = (...values) => !query || values.some(value => String(value ?? '').toLowerCase().includes(query));
  const matchesFile = (file, galleryMatches = false) =>
    (!status || fileStatus(file) === status) &&
    (!pageFilter || file.pageNumber === Number(pageFilter)) &&
    (galleryMatches || matchesText(file.title, file.filename, file.pageNumber));
  const byId = new Map((files || []).map(file => [file.id, file]));
  const visibleGalleries = galleries.flatMap(gallery => {
    const galleryMatches = matchesText(gallery.title, gallery.pageNumber);
    const all = (gallery.fileIds || []).map(id => byId.get(id)).filter(Boolean);
    const matching = all.filter(file => matchesFile(file, galleryMatches));
    return matching.length || (!status && !pageFilter && galleryMatches)
      ? [{ gallery, matching, total: all.length }] : [];
  });
  const standalone = (files || []).filter(file => !galleryFileIds.has(file.id) && matchesFile(file));
  const matchCount = new Set([
    ...standalone.map(file => file.id),
    ...visibleGalleries.flatMap(({ matching }) => matching.map(file => file.id)),
  ]).size;

  function updateList(result) {
    setFiles(result.files);
    setGalleries(result.galleries || []);
  }

  useEffect(() => {
    const controller = new AbortController();
    scanRequest(endpoint, { signal: controller.signal })
      .then(updateList)
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [endpoint]);

  async function run(action, message) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(message);
    } catch (failure) {
      setError(failure.message);
    } finally {
      try {
        updateList(await scanRequest(endpoint));
      } catch (failure) {
        setError(current => current || failure.message);
      }
      setBusy(false);
    }
  }

  function upload(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const selected = fields.getAll('file');
    const title = fields.get('title').trim();
    const page = fields.get('page');
    if (!title || selected.some(file => !file.size) || selected.length > 100) {
      setNotice('');
      setError('Enter a title and choose 1–100 non-empty files.');
      return;
    }
    if (batch.current?.title !== title || batch.current?.page !== page) {
      batch.current = { title, page, uploaded: [] };
    }
    const uploaded = batch.current.uploaded;
    const totalBytes = selected.reduce((sum, file) => sum + file.size, 0);
    run(async () => {
      let sent = selected.slice(0, uploaded.length).reduce((sum, file) => sum + file.size, 0);
      setUploadProgress(Math.floor(sent / totalBytes * 100));
      try {
        for (const file of selected.slice(uploaded.length)) {
          const row = await uploadWithProgress(endpoint, file, {
            'Content-Type': 'application/octet-stream',
            'X-Scan-Title': encodeURIComponent(title),
            'X-Scan-Page': page,
            'X-Scan-Filename': encodeURIComponent(file.name),
          }, percent => setUploadProgress(Math.floor((sent + file.size * percent / 100) / totalBytes * 100)));
          uploaded.push(row);
          sent += file.size;
          setFiles(current => [...(current || []), row]);
        }

        if (uploaded.length > 1) {
          const gallery = await scanRequest(endpoint + '/galleries', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileIds: uploaded.map(row => row.id) }),
          });
          setGalleries(current => [gallery, ...current.filter(item => item.id !== gallery.id)]);
          setActiveQr(gallery.id);
        } else {
          setActiveQr(uploaded[0].id);
        }
        batch.current = null;
        form.reset();
        setSelection([]);
        setShowPreview(false);
      } finally {
        setUploadProgress(null);
      }
    }, selected.length > 1 ? 'Files uploaded and gallery QR code ready.' : 'File uploaded and QR code ready.');
  }

  function lock(file) {
    if (window.confirm(`Lock “${file.title}” permanently? It cannot be unlocked or deleted from the admin panel.`)) {
      run(() => scanRequest(`${endpoint}/${file.id}/lock`, { method: 'POST' }), 'File locked.');
    }
  }

  function showQr(file) {
    if (file.shareUrl) {
      setActiveQr(file.id);
      return;
    }
    if (window.confirm(`Create a shareable QR code for “${file.title}”? Anyone with the QR code or link can open this file.`)) {
      run(async () => {
        await scanRequest(`${endpoint}/${file.id}/share`, { method: 'POST' });
        setActiveQr(file.id);
      }, 'Shareable QR code is ready.');
    }
  }

  function remove(file) {
    if (window.confirm(`Permanently delete “${file.title}” from this order and R2?`)) {
      run(() => scanRequest(`${endpoint}/${file.id}`, { method: 'DELETE' }), 'File permanently deleted.');
    }
  }

  return (
    <div className="scanned-files-page">
      <Link to={`/admin/orders/${orderId}`}>← Order details</Link>
      <h1>Scanned files</h1>
      <p>{orderId}</p>
      <form className="admin-panel admin-qr-form" onSubmit={upload}>
        <fieldset disabled={busy || !files} className="admin-qr-form">
          <div className="admin-order-grid">
            <label>Title<input name="title" maxLength={150} required /></label>
            <label>Page number<input name="page" type="number" min={1} max={100000} step={1} required /></label>
          </div>
          <label>Files<input name="file" type="file" required multiple onChange={event => {
            batch.current = null;
            setSelection(Array.from(event.target.files));
            setShowPreview(false);
            setError('');
          }} /></label>
          {source && <p>{selection.length} selected · {fileSize(selection.reduce((sum, file) => sum + file.size, 0))}</p>}
          {selection.length === 1 && canPreview && <div>
            <button type="button" aria-expanded={showPreview} onClick={() => setShowPreview(current => !current)}>
              {showPreview ? 'Hide preview' : 'Preview file'}
            </button>
            {showPreview && <FilePreview title="Selected file preview" file={source} />}
          </div>}
          <p>Multiple files create one gallery QR. Anyone with the QR code or link can open the shared content.</p>
          {uploadProgress !== null && <div className="scan-upload-progress">
            <label>Upload progress <progress max={100} value={uploadProgress} /></label>
            <p role="status">{uploadProgress === 100
              ? '100% transferred. Saving files and preparing QR code…'
              : `Uploading… ${uploadProgress}%`}</p>
          </div>}
          <button>{busy ? 'Please wait…' : 'Upload and generate QR'}</button>
        </fieldset>
      </form>
      {error && <p className="admin-feedback" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!files && !error && <p role="status">Loading scanned files…</p>}
      {files?.length === 0 && <p>No scanned files for this order yet.</p>}
      {qrFile && <section className="admin-panel admin-qr-preview">
        <h2>{activeGallery ? 'Gallery QR' : 'QR code'} for {qrFile.title}</h2>
        <QrImagePreview url={qrFile.shareUrl} filename={`${activeGallery ? 'gallery' : 'scan'}-page-${qrFile.pageNumber}-qr.png`} />
        {['127.0.0.1', 'localhost'].includes(new URL(qrFile.shareUrl).hostname)
          && <p>This link only opens on this computer. Use a public website address for printed QR codes.</p>}
      </section>}
      {files && (files.length > 0 || galleries.length > 0) && <section className="scan-file-filters" aria-label="Filter scanned files">
        <label>Search<input type="search" placeholder="Title or filename" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label>Page<input type="number" min={1} step={1} placeholder="Any page" value={pageFilter} onChange={event => setPageFilter(event.target.value)} /></label>
        <label>Status<select value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">Any status</option>
          {['Available', 'Locked', 'Deletion pending', 'Upload failed'].map(value => <option key={value}>{value}</option>)}
        </select></label>
        {filtering && <button type="button" onClick={() => {
          setSearch('');
          setPageFilter('');
          setStatus('');
        }}>Clear filters</button>}
        <p role="status">{matchCount} {matchCount === 1 ? 'file' : 'files'}</p>
      </section>}
      {filtering && !visibleGalleries.length && !standalone.length && <p>No files match these filters.</p>}
      {visibleGalleries.length > 0 && <section className="admin-panel scanned-list">
        <h2>Galleries</h2>
        {visibleGalleries.map(({ gallery, matching, total }) => (
          <details className="scan-gallery-details" key={gallery.id} open={filtering || undefined}>
            <summary>{gallery.title} · Page {gallery.pageNumber} · {matching.length < total ? `${matching.length} of ${total}` : total} {total === 1 ? 'file' : 'files'}</summary>
            <button type="button" onClick={() => setActiveQr(gallery.id)}>View gallery QR</button>
            <ScannedFileTable files={matching} label={`Files in ${gallery.title}`} busy={busy} onLock={lock} onRemove={remove} />
          </details>
        ))}
      </section>}
      {standalone.length > 0 && <section className="scanned-list">
        <h2>Individual files</h2>
        <ScannedFileTable files={standalone} label="Individual scanned files"
          busy={busy} onLock={lock} onRemove={remove} onQr={showQr} />
      </section>}
    </div>
  );
}

function fileStatus(file) {
  return file.locked ? 'Locked' : file.deleting ? 'Deletion pending' : file.failed ? 'Upload failed' : 'Available';
}

function ScannedFileTable({ files, label, busy, onLock, onRemove, onQr }) {
  if (files.length === 0) return <p>No files remaining in this gallery.</p>;

  return <div className="admin-table-wrap">
    <table aria-label={label}>
      <thead><tr><th scope="col">Title</th><th scope="col">Page</th><th scope="col">File</th><th scope="col">Size</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
      <tbody>{files.map(file => <tr key={file.id}>
        <th scope="row">{file.title}</th>
        <td>{file.pageNumber}</td>
        <td>{!file.deleting && !file.failed && <a href={file.url} target="_blank" rel="noopener noreferrer">{file.filename || 'Open file'}</a>}</td>
        <td>{Number.isFinite(file.size) ? fileSize(file.size) : '—'}</td>
        <td>{fileStatus(file)}</td>
        <td><div className="admin-filter-actions">
          {onQr && !file.deleting && !file.failed && <button type="button" disabled={busy} onClick={() => onQr(file)}>{file.shareUrl ? 'View QR' : 'Generate QR'}</button>}
          {!file.locked && !file.deleting && !file.failed && <button type="button" disabled={busy} onClick={() => onLock(file)}>Lock</button>}
          {!file.locked && <button type="button" disabled={busy} onClick={() => onRemove(file)}>{file.deleting ? 'Retry delete' : 'Delete'}</button>}
        </div></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function FilePreview({ title, file }) {
  const [preview, setPreview] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const url = preview?.file === file ? preview.url : null;
  return (
    <section className="scan-preview">
      <h3>{title}</h3>
      {failed ? <p>This browser could not preview the file.</p>
        : url && (file.type.startsWith('video/')
          ? <video key={url} src={url} controls playsInline preload="metadata" aria-label={title} onError={() => setFailed(true)} />
          : <img src={url} alt={title} onError={() => setFailed(true)} />)}
    </section>
  );
}

function fileSize(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`;
}
