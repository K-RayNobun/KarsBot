import React from 'react';
import ReactDOM from 'react-dom/client';
import './i18n';
import App from './App.jsx';
import './index.css';
import './luxury.css';
import './kars.css';
import './hub.css';
import './design.css';
import './calibration.css';
import { setupPwa } from './lib/pwa.js';

setupPwa();
// The boot screen leaves once the app has painted.
requestAnimationFrame(() => requestAnimationFrame(() => {
  const boot = document.getElementById('boot');
  if (!boot) return;
  boot.classList.add('is-gone');
  setTimeout(() => boot.remove(), 300);
}));

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

