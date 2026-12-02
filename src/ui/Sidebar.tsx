import { NavLink, useNavigate } from 'react-router-dom';
import { repo, useSyncStatus, type AppSyncStatus } from '../app';
import { todayISO } from '../core/repo';
import { BUILTIN_TYPES, dailyId } from '../core/types';
import { useObjects } from './common';
import logo from './logo.png';

export function Sidebar({ onSearch }: { onSearch: () => void }) {
  const notebooks = useObjects(['notebook']);
  const navigate = useNavigate();
  const status = useSyncStatus();

  const newNote = async () => {
    const n = await repo.create('note', '');
    navigate(`/o/${n.id}`);
  };

  return (
    <nav className="sidebar">
      <div className="brand">
        <img src={logo} alt="" width={24} height={24} />
        yanota
      </div>
      <button className="search-btn" onClick={onSearch}>
        🔍 Search <kbd>Ctrl K</kbd>
      </button>
      <button className="new-btn" onClick={newNote}>
        ＋ New note
      </button>

      <div className="nav-group">
        <NavLink to={`/o/${dailyId(todayISO())}`}>☀️ Today</NavLink>
        <NavLink to="/calendar">🗓️ Calendar</NavLink>
        <NavLink to="/graph">🕸️ Graph</NavLink>
        <NavLink to="/settings">⚙️ Settings</NavLink>
      </div>

      <div className="nav-label">Objects</div>
      <div className="nav-group">
        {BUILTIN_TYPES.map((t) => (
          <NavLink key={t.name} to={`/type/${t.name}`}>
            {t.icon} {t.plural}
          </NavLink>
        ))}
      </div>

      <div className="nav-label">Notebooks</div>
      <div className="nav-group">
        {notebooks
          ?.sort((a, b) => a.title.localeCompare(b.title))
          .map((nb) => (
            <NavLink key={nb.id} to={`/o/${nb.id}`}>
              📒 {nb.title || 'Untitled'}
            </NavLink>
          ))}
        <button
          className="link-btn"
          onClick={async () => navigate(`/o/${(await repo.create('notebook', 'New notebook')).id}`)}
        >
          ＋ Notebook
        </button>
      </div>

      <NavLink to="/settings" className={`sync-status sync-${status.connected ? status.state : 'local'}`}>
        {syncLabel(status)}
      </NavLink>
    </nav>
  );
}

export function syncLabel(status: AppSyncStatus): string {
  if (!status.connected) return '⚪ Local only — connect Dropbox';
  switch (status.state) {
    case 'syncing':
      return '🔄 Syncing…';
    case 'error':
      return '⚠️ Sync error';
    case 'unauthorized':
      return '🔒 Reconnect Dropbox';
    default: {
      const time = status.lastSync ? ' ' + new Date(status.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      const pending = status.pending ? ` · ${status.pending} pending` : '';
      return `🟢 Synced${time}${pending}`;
    }
  }
}
