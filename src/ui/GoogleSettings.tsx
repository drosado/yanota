import { useEffect, useRef, useState } from 'react';
import type { GoogleCalendar } from '../core/google';
import { GoogleApi } from '../core/google';
import { AuthError } from '../core/storage/types';
import {
  buildGoogleClientId,
  connectGoogle,
  getGoogleClientId,
  getGoogleClientIdOverride,
  googleAccounts,
  googleRedirectUri,
  isExpired,
  setGoogleClientId,
  useGoogleAccounts,
  type GoogleAccount,
} from './googleAccounts';

/** Settings → Google: the connected accounts (e.g. personal and work). */
export function GoogleSettings() {
  const accounts = useGoogleAccounts();
  const [clientId, setClientId] = useState(getGoogleClientId());
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const connect = async (loginHint?: string) => {
    setError(null);
    abort.current = new AbortController();
    setPending(loginHint ?? '');
    try {
      const { email } = await connectGoogle({ loginHint, signal: abort.current.signal });
      if (loginHint && email.toLowerCase() !== loginHint.toLowerCase()) {
        setError(`Signed in as ${email}, so ${loginHint} still needs reconnecting.`);
      }
    } catch (e) {
      if (!abort.current.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(null);
    }
  };

  return (
    <section className="section">
      <h3>Google accounts</h3>
      <p className="muted">
        Connect the Google accounts whose calendars yanota should use, for example a personal and a work account. Google gives a
        browser app access for about an hour at a time; after that, an account needs <b>Reconnect</b> (usually one click).
      </p>
      {!clientId ? (
        <p className="muted">
          To connect Google, add your own OAuth client ID under <b>Google OAuth client ID</b> below (once per browser).
        </p>
      ) : (
        <>
          {accounts.length > 0 && (
            <ul className="google-accounts">
              {accounts.map((a) => (
                <AccountRow key={a.email} account={a} busy={pending !== null} onReconnect={() => void connect(a.email)} />
              ))}
            </ul>
          )}
          <div className="row">
            {pending === null ? (
              <button className={accounts.length ? '' : 'primary'} onClick={() => void connect()}>
                {accounts.length ? 'Connect another Google account' : 'Connect a Google account'}
              </button>
            ) : (
              <>
                <span className="muted">Waiting for the Google sign-in window…</span>
                <button onClick={() => abort.current?.abort()}>Cancel</button>
              </>
            )}
          </div>
          {error && <div className="error">{error}</div>}
        </>
      )}
      <AdvancedGoogle onChange={() => setClientId(getGoogleClientId())} />
    </section>
  );
}

function AccountRow({ account, busy, onReconnect }: { account: GoogleAccount; busy: boolean; onReconnect: () => void }) {
  const [calendars, setCalendars] = useState<GoogleCalendar[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const expired = isExpired(account);
  const [, rerender] = useState(0);
  useEffect(() => {
    if (expired) return;
    const t = setTimeout(() => rerender((n) => n + 1), account.expiresAt - 60_000 - Date.now());
    return () => clearTimeout(t);
  }, [account.expiresAt, expired]);
  const showCalendars = async () => {
    setError(null);
    try {
      setCalendars(await new GoogleApi(account.accessToken).calendars());
    } catch (e) {
      if (e instanceof AuthError) {
        // The account may have been disconnected or reconnected while the request was in flight.
        const current = googleAccounts.get(account.email);
        if (current?.accessToken === account.accessToken) googleAccounts.put({ ...current, expiresAt: 0 });
      }
      else setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <li aria-label={account.email}>
      <div className="row google-account">
        <b>{account.email}</b>
        <span className={expired ? 'error' : 'muted'}>{expired ? 'Needs reconnect' : 'Connected'}</span>
        <span className="spacer" />
        {expired ? (
          <button className="primary" onClick={onReconnect} disabled={busy}>
            Reconnect
          </button>
        ) : (
          <button onClick={() => void showCalendars()}>Show calendars</button>
        )}
        <button onClick={() => void googleAccounts.disconnect(account.email)}>Disconnect</button>
      </div>
      {calendars && (
        <ul className="muted small" aria-label={`Calendars of ${account.email}`}>
          {calendars.map((c) => (
            <li key={c.id}>
              {c.name}
              {c.primary && ' (primary)'}
            </li>
          ))}
        </ul>
      )}
      {error && <div className="error">{error}</div>}
    </li>
  );
}

function AdvancedGoogle({ onChange }: { onChange: () => void }) {
  const [id, setId] = useState(getGoogleClientIdOverride());
  const [saved, setSaved] = useState(getGoogleClientIdOverride());
  const save = (value: string) => {
    setGoogleClientId(value);
    setSaved(getGoogleClientIdOverride());
    setId(getGoogleClientIdOverride());
    onChange();
  };
  const builtin = buildGoogleClientId();
  return (
    <details className="help">
      <summary>Google OAuth client ID</summary>
      <p className="muted">
        yanota has no Google client of its own: each browser uses a client ID you create. In the Google Cloud
        console: enable the <b>Google Calendar API</b>, configure the OAuth consent screen, then create an <b>OAuth client ID</b> of type{' '}
        <b>Web application</b> with this site&apos;s origin as an authorized JavaScript origin and <code>{googleRedirectUri()}</code> as
        an authorized redirect URI. Paste the client ID below (no client secret is needed).
      </p>
      <div className="row">
        <input value={id} onChange={(e) => setId(e.target.value)} placeholder="Client ID" aria-label="Your Google client ID" />
        <button onClick={() => save(id)} disabled={id.trim() === saved}>
          Save
        </button>
        {saved && <button onClick={() => save('')}>{builtin ? 'Use this build’s client' : 'Remove'}</button>}
      </div>
    </details>
  );
}
