import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import App from './App.jsx';
import { useStore } from './lib/store.js';
import { clampIndyWidth } from './lib/store.js';
import './styles/index.css';
import './styles/v2.css';

// Toasts stack up from the bottom-right, which is also where Indy's launcher
// sits and where its rail opens. Offsetting the container keeps error messages
// from burying the launcher, and from landing on top of the panel when docked.
function AppToaster() {
  const indyOpen = useStore(s => s.indyOpen);
  // Tracks the rail's live width, not a fixed constant — it is drag-resizable.
  const indyWidth = useStore(s => s.indyWidth);
  return (
    <Toaster
      position="bottom-right"
      containerStyle={{ bottom: 24, right: indyOpen ? clampIndyWidth(indyWidth) + 24 : 88 }}
      toastOptions={{
        style: { background: '#1e1e2a', color: '#fff', border: '1px solid #2a2a3a', fontSize: '13px' },
        success: { iconTheme: { primary: '#4cd97a', secondary: '#1e1e2a' } },
        error: { iconTheme: { primary: '#f06060', secondary: '#1e1e2a' } },
      }}
    />
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
      <AppToaster />
    </BrowserRouter>
  </React.StrictMode>
);
