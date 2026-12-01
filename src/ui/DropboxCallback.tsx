import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { dropboxRedirectUri, getDropboxAppKey, syncManager, tokenStore } from '../app';
import { DropboxStorage, finishDropboxAuth, type DropboxTokens } from '../core/storage/dropbox';

export function DropboxCallback() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return; // StrictMode runs effects twice; the code is single-use.
    done.current = true;
    finishDropboxAuth(getDropboxAppKey(), dropboxRedirectUri(), new URLSearchParams(window.location.search))
      .then((tokens) => {
        // Reconnecting replaces an earlier grant: revoke it (best effort) so it cannot be used again.
        const previous = tokenStore.load();
        const previousKey = syncManager.appKey ?? getDropboxAppKey();
        tokenStore.save(tokens);
        if (previous && previous.refreshToken !== tokens.refreshToken) {
          let old: DropboxTokens | null = previous;
          void new DropboxStorage(previousKey, { load: () => old, save: (t) => void (old = t) })
            .revoke()
            .catch((e) => console.warn('[yanota] revoking the previous token failed', e));
        }
        syncManager.connect();
        navigate('/settings', { replace: true });
      })
      .catch((e: Error) => setError(e.message));
  }, [navigate]);

  return <div className="page">{error ? <div className="error">Dropbox connection failed: {error}</div> : 'Connecting to Dropbox…'}</div>;
}
