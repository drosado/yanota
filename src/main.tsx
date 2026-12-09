import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { repo, routeOf, syncManager } from './app';
import { calendarSync } from './ui/calendarSync';
import { App } from './ui/App';
import './ui/fonts';
import { preferences } from './ui/preferences';
import './ui/styles.css';

preferences.init(); // before the first render
// The Google sign-in window closes itself right away: a sync started there could be cut off mid-push.
if (routeOf(window.location.pathname) !== '/auth/google') {
  syncManager.init();
  calendarSync.init();
  // Remove empty daily notes, except the one this page load opens.
  void repo.removeEmptyDailies(routeOf(window.location.pathname).replace(/^\/o\//, ''));
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
