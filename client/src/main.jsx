import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';

// R18: Transparently attach X-Local-Auth session token to all mutating /api/* calls
const rawFetch = window.fetch.bind(window);
let cachedLocalToken = null;
let tokenPromise = null;

async function getLocalAuthToken(forceRefresh = false) {
  if (!forceRefresh && cachedLocalToken) return cachedLocalToken;
  if (!forceRefresh && tokenPromise) return tokenPromise;
  tokenPromise = rawFetch('/api/session', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      cachedLocalToken = data?.token || null;
      return cachedLocalToken;
    })
    .catch(() => null)
    .finally(() => {
      tokenPromise = null;
    });
  return tokenPromise;
}

window.fetch = async (input, init = {}) => {
  const urlStr = typeof input === 'string' ? input : input?.url || '';
  const method = String(init?.method || (typeof input !== 'string' ? input?.method : '') || 'GET').toUpperCase();
  const isLocalApi =
    urlStr.startsWith('/api/') ||
    urlStr.startsWith(`${window.location.origin}/api/`);
  const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';

  if (!isLocalApi || !isMutating) {
    return rawFetch(input, init);
  }

  const token = await getLocalAuthToken(false);
  const headers = new Headers(init?.headers || (typeof input !== 'string' ? input?.headers : undefined));
  if (token) headers.set('X-Local-Auth', token);

  let res = await rawFetch(input, { ...init, headers });
  if (res.status === 401) {
    const freshToken = await getLocalAuthToken(true);
    if (freshToken && freshToken !== token) {
      headers.set('X-Local-Auth', freshToken);
      res = await rawFetch(input, { ...init, headers });
    }
  }
  return res;
};

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error('App render error:', error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, fontFamily: 'monospace', color: '#b91c1c' }}>
          <h2>Runtime Error</h2>
          <pre>{String(this.state.error?.stack || this.state.error)}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
