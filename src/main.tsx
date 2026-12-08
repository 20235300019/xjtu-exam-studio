import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initPwaInstallListener } from '@/core/pwa-install';
import { App } from './App';
import './styles/globals.css';

initPwaInstallListener();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
