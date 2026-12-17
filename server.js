'use strict';

// API-only backend for the separately hosted Render Static Site frontend.
// Configure FRONTEND_ORIGIN with the exact HTTPS Static Site origin in Render.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'content.json');
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER_SERVICE_ID);
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (IS_PRODUCTION ? '' : 'local-development-password');
const SESSION_DURATION = 8 * 60 * 60 * 1000;
const MAX_BODY_SIZE = 1_000_000;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW = 15 * 60 * 1000;
const LOGIN_BLOCK_TIME = 15 * 60 * 1000;

function parseAllowedOrigins(value) {
  return new Set(String(value || '').split(',').map(item => {
    try { return new URL(item.trim()).origin; }
    catch { return ''; }
  }).filter(Boolean));
}

const FRONTEND_ORIGINS = parseAllowedOrigins(process.env.FRONTEND_ORIGIN);
const sessions = new Map();
const loginAttempts = new Map();

if (IS_PRODUCTION && !ADMIN_PASSWORD) {
  throw new Error('Set ADMIN_PASSWORD in the Render environment before deploying.');
}

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify({}, null, 2));

function readContent() {
  try {
    const value = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function writeContent(data) {
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tempFile, DATA_FILE);
}

function securityHeaders() {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'no-store'
  };
  if (IS_PRODUCTION) headers['Strict-Transport-Security'] = 'max-age=31536000';
  return headers;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...securityHeaders(),
    ...headers
  });
  res.end(JSON.stringify(body));
}

function corsHeaders(origin) {
  if (!origin || !FRONTEND_ORIGINS.has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin'
  };
}

function parseCookies(req) {
  const cookies = {};
  for (const item of (req.headers.cookie || '').split(';')) {
    const index = item.indexOf('=');
    if (index < 0) continue;
    const key = item.slice(0, index).trim();
    try { cookies[key] = decodeURIComponent(item.slice(index + 1).trim()); }
    catch { /* Ignore malformed cookie values. */ }
  }
  return cookies;
}

function isAdmin(req) {
  const token = parseCookies(req).sid;
  const record = token && sessions.get(token);
  if (!record) return false;
  if (record.expires <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let tooLarge = false;
    req.on('data', chunk => {
      if (tooLarge) return;
      data += chunk.toString('utf8');
      if (Buffer.byteLength(data, 'utf8') > MAX_BODY_SIZE) {
        tooLarge = true;
        reject(new Error('Request too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooLarge) return;
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a ?? ''));
  const bb = Buffer.from(String(b ?? ''));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

function loginBlocked(ip) {
  const record = loginAttempts.get(ip);
  if (!record) return false;
  const now = Date.now();
  if (record.blockedUntil && record.blockedUntil > now) return true;
  if (now - record.firstAttempt > LOGIN_WINDOW) {
    loginAttempts.delete(ip);
    return false;
  }
  return false;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  let record = loginAttempts.get(ip);
  if (!record || now - record.firstAttempt > LOGIN_WINDOW) {
    record = { count: 0, firstAttempt: now };
  }
  record.count += 1;
  if (record.count >= MAX_LOGIN_ATTEMPTS) record.blockedUntil = now + LOGIN_BLOCK_TIME;
  loginAttempts.set(ip, record);
}

function cleanContent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid content format');
  }
  const str = (value, max = 2000) => String(value ?? '').trim().slice(0, max);
  const arr = (value, mapper) => Array.isArray(value) ? value.slice(0, 40).map(mapper) : [];
  const profile = input.profile && typeof input.profile === 'object' && !Array.isArray(input.profile)
    ? input.profile : {};
  const socials = input.socials && typeof input.socials === 'object' && !Array.isArray(input.socials)
    ? input.socials : {};

  return {
    profile: {
      name: str(profile.name, 80),
      role: str(profile.role, 100),
      headline: str(profile.headline, 180),
      bio: str(profile.bio, 1200),
      location: str(profile.location, 100),
      email: str(profile.email, 160),
      availability: str(profile.availability, 100)
    },
    skills: arr(input.skills, value => str(value, 60)).filter(Boolean),
    services: arr(input.services, value => ({
      title: str(value?.title, 100),
      description: str(value?.description, 300)
    })).filter(value => value.title),
    projects: arr(input.projects, value => ({
      title: str(value?.title, 100),
      category: str(value?.category, 80),
      description: str(value?.description, 500),
      url: str(value?.url, 300),
      featured: Boolean(value?.featured)
    })).filter(value => value.title),
    socials: {
      github: str(socials.github, 300),
      linkedin: str(socials.linkedin, 300),
      instagram: str(socials.instagram, 300)
    }
  };
}

function validExternalUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function sessionCookie(token, clear = false) {
  const sameSite = IS_PRODUCTION ? 'None' : 'Lax';
  const secure = IS_PRODUCTION ? '; Secure' : '';
  return `sid=${clear ? '' : token}; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=${clear ? 0 : 28800}${secure}`;
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); }
  catch { return send(res, 400, { error: 'Invalid request URL.' }); }

  const route = url.pathname;
  const origin = req.headers.origin || '';
  const isApiRoute = route.startsWith('/api/');
  const originAllowed = Boolean(origin) && FRONTEND_ORIGINS.has(origin);
  const apiSend = (status, body, headers = {}) => send(res, status, body, {
    ...(originAllowed ? corsHeaders(origin) : {}),
    ...headers
  });

  if (req.method === 'GET' && route === '/health') {
    return send(res, 200, { ok: true, service: 'portfolio-api' });
  }

  if (!isApiRoute) return send(res, 404, { error: 'Not found. This service only provides the portfolio API.' });

  if (origin && !originAllowed) {
    return send(res, 403, { error: 'Origin not allowed.' });
  }

  if (req.method === 'OPTIONS') {
    if (!originAllowed) return send(res, 403, { error: 'Origin not allowed.' });
    res.writeHead(204, { ...securityHeaders(), ...corsHeaders(origin) });
    return res.end();
  }

  // Every browser write request must come from the configured Static Site origin.
  if (['POST', 'PUT'].includes(req.method) && !originAllowed) {
    return apiSend(403, { error: 'A valid frontend origin is required.' });
  }

  if (req.method === 'GET' && route === '/api/content') {
    return apiSend(200, readContent());
  }

  if (req.method === 'GET' && route === '/api/session') {
    return apiSend(200, { authenticated: isAdmin(req) });
  }

  if (req.method === 'POST' && route === '/api/login') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (loginBlocked(ip)) {
      return apiSend(429, { error: 'Too many login attempts. Try again later.' });
    }
    try {
      const body = await readBody(req);
      if (!safeEqual(body.username, ADMIN_USERNAME) || !safeEqual(body.password, ADMIN_PASSWORD)) {
        recordFailedLogin(ip);
        return apiSend(401, { error: 'Invalid username or password.' });
      }
      loginAttempts.delete(ip);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { expires: Date.now() + SESSION_DURATION });
      return apiSend(200, { ok: true }, { 'Set-Cookie': sessionCookie(token) });
    } catch (error) {
      return apiSend(400, { error: error.message });
    }
  }

  if (req.method === 'POST' && route === '/api/logout') {
    const token = parseCookies(req).sid;
    if (token) sessions.delete(token);
    return apiSend(200, { ok: true }, { 'Set-Cookie': sessionCookie('', true) });
  }

  if (req.method === 'PUT' && route === '/api/content') {
    if (!isAdmin(req)) return apiSend(401, { error: 'Authentication required.' });
    try {
      const body = await readBody(req);
      const content = cleanContent(body);
      for (const project of content.projects) {
        if (!validExternalUrl(project.url)) {
          return apiSend(400, { error: 'Project links must use http or https.' });
        }
      }
      for (const value of Object.values(content.socials)) {
        if (!validExternalUrl(value)) {
          return apiSend(400, { error: 'Social links must use http or https.' });
        }
      }
      writeContent(content);
      return apiSend(200, { ok: true, content });
    } catch (error) {
      return apiSend(400, { error: error.message });
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return apiSend(405, { error: 'Method not allowed.' }, { 'Allow': 'GET, POST, PUT, OPTIONS' });
  }
  return apiSend(404, { error: 'API route not found.' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Portfolio API listening on port ${PORT}`);
});
