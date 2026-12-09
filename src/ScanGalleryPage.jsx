import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import './scan-gallery.css';

export default function ScanGalleryPage() {
  const { galleryId } = useParams();
  return <Gallery key={galleryId} id={galleryId} />;
}

function Gallery({ id }) {
  const [gallery, setGallery] = useState(null);
  const [error, setError] = useState('');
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

  return <main className="scan-gallery">
    <header><Link to="/">✦ Ehsaavya</Link><h1>{gallery?.title || 'Shared gallery'}</h1></header>
    {error && <p role="alert">{error}</p>}
    {!gallery && !error && <p role="status">Loading gallery…</p>}
    {gallery?.files.length === 0 && <p>There are no files available in this gallery.</p>}
    {gallery?.files.length > 0 && <ul className="scan-gallery-grid">
      {gallery.files.map(file => <li key={file.id}>
        {file.contentType.startsWith('image/') && <a href={file.url} target="_blank" rel="noreferrer">
          <img src={file.url} alt={file.name} loading="lazy" />
        </a>}
        {file.contentType.startsWith('video/') && <video src={file.url} controls playsInline preload="none" aria-label={file.name} />}
        {file.contentType.startsWith('audio/') && <audio src={file.url} controls preload="none" aria-label={file.name} />}
        <a className="scan-gallery-filename" href={file.url} target="_blank" rel="noreferrer">{file.name}</a>
      </li>)}
    </ul>}
  </main>;
}
