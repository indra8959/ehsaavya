import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import './admin-qr.css';

const SCALE = 20;
const MARGIN = 4;
const INK = '#171217';

function centerBadge(modules) {
  const { size } = modules;
  const center = (size - 1) / 2;
  const radius = Math.max(2, Math.floor(size * 0.09));
  for (let row = center - radius; row <= center + radius; row += 1) {
    for (let col = center - radius; col <= center + radius; col += 1) {
      if (modules.isReserved(row, col)) return null;
    }
  }
  return { center: size / 2, radius: radius + 0.5 };
}

function paintQr(canvas, modules, badge) {
  const { size } = modules;
  canvas.width = canvas.height = (size + MARGIN * 2) * SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size + MARGIN * 2, size + MARGIN * 2);
  ctx.translate(MARGIN, MARGIN);

  const corners = [[0, 0], [size - 7, 0], [0, size - 7]];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (!modules.get(row, col) || corners.some(([x, y]) =>
        col >= x && col < x + 7 && row >= y && row < y + 7)) continue;
      ctx.fillStyle = INK;
      if (modules.isReserved(row, col)) {
        ctx.fillRect(col, row, 1, 1);
      } else {
        ctx.beginPath();
        ctx.arc(col + 0.5, row + 0.5, 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  for (const [x, y] of corners) {
    for (const [inset, radius, color] of [[0, 1.8, INK], [1, 1.05, '#fff'], [2, 0.45, INK]]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x + inset, y + inset, 7 - 2 * inset, 7 - 2 * inset, radius);
      ctx.fill();
    }
  }

  if (badge) {
    const { center, radius } = badge;
    for (const [r, color] of [[radius, '#fff'], [radius - 0.5, '#ff8a18']]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(center, center, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(center, center - radius * 0.61);
    ctx.quadraticCurveTo(center + radius * 0.1, center - radius * 0.1, center + radius * 0.61, center);
    ctx.quadraticCurveTo(center + radius * 0.1, center + radius * 0.1, center, center + radius * 0.61);
    ctx.quadraticCurveTo(center - radius * 0.1, center + radius * 0.1, center - radius * 0.61, center);
    ctx.quadraticCurveTo(center - radius * 0.1, center - radius * 0.1, center, center - radius * 0.61);
    ctx.fill();
  }
}

export default function AdminQrPage() {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [showBadge, setShowBadge] = useState(true);
  const [uploading, setUploading] = useState(false);
  function generate(event) {
    event.preventDefault();
    const input = new FormData(event.currentTarget).get('url').trim();
    setError('');
    setResult(null);
    let url;
    try {
      url = new URL(input);
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error();
    } catch {
      setError('Enter a full website URL starting with https:// or http://.');
      return;
    }

    makeQr(url.href);
  }

  function makeQr(url) {
    try {
      setResult({ url, modules: qrModules(url) });
    } catch {
      setError('This URL is too long. Try a shorter link.');
    }
  }

  async function uploadImage(event) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('image');
    setError('');
    if (file.size > 10 * 1024 * 1024) {
      setError('The QR image must be 10 MB or smaller.');
      return;
    }
    setUploading(true);
    try {
      const response = await fetch('/api/admin/qr-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Image upload failed.');
      makeQr(data.url);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <h1>QR code generator</h1>
      <div className="admin-order-grid admin-qr-grid">
        <div>
        <form className="admin-panel admin-qr-form" onSubmit={generate}>
          <label>Website URL
            <input name="url" type="url" inputMode="url" placeholder="https://example.com" maxLength={1500} required />
          </label>
          <label className="admin-qr-check">
            <input type="checkbox" checked={showBadge} onChange={event => setShowBadge(event.target.checked)} />
            Add Ehsaavya mark
          </label>
          <button disabled={uploading}>Generate QR code</button>
        </form>
        <form className="admin-panel admin-qr-form" onSubmit={uploadImage}>
          <h2>Generate QR from an image</h2>
          <label>Image file <input type="file" name="image" accept="image/jpeg,image/png,image/webp,image/gif" required /></label>
          <p>JPG, PNG, WebP or GIF up to 10 MB. Anyone with the generated link can view this image.</p>
          <button disabled={uploading}>{uploading ? 'Uploading…' : 'Upload image and generate QR'}</button>
        </form>
        {error && <p className="admin-feedback" role="alert">{error}</p>}
        </div>
        <section className="admin-panel admin-qr-preview">
          <h2>Preview</h2>
          {result ? <QrImagePreview url={result.url} modules={result.modules} showBadge={showBadge} />
            : <p>Enter a URL to preview its QR code.</p>}
        </section>
      </div>
    </>
  );
}

function qrModules(url) {
  return QRCode.create(url, { errorCorrectionLevel: 'H' }).modules;
}

export function QrImagePreview({ url, modules: suppliedModules, showBadge = true, filename = 'ehsaavya-qr.png' }) {
  const modules = useMemo(() => suppliedModules || qrModules(url), [url, suppliedModules]);
  const canvas = useRef(null);
  const badge = showBadge ? centerBadge(modules) : null;

  useLayoutEffect(() => {
    paintQr(canvas.current, modules, showBadge ? centerBadge(modules) : null);
  }, [modules, showBadge]);

  function download() {
    const link = document.createElement('a');
    link.href = canvas.current.toDataURL('image/png');
    link.download = filename;
    link.click();
  }

  return <>
    <canvas ref={canvas} role="img" aria-label="QR code for the generated website URL" />
    <p className="admin-qr-url"><a href={url} target="_blank" rel="noopener noreferrer">{url}</a></p>
    {showBadge && !badge && <p>The center mark is hidden to keep this QR code scannable.</p>}
    {modules.size > 65 && <p>For this long URL, scan the full-size PNG.</p>}
    <button type="button" onClick={download}>Download PNG</button>
  </>;
}
