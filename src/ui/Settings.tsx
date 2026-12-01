import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db, dropboxRedirectUri, getDropboxAppKey, setDropboxAppKey, syncManager, tokenStore, useSyncStatus } from '../app';
import { exportFileName, exportFiles, exportZip } from '../core/export';
import { startDropboxAuth } from '../core/storage/dropbox';
import { downloadFile } from './download';

export function Settings() {
  const status = useSyncStatus();
  const [appKey, setAppKey] = useState(getDropboxAppKey());
  const connected = !!tokenStore.load();

  const connect = async () => {
    setDropboxAppKey(appKey);
    await startDropboxAuth(appKey.trim(), dropboxRedirectUri());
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

      <Backup />

      <section className="section">
        <h3>Storage · Dropbox</h3>
        <p className="muted">
          Every object is stored as a Markdown file in <code>Dropbox/Apps/&lt;your app name&gt;/</code>. Edits are saved locally
          first and synced automatically, so yanota keeps working offline.
        </p>
        <div className="prop">
          <label>Status</label>
          <div className="prop-value">
            {!status.connected ? (
              'Not connected (local only)'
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
        <div className="prop">
          <label>App key</label>
          <div className="prop-value">
            <input value={appKey} onChange={(e) => setAppKey(e.target.value)} placeholder="e.g. a1b2c3d4e5f6g7h" />
          </div>
        </div>
        <div className="row">
          {connected ? (
            <>
              <button className="primary" onClick={() => syncManager.syncNow()}>
                Sync now
              </button>
              <button onClick={connect} disabled={!appKey.trim()}>
                Reconnect
              </button>
              <button onClick={() => syncManager.disconnect()}>Disconnect</button>
              <button className="danger" onClick={resetCache}>
                Re-download from Dropbox
              </button>
            </>
          ) : (
            <button className="primary" onClick={connect} disabled={!appKey.trim()}>
              Connect Dropbox
            </button>
          )}
        </div>

        <details className="help">
          <summary>How to get an app key (one-time setup)</summary>
          <ol>
            <li>
              Go to <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noreferrer">dropbox.com/developers/apps</a> →{' '}
              <b>Create app</b>.
            </li>
            <li>
              Choose <b>Scoped access</b> and <b>App folder</b>, and give it a name (e.g. <code>yanota</code>).
            </li>
            <li>
              In <b>Permissions</b>, enable <code>files.metadata.read</code>, <code>files.content.read</code> and{' '}
              <code>files.content.write</code>, then <b>Submit</b>.
            </li>
            <li>
              In <b>Settings → OAuth 2 → Redirect URIs</b>, add <code>{dropboxRedirectUri()}</code>.
            </li>
            <li>
              Copy the <b>App key</b> into the field above and click <b>Connect Dropbox</b>. (No app secret is needed: yanota uses
              PKCE.)
            </li>
          </ol>
        </details>
      </section>

      <section className="section">
        <h3>Coming later</h3>
        <ul className="muted">
          <li>Google Calendar sync for meetings</li>
          <li>Other storage backends: Amazon S3, Google Drive, local folder (desktop app)</li>
          <li>Custom object types with your own fields</li>
        </ul>
      </section>
    </div>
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
