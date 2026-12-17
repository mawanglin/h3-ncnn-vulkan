import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const SESSION_COOKIE = 'h3studio_sid';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function createAuthManager(authFile) {
  const secret = randomBytes(32);
  let cachedMtime = 0;
  let cachedRecord = null;

  function loadRecord() {
    if (!authFile || !existsSync(authFile)) return null;
    try {
      const raw = readFileSync(authFile, 'utf8');
      const data = JSON.parse(raw);
      if (data?.user && data?.salt && data?.hash) {
        cachedRecord = data;
        cachedMtime = Date.now();
        return data;
      }
    } catch {
      return cachedRecord;
    }
    return null;
  }

  function isEnabled() {
    return Boolean(loadRecord());
  }

  function verifyCredentials(user, password) {
    const rec = loadRecord();
    if (!rec) return true;
    if (typeof user !== 'string' || typeof password !== 'string') return false;
    const expectedUser = Buffer.from(rec.user, 'utf8');
    const gotUser = Buffer.from(user, 'utf8');
    if (expectedUser.length !== gotUser.length || !timingSafeEqual(expectedUser, gotUser)) {
      return false;
    }
    const salt = Buffer.from(rec.salt, 'hex');
    const expectedHash = Buffer.from(rec.hash, 'hex');
    const params = rec.params || { N: 16384, r: 8, p: 1, keylen: 64 };
    const gotHash = scryptSync(password, salt, params.keylen || 64, {
      N: params.N || 16384,
      r: params.r || 8,
      p: params.p || 1,
    });
    return gotHash.length === expectedHash.length && timingSafeEqual(gotHash, expectedHash);
  }

  function signSession(user) {
    const exp = Date.now() + SESSION_TTL_MS;
    const payload = Buffer.from(JSON.stringify({ u: user, e: exp })).toString('base64url');
    const sig = createHmac('sha256', secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  function verifySession(token) {
    if (!token || !token.includes('.')) return null;
    const [payload, sig] = token.split('.', 2);
    const expected = createHmac('sha256', secret).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (!data?.u || typeof data.e !== 'number' || data.e < Date.now()) return null;
      const rec = loadRecord();
      if (rec && data.u !== rec.user) return null;
      return data.u;
    } catch {
      return null;
    }
  }

  function parseCookies(req) {
    const header = req.headers.cookie || '';
    const map = {};
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      map[k] = decodeURIComponent(v);
    }
    return map;
  }

  function authenticateRequest(req) {
    if (!isEnabled()) return { ok: true, user: 'local', authEnabled: false };

    // 1. Cookie session
    const cookies = parseCookies(req);
    const cookieUser = verifySession(cookies[SESSION_COOKIE]);
    if (cookieUser) return { ok: true, user: cookieUser, authEnabled: true };

    // 2. HTTP Basic Auth fallback (convenient for curl / automation)
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Basic ')) {
      const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx >= 0) {
        const u = decoded.slice(0, idx);
        const p = decoded.slice(idx + 1);
        if (verifyCredentials(u, p)) {
          return { ok: true, user: u, authEnabled: true };
        }
      }
    }
    return { ok: false, user: null, authEnabled: true };
  }

  function makeSetCookieHeader(user, isSecure) {
    const token = signSession(user);
    const maxAge = Math.floor(SESSION_TTL_MS / 1000);
    return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecure ? '; Secure' : ''}`;
  }

  function makeClearCookieHeader() {
    return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  }

  return {
    isEnabled,
    verifyCredentials,
    authenticateRequest,
    makeSetCookieHeader,
    makeClearCookieHeader,
    getUsername: () => loadRecord()?.user || 'admin',
  };
}
