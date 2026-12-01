import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { dropboxRedirectUri, getDropboxAppKey, syncManager, tokenStore } from '../app';
import { finishDropboxAuth } from '../core/storage/dropbox';

export function DropboxCallback() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return; // StrictMode runs effects twice; the code is single-use.
    done.current = true;
    finishDropboxAuth(getDropboxAppKey(), dropboxRedirectUri(), new URLSearchParams(window.location.search))
      .then((tokens) => {
        tokenStore.save(tokens);
        syncManager.connect();
        navigate('/settings', { replace: true });
      })
      .catch((e: Error) => setError(e.message));
  }, [navigate]);

  return <div className="page">{error ? <div className="error">Dropbox connection failed: {error}</div> : 'Connecting to Dropbox…'}</div>;
}
