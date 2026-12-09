import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { todayISO } from '../core/repo';
import { dailyId } from '../core/types';
import { CalendarView } from './CalendarView';
import { DropboxCallback } from './DropboxCallback';
import { GoogleCallback } from './GoogleCallback';
import { ObjectPage } from './ObjectPage';
import { ObjectPicker } from './ObjectPicker';
import { Settings } from './Settings';
import { Sidebar } from './Sidebar';
import { TypeList } from './TypeList';

// The graph library is heavy: load it only when the graph is opened.
const GraphView = lazy(() => import('./GraphView').then((m) => ({ default: m.GraphView })));

export function App() {
  const [switcher, setSwitcher] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSwitcher((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <Sidebar onSearch={() => setSwitcher(true)} />
      <main className="main">
        <Routes>
          <Route path="/" element={<Navigate to={`/o/${dailyId(todayISO())}`} replace />} />
          <Route path="/o/:id" element={<ObjectPage />} />
          <Route path="/type/:type" element={<TypeList />} />
          <Route path="/calendar" element={<CalendarView />} />
          <Route path="/graph" element={<Suspense fallback={null}><GraphView /></Suspense>} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/auth/dropbox" element={<DropboxCallback />} />
          <Route path="/auth/google" element={<GoogleCallback />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {switcher && (
        <ObjectPicker
          placeholder="Search or create…"
          onClose={() => setSwitcher(false)}
          onPick={(o) => {
            setSwitcher(false);
            navigate(`/o/${o.id}`);
          }}
        />
      )}
    </div>
  );
}
