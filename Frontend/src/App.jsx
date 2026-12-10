import React, { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { supabase } from './lib/supabase.js';
import { useStore } from './lib/store.js';
import api from './lib/api.js';

import AuthPage from './pages/AuthPage.jsx';
import BillingPage from './pages/BillingPage.jsx';
import PublicPricingPage from './pages/PublicPricingPage.jsx';
// Tools: the workflow library and its node editor, kept from Noctus 1.
import ToolsPage from './pages/ToolsPage.jsx';
import AgentDetailPage from './pages/AgentDetailPage.jsx';
import SparkDetailPage from './pages/SparkDetailPage.jsx';
import DiscoverPage from './pages/DiscoverPage.jsx';
import MarketplaceAgentPage from './pages/MarketplaceAgentPage.jsx';
// Noctus 2 — the core product.
import Shell from './v2/components/Shell.jsx';
import Home from './v2/pages/Home.jsx';
import Build from './v2/pages/Build.jsx';
import Explore from './v2/pages/Explore.jsx';
import Listing from './v2/pages/Listing.jsx';
import MyApps from './v2/pages/MyApps.jsx';
import AppPage from './v2/pages/AppPage.jsx';
import Settings from './v2/pages/Settings.jsx';
import Publish from './v2/pages/Publish.jsx';
import Creator from './v2/pages/Creator.jsx';
import Learning from './v2/pages/Learning.jsx';
import Life from './v2/pages/Life.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import NoctusSpinner from './components/NoctusSpinner.jsx';

// The backend always intercepts "/" and serves site v0/landing_site.html
// directly — in both dev and production — so this route should never
// actually render for a real visitor. The one place it *can* render is local
// dev, if someone hits the raw Vite port (5173) instead of the backend
// (4000) that actually has the landing page. Bounce them to the real thing
// instead of showing a blank/broken screen.
// Mirrors the stored theme onto <html data-theme>, which is what every colour
// token in index.css resolves against. Dark is the :root default, so the first
// paint is correct even before this runs — no white flash on load.
function ThemeSync() {
  const theme = useStore(s => s.theme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
  }, [theme]);
  return null;
}

function RootRedirect() {
  useEffect(() => {
    if (import.meta.env.DEV) {
      window.location.href = 'http://localhost:4000/';
    }
  }, []);
  return import.meta.env.DEV ? null : <Navigate to="/auth" replace />;
}

/**
 * Integrations live in Settings. Old /connections links (and OAuth returns,
 * which carry ?success= / ?error=) land there with their query intact.
 */
function ToIntegrations() {
  const params = new URLSearchParams(useLocation().search);
  params.set('section', 'integrations');
  return <Navigate to={`/settings?${params}`} replace />;
}

/** Old /profile?tab=… links: published → Publish, the rest → their Settings section. */
function LegacyProfile() {
  const tab = new URLSearchParams(useLocation().search).get('tab');
  return <Navigate to={tab === 'published' ? '/publish' : `/settings?section=${tab === 'billing' ? 'billing' : 'profile'}`} replace />;
}

function PrivateRoute({ children }) {
  const { demoMode } = useStore();
  // undefined = still checking, null = no session, object = authenticated
  const [resolvedSession, setResolvedSession] = useState(undefined);

  useEffect(() => {
    if (demoMode) { setResolvedSession('demo'); return; }

    // Subscribe first so we catch the SIGNED_IN event from the OAuth code exchange
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setResolvedSession(session ?? null);
    });

    // Also check immediately for already-established sessions (page refresh)
    supabase.auth.getSession().then(({ data: { session } }) => {
      // Only set if still undefined — onAuthStateChange may have already fired
      setResolvedSession(prev => prev === undefined ? (session ?? null) : prev);
    });

    return () => subscription.unsubscribe();
  }, [demoMode]);

  // If the URL contains an OAuth code, keep showing the spinner until Supabase
  // finishes the code exchange and onAuthStateChange fires with SIGNED_IN.
  // Without this, getSession() returns null before the exchange completes
  // and the user gets bounced back to /auth.
  const hasOAuthCode = new URLSearchParams(window.location.search).has('code');
  if (resolvedSession === undefined || (hasOAuthCode && !resolvedSession)) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: '#000' }}>
      <NoctusSpinner />
    </div>
  );
  if (!resolvedSession) return <Navigate to="/auth" replace />;
  return children;
}

export default function App() {
  const { setSupabaseSession, setUser } = useStore();
  const navigate = useNavigate();

  useEffect(() => {
    // Restore session on mount
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSupabaseSession(session);
      if (session) syncUser(session);
    });

    // Listen for auth changes (login, logout, token refresh)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSupabaseSession(session);
      if (session) {
        syncUser(session, event);
      } else {
        setUser(null);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  async function syncUser(session, event) {
    try {
      const { data } = await api.post('/auth/sync', {
        displayName: session.user.user_metadata?.full_name || session.user.user_metadata?.name,
        photoURL:    session.user.user_metadata?.avatar_url,
      });
      setUser(data.user);
      // SIGNED_IN fires both on first login and on token refresh after reload.
      // The reliable signal that it's a real login (not a refresh) is that the
      // user is currently on /auth — that's where both OAuth and magic-link
      // callbacks redirect to.
      // Everyone lands on the launcher: Noctus 2 needs no business profile
      // up front — the first app is the onboarding.
      if (event === 'SIGNED_IN' && window.location.pathname === '/auth') navigate('/home');
    } catch (e) {
      console.error('Sync error:', e);
    }
  }

  return (
    <ErrorBoundary
      message="Noctus hit an unexpected error and couldn't continue safely."
      fallback={(error, reset) => (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: 14, padding: 24, textAlign: 'center', background: 'var(--n-bg)', color: 'var(--n-ink-2)', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--n-on-surface)' }}>Something went wrong</div>
          <div style={{ fontSize: 13, color: 'var(--n-ink-5)', maxWidth: 420, lineHeight: 1.5 }}>Noctus hit an unexpected error. Reloading usually fixes it — your data is saved.</div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={reset} style={{ padding: '9px 18px', borderRadius: 8, border: '1px solid #333', background: 'var(--n-border)', color: 'var(--n-on-surface)', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600, fontSize: 12 }}>Try again</button>
            <button onClick={() => window.location.reload()} style={{ padding: '9px 18px', borderRadius: 8, border: 'none', background: '#5B8AFF', color: 'var(--n-on-surface)', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: 12 }}>Reload page</button>
          </div>
        </div>
      )}
    >
      <ThemeSync />
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/auth" element={<AuthPage />} />
      <Route path="/pricing" element={<PublicPricingPage />} />
      <Route element={<PrivateRoute><Shell /></PrivateRoute>}>
        <Route path="/home"               element={<Home />} />
        <Route path="/life"               element={<Life />} />
        <Route path="/build"              element={<Build />} />
        <Route path="/explore"            element={<Explore />} />
        <Route path="/explore/:appId"     element={<Listing />} />
        <Route path="/apps"               element={<MyApps />} />
        <Route path="/apps/:id"           element={<AppPage />} />
        <Route path="/settings"           element={<Settings />} />
        <Route path="/publish"            element={<Publish />} />
        <Route path="/u/:handle"          element={<Creator />} />
        <Route path="/profile"            element={<LegacyProfile />} />
        <Route path="/learning"           element={<Learning />} />
        <Route path="/connections"        element={<ToIntegrations />} />
        <Route path="/billing"            element={<BillingPage />} />
        {/* Tools — workflows and the node editor, carried over from Noctus 1. */}
        <Route path="/tools"              element={<ToolsPage />} />
        <Route path="/tools/spark/:sparkId" element={<SparkDetailPage />} />
        <Route path="/tools/:instanceId"  element={<AgentDetailPage />} />
        <Route path="/discover"           element={<DiscoverPage />} />
        <Route path="/discover/:agentId"  element={<MarketplaceAgentPage />} />
      </Route>
      {/* Old paths that moved. */}
      <Route path="/onboarding"   element={<Navigate to="/home" replace />} />
      <Route path="/setup-profile" element={<Navigate to="/settings?section=profile" replace />} />
      <Route path="/my-agents/*"  element={<Navigate to="/tools" replace />} />
      <Route path="/quick-create" element={<Navigate to="/home?focus=1" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </ErrorBoundary>
  );
}
