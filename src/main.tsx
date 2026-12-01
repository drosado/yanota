import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { repo, syncManager } from './app';
import { App } from './ui/App';
import './ui/styles.css';

syncManager.init();
// Daily notes used to be created on open; remove the empty ones (except the one being opened).
void repo.removeEmptyDailies(window.location.pathname.replace(/^\/o\//, ''));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
