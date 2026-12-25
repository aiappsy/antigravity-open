// Optional password gate for Cloud Run / hosted personal deployments.
// When OPEN_GRAVITY_ACCESS_PASSWORD is unset (local desktop/dev mode), this is a no-op.
const crypto = require('crypto');

const COOKIE_NAME = 'og_auth';

function getConfiguredPassword() {
  return String(process.env.OPEN_GRAVITY_ACCESS_PASSWORD || '').trim();
}

function isPasswordRequired() {
  return getConfiguredPassword().length > 0;
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str), 'utf8').digest();
}

function expectedCookieValue() {
  const pwd = getConfiguredPassword();
  return crypto.createHmac('sha256', sha256(`og-cloud-key:${pwd}`)).update('authenticated-v1').digest('hex');
}

function verifyPassword(candidate) {
  const pwd = getConfiguredPassword();
  if (!pwd || typeof candidate !== 'string' || !candidate) return false;
  return crypto.timingSafeEqual(sha256(candidate), sha256(pwd));
}

function parseCookies(header) {
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isAuthenticated(req) {
  if (!isPasswordRequired()) return true;
  const cookies = parseCookies(req.headers?.cookie);
  const val = cookies[COOKIE_NAME];
  if (!val) return false;
  const expected = expectedCookieValue();
  const a = Buffer.from(val, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function setAuthCookie(req, res) {
  const isSecure = Boolean(process.env.K_SERVICE || req.headers['x-forwarded-proto'] === 'https');
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(expectedCookieValue())}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=2592000',
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

function requireCloudAuth(req, res, next) {
  if (!isPasswordRequired()) return next();
  if (req.path === '/health' || req.path === '/auth/status' || req.path === '/auth/login' || req.path === '/auth/logout') {
    return next();
  }
  if (!isAuthenticated(req)) {
    return res.status(401).json({ error: 'Authentication required.', code: 'CLOUD_AUTH_REQUIRED' });
  }
  return next();
}

module.exports = {
  isPasswordRequired,
  verifyPassword,
  isAuthenticated,
  setAuthCookie,
  clearAuthCookie,
  requireCloudAuth,
};
