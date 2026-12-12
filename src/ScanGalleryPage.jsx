import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import './scan-gallery.css';

function GalleryImage({ src, alt, loading, showSpinner = false }) {
  const [status, setStatus] = useState('loading');
  return <span className="scan-gallery-image" data-status={status}>
    {status === 'error' ? <span>Photo unavailable</span> :
      <img src={src} alt={alt} loading={loading} draggable={false}
        onLoad={() => setStatus('loaded')} onError={() => setStatus('error')} />}
    {showSpinner && status === 'loading' &&
      <span className="scan-photo-loading" role="status">
        <span className="scan-photo-spinner" aria-hidden="true" />
        <span>Loading photo</span>
      </span>}
  </span>;
}

export default function ScanGalleryPage() {
  const { galleryId } = useParams();
  return <Gallery key={galleryId} id={galleryId} />;
}

export function SingleScanPhoto() {
  const { source, imageId } = useParams();
  const prefix = source === 'scan' ? '/api/scanned-images/' : source === 'qr' ? '/api/qr-images/' : null;
  return <main className="scan-gallery scan-gallery-single" aria-label="Shared photo">
    {prefix && /^[a-f0-9]{48}$/.test(imageId) ?
      <GalleryImage key={source + imageId} src={prefix + imageId} alt="Shared photo" showSpinner /> :
      <p role="alert">Photo unavailable</p>}
  </main>;
}

function Gallery({ id }) {
  const [gallery, setGallery] = useState(null);
  const [error, setError] = useState('');
  const [activeImage, setActiveImage] = useState(-1);
  const viewer = useRef(null);
  const stage = useRef(null);
  const swipe = useRef(null);
  const images = gallery?.files.filter(file => file.contentType.startsWith('image/')) ?? [];
  const photo = images[activeImage];

  function openPhoto(index) {
    setActiveImage(index);
    viewer.current.showModal();
  }

  function movePhoto(direction) {
    setActiveImage(index => Math.max(0, Math.min(index + direction, images.length - 1)));
  }

  function startSwipe(event) {
    if (images.length < 2 || !event.isPrimary || event.button !== 0) return;
    swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
    event.currentTarget.dataset.dragging = 'true';
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function trackSwipe(event) {
    if (swipe.current?.id !== event.pointerId) return;
    const dx = event.clientX - swipe.current.x;
    const atEdge = dx > 0 ? activeImage === 0 : activeImage === images.length - 1;
    const width = event.currentTarget.clientWidth;
    const offset = Math.max(-width, Math.min(width, dx)) * (atEdge ? 0.2 : 1);
    event.currentTarget.style.setProperty('--drag-x', `${offset}px`);
  }

  function resetSwipe() {
    swipe.current = null;
    delete stage.current.dataset.dragging;
    stage.current.style.removeProperty('--drag-x');
  }

  function endSwipe(event) {
    if (swipe.current?.id !== event.pointerId) return;
    const dx = event.clientX - swipe.current.x;
    const dy = event.clientY - swipe.current.y;
    const distance = Math.abs(dx);
    const threshold = Math.min(100, event.currentTarget.clientWidth * 0.22);
    const flick = distance >= 26 && distance / Math.max(1, event.timeStamp - swipe.current.time) > 0.4;
    resetSwipe();
    if (distance > Math.abs(dy) && (distance >= threshold || flick)) movePhoto(dx < 0 ? 1 : -1);
  }
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/scanned-images/gallery/' + encodeURIComponent(id), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 404 ? 'This gallery is unavailable.' : 'Could not load the gallery.');
        return response.json();
      })
      .then(setGallery)
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [id]);

  return <main className="scan-gallery" aria-label="Shared gallery">
    {error && <p role="alert">{error}</p>}
    {!gallery && !error && <p role="status">Loading gallery…</p>}
    {gallery?.files.length === 0 && <p>There are no files available in this gallery.</p>}
    {gallery?.files.length > 0 && <ul className="scan-gallery-grid">
      {gallery.files.map(file => <li key={file.id} className={file.contentType.startsWith('image/') ? 'scan-gallery-photo' : undefined}>
        {file.contentType.startsWith('image/') ? <button type="button" onClick={() => openPhoto(images.indexOf(file))} aria-label={`Open ${file.name}`}>
          <GalleryImage key={file.url} src={file.url} alt="" loading="lazy" />
        </button> : <>
        {file.contentType.startsWith('video/') && <video src={file.url} controls playsInline preload="none" aria-label={file.name} />}
        {file.contentType.startsWith('audio/') && <audio src={file.url} controls preload="none" aria-label={file.name} />}
        <a className="scan-gallery-filename" href={file.url} target="_blank" rel="noreferrer">{file.name}</a>
        </>}
      </li>)}
    </ul>}
    <dialog ref={viewer} className="scan-gallery-viewer" aria-label="Photo viewer"
      onClose={() => { setActiveImage(-1); resetSwipe(); }}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          movePhoto(event.key === 'ArrowRight' ? 1 : -1);
        }
      }}>
      <div className="scan-gallery-viewer-bar">
        <span aria-live="polite">{photo ? `${activeImage + 1} / ${images.length}` : ''}</span>
        <button type="button" aria-label="Close photo viewer" onClick={() => viewer.current.close()}>×</button>
      </div>
      <div ref={stage} className="scan-gallery-stage" onPointerDown={startSwipe} onPointerMove={trackSwipe}
        onPointerUp={endSwipe} onPointerCancel={resetSwipe} onLostPointerCapture={event => {
          if (swipe.current?.id === event.pointerId) resetSwipe();
        }}>
        {photo && images.slice(Math.max(0, activeImage - 1), activeImage + 2).map((file, index) => {
          const offset = Math.max(0, activeImage - 1) + index - activeImage;
          return <div key={file.id} className="scan-gallery-slide" aria-hidden={offset !== 0}
            style={{ '--slide-x': `${offset * 100}%` }}>
            <GalleryImage src={file.url} alt={file.name} />
          </div>;
        })}
      </div>
      {images.length > 1 && <div className="scan-gallery-viewer-controls">
        <button type="button" aria-label="Previous photo" disabled={activeImage <= 0} onClick={() => movePhoto(-1)}>‹</button>
        <button type="button" aria-label="Next photo" disabled={activeImage >= images.length - 1} onClick={() => movePhoto(1)}>›</button>
      </div>}
    </dialog>
  </main>;
}
