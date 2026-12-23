const crypto = require('crypto');

const sessionToken = crypto.randomBytes(32).toString('hex');
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function getSessionToken() {
  return sessionToken;
}

function verifyLocalAuthToken(candidate) {
  if (typeof candidate !== 'string' || !candidate) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(sessionToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function requireLocalAuth(req, res, next) {
  if (!MUTATING_METHODS.has(req.method)) return next();
  const headerToken = req.headers['x-local-auth'];
  if (!verifyLocalAuthToken(headerToken)) {
    return res.status(401).json({
      error: 'Unauthorized: missing or invalid X-Local-Auth session token.',
    });
  }
  return next();
}

module.exports = {
  getSessionToken,
  verifyLocalAuthToken,
  requireLocalAuth,
};
