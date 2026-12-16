
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const ROOT = __dirname;
const PUBLIC = path.resolve(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'content.json');

const PORT = Number(process.env.PORT || 3000);
const USER = process.env.ADMIN_USERNAME || 'admin';
const PASS = process.env.ADMIN_PASSWORD || 'R8mK3vQ9xL6pT2zN5wB7';

const sessions = new Map();
const loginAttempts = new Map();

const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW = 15 * 60 * 1000;
const LOGIN_BLOCK_TIME = 15 * 60 * 1000;
const SESSION_DURATION = 8 * 60 * 60 * 1000;
const MAX_BODY_SIZE = 1_000_000;

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, JSON.stringify({}, null, 2));
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function readContent() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeContent(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function send(
  res,
  status,
  body,
  type = 'application/json; charset=utf-8',
  headers = {}
) {
  res.writeHead(status, {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'no-store',
    ...headers
  });

  res.end(
    type.startsWith('application/json')
      ? JSON.stringify(body)
      : body
  );
}

function parseCookies(req) {
  const cookies = {};

  for (const item of (req.headers.cookie || '').split(';')) {
    const index = item.indexOf('=');

    if (index === -1) continue;

    const key = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();

    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      continue;
    }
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

      data += chunk.toString();

      if (Buffer.byteLength(data) > MAX_BODY_SIZE) {
        tooLarge = true;
        reject(new Error('Request too large'));
        req.destroy();
      }
    });

    req.on('end', () => {
      if (tooLarge) return;

      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });

    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a ?? ''));
  const bb = Buffer.from(String(b ?? ''));

  return aa.length === bb.length &&
    crypto.timingSafeEqual(aa, bb);
}

function isLoginBlocked(ip) {
  const record = loginAttempts.get(ip);

  if (!record) return false;

  const now = Date.now();

  if (record.blockedUntil && record.blockedUntil > now) {
    return true;
  }

  if (now - record.firstAttempt > LOGIN_WINDOW) {
    loginAttempts.delete(ip);
  }

  return false;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  let record = loginAttempts.get(ip);

  if (!record || now - record.firstAttempt > LOGIN_WINDOW) {
    record = {
      count: 0,
      firstAttempt: now
    };
  }

  record.count++;

  if (record.count >= MAX_LOGIN_ATTEMPTS) {
    record.blockedUntil = now + LOGIN_BLOCK_TIME;
  }

  loginAttempts.set(ip, record);
}

function cleanContent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid content format');
  }

  const str = (v, max = 2000) =>
    String(v ?? '').trim().slice(0, max);

  const arr = (v, map) =>
    Array.isArray(v) ? v.slice(0, 40).map(map) : [];

  const profile =
    input.profile && typeof input.profile === 'object'
      ? input.profile
      : {};

  const socials =
    input.socials && typeof input.socials === 'object'
      ? input.socials
      : {};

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

    skills: arr(input.skills, v => str(v, 60)).filter(Boolean),

    services: arr(input.services, v => ({
      title: str(v?.title, 100),
      description: str(v?.description, 300)
    })).filter(v => v.title),

    projects: arr(input.projects, v => ({
      title: str(v?.title, 100),
      category: str(v?.category, 80),
      description: str(v?.description, 500),
      url: str(v?.url, 300),
      featured: Boolean(v?.featured)
    })).filter(v => v.title),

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

    return ['http:', 'https:'].includes(url.protocol);
  } catch {
    return false;
  }
}

function isSameOrigin(req) {
  const origin = req.headers.origin;

  if (!origin) return true;

  try {
    const originUrl = new URL(origin);
    const host = req.headers.host;

    return originUrl.host === host;
  } catch {
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  let url;

  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    return send(res, 400, { error: 'Invalid request URL.' });
  }

  const route = url.pathname;

  if (req.method === 'GET' && route === '/api/content') {
    return send(res, 200, readContent());
  }

  if (req.method === 'GET' && route === '/api/session') {
    return send(res, 200, {
      authenticated: isAdmin(req)
    });
  }

  if (req.method === 'POST' && route === '/api/login') {
    const ip = req.socket.remoteAddress || 'unknown';

    if (isLoginBlocked(ip)) {
      return send(res, 429, {
        error: 'Too many login attempts. Try again later.'
      });
    }

    try {
      const body = await readBody(req);

      if (
        !safeEqual(body.username, USER) ||
        !safeEqual(body.password, PASS)
      ) {
        recordFailedLogin(ip);

        return send(res, 401, {
          error: 'Invalid username or password.'
        });
      }

      loginAttempts.delete(ip);

      const token = crypto.randomBytes(32).toString('hex');

      sessions.set(token, {
        expires: Date.now() + SESSION_DURATION
      });

      return send(res, 200, { ok: true }, undefined, {
        'Set-Cookie':
          `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
      });

    } catch (error) {
      return send(res, 400, {
        error: error.message
      });
    }
  }

  if (req.method === 'POST' && route === '/api/logout') {
    const token = parseCookies(req).sid;

    if (token) {
      sessions.delete(token);
    }

    return send(res, 200, { ok: true }, undefined, {
      'Set-Cookie':
        'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'
    });
  }

  if (req.method === 'PUT' && route === '/api/content') {
    if (!isSameOrigin(req)) {
      return send(res, 403, {
        error: 'Invalid request origin.'
      });
    }

    if (!isAdmin(req)) {
      return send(res, 401, {
        error: 'Authentication required.'
      });
    }

    try {
      const body = await readBody(req);
      const clean = cleanContent(body);

      for (const project of clean.projects) {
        if (!validExternalUrl(project.url)) {
          return send(res, 400, {
            error: 'Project links must use http or https.'
          });
        }
      }

      for (const value of Object.values(clean.socials)) {
        if (!validExternalUrl(value)) {
          return send(res, 400, {
            error: 'Social links must use http or https.'
          });
        }
      }

      writeContent(clean);

      return send(res, 200, {
        ok: true,
        content: clean
      });

    } catch (error) {
      return send(res, 400, {
        error: error.message
      });
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, {
      error: 'Method not allowed.'
    });
  }

  let filePath;

  try {
    const decodedPath = decodeURIComponent(route);

    filePath = decodedPath === '/'
      ? path.join(PUBLIC, 'index.html')
      : path.resolve(PUBLIC, `.${decodedPath}`);

  } catch {
    return send(res, 400, {
      error: 'Invalid file path.'
    });
  }

  if (
    filePath !== PUBLIC &&
    !filePath.startsWith(PUBLIC + path.sep)
  ) {
    return send(res, 403, {
      error: 'Forbidden'
    });
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    }

    const type =
      mime[path.extname(filePath).toLowerCase()] ||
      'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    });

    if (req.method === 'HEAD') {
      return res.end();
    }

    res.end(data);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Portfolio running at http://localhost:${PORT}`);
});
