import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import {
  buildDropboxAppKey,
  db,
  dropboxRedirectUri,
  getDropboxAppKey,
  getDropboxAppKeyOverride,
  setDropboxAppKey,
  syncManager,
  tokenStore,
  useSyncStatus,
} from '../app';
import { SOURCE_URL, sourceUrl } from '../config';
import { exportFileName, exportFiles, exportZip } from '../core/export';
import { startDropboxAuth } from '../core/storage/dropbox';
import { Appearance } from './Appearance';
import { downloadFile } from './download';
import { CalendarSettings } from './CalendarSettings';
import { GoogleSettings } from './GoogleSettings';

export function Settings() {
  const status = useSyncStatus();
  const connected = !!tokenStore.load();
  const appKey = getDropboxAppKey();
  const [busy, setBusy] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  const connect = () => {
    setConnectError(null);
    startDropboxAuth(getDropboxAppKey(), dropboxRedirectUri()).catch((e) =>
      setConnectError(`Could not start the Dropbox sign-in: ${e instanceof Error ? e.message : String(e)}`),
    );
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      await syncManager.disconnect();
    } finally {
      setBusy(false);
    }
  };

  const resetCache = async () => {
    const pending = await db.objects.where('dirty').equals(1).count();
    const msg = pending
      ? `${pending} local change(s) have not been synced yet and will be LOST. Re-download everything from Dropbox anyway?`
      : 'Clear the local copy and re-download everything from Dropbox?';
    if (!confirm(msg)) return;
    await db.objects.clear();
    await db.meta.clear();
    syncManager.syncNow();
  };

  return (
    <div className="page">
      <h1>⚙️ Settings</h1>

      <Appearance />

      <Backup />

      <section className="section">
        <h3>Storage · Dropbox</h3>
        <p className="muted">
          Connect your Dropbox to back up your notes and use them on several devices. Every object is stored as a Markdown file in
          yanota&apos;s own folder under <code>Dropbox/Apps/</code>; yanota can only access that folder. Edits are saved in this browser
          first and synced automatically, so yanota keeps working offline.
        </p>
        <div className="prop">
          <label>Status</label>
          <div className="prop-value">
            {!status.connected ? (
              'Not connected: notes are only in this browser'
            ) : (
              <>
                {status.state}
                {status.lastSync && ` · last sync ${new Date(status.lastSync).toLocaleString()}`}
                {status.pending > 0 && ` · ${status.pending} pending`}
              </>
            )}
            {status.error && <div className="error">{status.error}</div>}
          </div>
        </div>
        <div className="row">
          {connected ? (
            <>
              <button className="primary" onClick={() => syncManager.syncNow()}>
                Sync now
              </button>
              {status.state === 'unauthorized' && (
                <button onClick={connect} disabled={!appKey}>
                  Reconnect
                </button>
              )}
              <button onClick={disconnect} disabled={busy}>
                Disconnect
              </button>
              <button className="danger" onClick={resetCache}>
                Re-download from Dropbox
              </button>
            </>
          ) : (
            <button className="primary" onClick={connect} disabled={!appKey}>
              Connect Dropbox
            </button>
          )}
        </div>
        {connectError && <div className="error">{connectError}</div>}
        {connected && (
          <p className="muted small">Disconnecting revokes yanota's access at Dropbox; your notes stay in this browser and in Dropbox.</p>
        )}

        <AdvancedDropbox />
      </section>

      <GoogleSettings />

      <CalendarSettings />

      <About />
    </div>
  );
}

function About() {
  return (
    <section className="section">
      <h3>About</h3>
      <p className="muted">
        yanota is free software: you can redistribute and modify it under the GNU General Public License, version 3 or (at your
        option) any later version. It comes with no warranty.
      </p>
      <ul className="about-links">
        <li>
          <a href={sourceUrl()} target="_blank" rel="noreferrer">
            Source code
          </a>
        </li>
        <li>
          <a href={`${SOURCE_URL}/blob/master/LICENSE`} target="_blank" rel="noreferrer">
            GNU GPL v3
          </a>
        </li>
        <li>
          <a href={`${import.meta.env.BASE_URL}licenses.txt`} target="_blank" rel="noreferrer">
            Third-party licences
          </a>
        </li>
      </ul>
    </section>
  );
}

/** For people running their own copy of yanota at another address: their own Dropbox app. */
function AdvancedDropbox() {
  const [key, setKey] = useState(getDropboxAppKeyOverride());
  const [saved, setSaved] = useState(getDropboxAppKeyOverride());
  const save = (value: string) => {
    setDropboxAppKey(value);
    setSaved(getDropboxAppKeyOverride());
    setKey(getDropboxAppKeyOverride());
  };
  return (
    <details className="help">
      <summary>Advanced: use your own Dropbox app</summary>
      <p className="muted">
        Only needed if you run your own copy of yanota at another address. This browser then connects through your app instead of
        yanota&apos;s (<code>{buildDropboxAppKey()}</code>).
      </p>
      <ol>
        <li>
          Go to <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noreferrer">dropbox.com/developers/apps</a> →{' '}
          <b>Create app</b>: <b>Scoped access</b>, <b>App folder</b>, any unique name.
        </li>
        <li>
          In <b>Permissions</b>, enable <code>files.metadata.read</code>, <code>files.content.read</code> and{' '}
          <code>files.content.write</code>, then <b>Submit</b>.
        </li>
        <li>
          In <b>Settings → OAuth 2 → Redirect URIs</b>, add <code>{dropboxRedirectUri()}</code>.
        </li>
        <li>Paste the <b>App key</b> below (no app secret is needed: yanota uses PKCE).</li>
      </ol>
      <div className="row">
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="App key" aria-label="Your Dropbox app key" />
        <button onClick={() => save(key)} disabled={key.trim() === saved}>
          Save
        </button>
        {saved && <button onClick={() => save('')}>Use yanota&apos;s app</button>}
      </div>
      {saved && <p className="muted small">This browser uses your app key; disconnect and connect again to switch.</p>}
    </details>
  );
}

function Backup() {
  const count = useLiveQuery(() => db.objects.filter((o) => !o.deleted).count(), []);
  const [error, setError] = useState<string | null>(null);
  const exportAll = async () => {
    setError(null);
    try {
      const files = exportFiles(await db.objects.toArray());
      downloadFile(exportFileName(), exportZip(files), 'application/zip');
    } catch (e) {
      setError(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <section className="section">
      <h3>Backup</h3>
      <p className="muted">
        {count === undefined ? '…' : `${count} object${count === 1 ? '' : 's'}`} in this browser. Export downloads them as
        Markdown files in a .zip, in the same folders as in Dropbox.
      </p>
      <div className="row">
        <button className="primary" onClick={exportAll} disabled={!count}>
          Export as .zip
        </button>
      </div>
      {error && <div className="error">{error}</div>}
    </section>
  );
}
