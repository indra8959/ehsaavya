import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import ChatBookEditor from './ChatBookEditor.jsx';

async function request(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(typeof result.detail === 'string' ? result.detail : 'Could not complete the chat book request.');
  }
  return response;
}

export default function AdminChatBook() {
  const { orderId, documentId } = useParams();
  const base = '/admin/orders/' + encodeURIComponent(orderId);
  const api = '/api' + base + '/chat-book';
  const list = base + '/chat-book';
  return documentId
    ? <ChatBook key={orderId + ':' + documentId} endpoint={api + '/' + encodeURIComponent(documentId)} back={list} />
    : <DocumentList key={orderId} endpoint={api} base={base} />;
}

function DocumentList({ endpoint, base }) {
  const [documents, setDocuments] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    request(endpoint, { signal: controller.signal }).then(response => response.json())
      .then(result => setDocuments(result.documents))
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [endpoint]);

  async function create(event) {
    event.preventDefault();
    if (busy) return;
    const title = new FormData(event.currentTarget).get('title').trim();
    if (!title) {
      setError('Enter a document title.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      }).then(response => response.json());
      navigate(base + '/chat-book/' + result.id);
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  async function deleteDocument(document) {
    if (deletingId || !window.confirm(`Permanently delete “${document.title}” and its uploaded assets?`)) return;
    setDeletingId(document.id);
    setError('');
    try {
      await request(endpoint + '/' + encodeURIComponent(document.id), { method: 'DELETE' });
      setDocuments(items => items.filter(item => item.id !== document.id));
    } catch (failure) {
      setError(failure.message);
      try {
        const result = await request(endpoint).then(response => response.json());
        setDocuments(result.documents);
      } catch {
        // Keep the current list so the admin can retry.
      }
    } finally {
      setDeletingId(null);
    }
  }

  return <>
    <Link to={base}>← Order details</Link>
    <h1>Chats book documents</h1>
    <form className="admin-panel admin-search" onSubmit={create}>
      <label>Document title<input name="title" maxLength={120} required /></label>
      <button disabled={busy}>{busy ? 'Creating…' : 'New document'}</button>
    </form>
    {error && <p className="admin-feedback" role="alert">{error}</p>}
    {!documents && !error && <p role="status">Loading documents…</p>}
    {documents?.length === 0 && <p>No saved documents for this order yet.</p>}
    {documents?.length > 0 && <div className="admin-table-wrap">
      <table aria-label="Saved chats book documents">
        <thead><tr><th scope="col">Document</th><th scope="col">Pages</th><th scope="col">Updated</th><th scope="col">Actions</th></tr></thead>
        <tbody>{documents.map(document => <tr key={document.id}>
          <th scope="row">{document.title}</th>
          <td>{document.pageCount}</td>
          <td>{document.updatedAt ? new Date(document.updatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '—'}</td>
          <td>
            {!document.deleting && <Link to={base + '/chat-book/' + document.id} aria-label={`Edit ${document.title}`}>Edit</Link>}{' '}
            <button type="button" disabled={deletingId !== null} onClick={() => deleteDocument(document)}>
              {deletingId === document.id ? 'Deleting…' : document.deleting ? 'Retry delete' : 'Delete'}
            </button>
          </td>
        </tr>)}</tbody>
      </table>
    </div>}
  </>;
}

function ChatBook({ endpoint, back }) {
  const navigate = useNavigate();
  const [book, setBook] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const storage = useRef({ revision: 0, saved: '', pending: null, timer: null, task: null });

  useEffect(() => {
    const controller = new AbortController();
    request(endpoint, { signal: controller.signal }).then(response => response.json()).then(result => {
      storage.current.revision = result.revision;
      storage.current.saved = JSON.stringify({ draft: result.draft, pages: result.pages });
      setBook(result);
      setStatus(result.revision ? 'Saved to database' : '');
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [endpoint]);

  const flush = useCallback(async () => {
    const current = storage.current;
    clearTimeout(current.timer);
    if (current.task) return current.task;
    if (!current.pending) return true;
    setError('');
    setStatus('Saving…');
    current.task = Promise.resolve().then(async () => {
      try {
        while (current.pending) {
          const entry = current.pending;
          current.pending = null;
          if (entry === current.saved) continue;
          try {
            const result = await request(endpoint, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...JSON.parse(entry), revision: current.revision }),
            }).then(response => response.json());
            current.saved = entry;
            current.revision = result.revision;
          } catch (failure) {
            current.pending ||= entry;
            throw failure;
          }
        }
        setStatus('Saved to database');
        return true;
      } catch (failure) {
        setStatus('Unsaved changes');
        setError(failure.message);
        return false;
      } finally {
        current.task = null;
      }
    });
    return current.task;
  }, [endpoint]);

  const onChange = useCallback(snapshot => {
    const current = storage.current;
    const entry = JSON.stringify(snapshot);
    if (entry === current.pending || (!current.task && entry === current.saved && !current.pending)) return;
    current.pending = entry;
    setStatus('Unsaved changes');
    clearTimeout(current.timer);
    current.timer = setTimeout(flush, 650);
  }, [flush]);

  useEffect(() => {
    function protectUnsaved(event) {
      if (storage.current.pending || storage.current.task) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', protectUnsaved);
    return () => {
      window.removeEventListener('beforeunload', protectUnsaved);
      void flush();
    };
  }, [flush]);

  const assets = useMemo(() => ({
    async read(id, signal) {
      const response = await request(endpoint + '/assets/' + encodeURIComponent(id), { signal });
      return response.blob();
    },
    write(id, blob, signal) {
      return request(endpoint + '/assets/' + encodeURIComponent(id), { method: 'PUT', body: blob, signal });
    },
  }), [endpoint]);

  return (
    <>
      <div className="chat-book-status">
        <Link to={back} onClick={async event => {
          if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
          event.preventDefault();
          if (await flush()) navigate(back);
        }}>← Saved documents</Link>
        {book && <strong>{book.title}</strong>}
        <span role="status">{status}</span>
        {book && <button type="button" onClick={flush}>Save now</button>}
      </div>
      {error && <p className="admin-feedback" role="alert">{error}</p>}
      {!book && !error && <p role="status">Loading chat book…</p>}
      {book && <ChatBookEditor initial={book.draft} onChange={onChange} assets={assets} />}
    </>
  );
}
