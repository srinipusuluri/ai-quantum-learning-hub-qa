'use strict';
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

// Set JWT_SECRET in the environment for production. Fallback is per-install random.
function secret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  // serverless instances do not share memory, so a random fallback would log users out at random
  if (process.env.VERCEL) throw new Error('JWT_SECRET must be set on Vercel');
  if (!global.__fallbackSecret) global.__fallbackSecret = crypto.randomBytes(32).toString('hex');
  return global.__fallbackSecret;
}

function sign(user) {
  // only the admin sign-in/setup routes pass admin:true; the claim is what requireAdmin checks
  const claims = { id: user.id, email: user.email };
  if (user.admin === true) claims.admin = true;
  return jwt.sign(claims, secret(), { expiresIn: user.admin === true ? '12h' : '30d' });
}

function readToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return null;
}

function currentUser(req) {
  const t = readToken(req);
  if (!t) return null;
  try {
    return jwt.verify(t, secret());
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Please sign in' });
  req.user = u;
  next();
}

function requireAdmin(req, res, next) {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Please sign in' });
  const admins = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (u.admin !== true || !admins.includes((u.email || '').toLowerCase())) return res.status(403).json({ error: 'Admin only' });
  req.user = u;
  next();
}

module.exports = { sign, currentUser, requireAuth, requireAdmin };
