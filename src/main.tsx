import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { repo, routeOf, syncManager } from './app';
import { App } from './ui/App';
import './ui/styles.css';

syncManager.init();
// Remove empty daily notes, except the one this page load opens.
void repo.removeEmptyDailies(routeOf(window.location.pathname).replace(/^\/o\//, ''));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
