import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { Toaster } from 'sonner';
import { consumeTwitchPopupLanding } from './lib/connections/twitch-oauth';

const root = document.getElementById('root')!;

if (consumeTwitchPopupLanding()) {
  // The Twitch sign-in window landed back on this site. The page that opened
  // it gets the answer from browser storage, and this window closes by itself.
  // Keep the app off this window so nothing here reads or clears the answer.
  root.textContent = 'Twitch sign-in received. This window closes by itself.';
} else {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
      <Toaster />
    </React.StrictMode>,
  );
}
