// Zero-dependency HTTP server (node:http). Multi-user: each browser gets an opaque
// `sid` cookie mapping to an isolated server-side session.
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as vrchatStore from './vrchatStore.js';
import * as vrc from './vrchat.js';
import * as sessions from './sessions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = process.env.PORT || 3000;
const SECURE_COOKIES = process.env.SECURE_COOKIES === '1'; // enable behind HTTPS

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) reject(Object.assign(new Error('Body too large'), { status: 413 }));
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); }
      catch { reject(Object.assign(new Error('Invalid JSON body'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const data = await fs.readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}

const badReq = (msg) => Object.assign(new Error(msg), { status: 400 });

async function handleApi(req, res, pathname, session) {
  const { method } = req;

  // ---- VRChat auth / session ----
  if (method === 'POST' && pathname === '/api/auth/login') {
    const { username, password } = await readBody(req);
    if (!username || !password) throw badReq('Username and password are required');
    const result = await vrc.login(session, username, password);
    if (result.requiresTwoFactor) return sendJson(res, 200, { status: '2fa', methods: result.methods });
    session.mode = 'vrchat';
    return sendJson(res, 200, { status: 'ok', user: result.user });
  }
  if (method === 'POST' && pathname === '/api/auth/verify') {
    const { method: twoFaMethod, code } = await readBody(req);
    if (!code) throw badReq('A verification code is required');
    const result = await vrc.verifyTwoFactor(session, twoFaMethod || session.twoFaMethods[0], code);
    session.mode = 'vrchat';
    return sendJson(res, 200, { status: 'ok', user: result.user });
  }
  if (method === 'POST' && pathname === '/api/auth/logout') {
    await vrc.logout(session);
    session.mode = 'guest';
    return sendJson(res, 200, { status: 'ok' });
  }
  if (method === 'GET' && pathname === '/api/session') {
    const info = vrc.sessionInfo(session);
    return sendJson(res, 200, {
      mode: session.mode,
      user: session.mode === 'vrchat' ? info.user : null,
      capabilities: session.mode === 'vrchat'
        ? { createFolder: false, deleteFolder: false, renameFolder: true }
        : { createFolder: false, deleteFolder: false, renameFolder: false },
    });
  }

  // ---- Data (requires a live VRChat session) ----
  if (method === 'POST' && pathname === '/api/refresh') {
    if (session.mode === 'vrchat') vrchatStore.refresh(session);
    return sendJson(res, 200, { status: 'ok' });
  }
  if (method === 'GET' && pathname === '/api/state') {
    if (session.mode !== 'vrchat') {
      return sendJson(res, 200, {
        folders: [], worlds: [],
        meta: { mode: 'guest', user: null, capabilities: { createFolder: false, deleteFolder: false, renameFolder: false } },
      });
    }
    return sendJson(res, 200, await vrchatStore.getState(session));
  }
  if (method === 'GET' && pathname === '/api/avatars/state') {
    if (session.mode !== 'vrchat') {
      return sendJson(res, 200, {
        folders: [], worlds: [],
        meta: { mode: 'guest', user: null, capabilities: { createFolder: false, deleteFolder: false, renameFolder: false } },
      });
    }
    return sendJson(res, 200, await vrchatStore.getAvatarState(session));
  }
  if (method === 'GET' && pathname === '/api/friends/state') {
    if (session.mode !== 'vrchat') {
      return sendJson(res, 200, {
        folders: [], worlds: [],
        meta: { mode: 'guest', user: null, capabilities: { createFolder: false, deleteFolder: false, renameFolder: false } },
      });
    }
    return sendJson(res, 200, await vrchatStore.getFriendsState(session));
  }

  if (session.mode !== 'vrchat') throw Object.assign(new Error('Log in to VRChat first'), { status: 401 });

  let m;
  if ((m = pathname.match(/^\/api\/folders\/([^/]+)$/)) && method === 'PATCH') {
    return sendJson(res, 200, await vrchatStore.updateFolder(session, decodeURIComponent(m[1]), await readBody(req)));
  }
  if ((m = pathname.match(/^\/api\/worlds\/([^/]+)$/)) && method === 'PATCH') {
    return sendJson(res, 200, await vrchatStore.updateWorld(session, decodeURIComponent(m[1]), await readBody(req)));
  }
  if ((m = pathname.match(/^\/api\/avatars\/([^/]+)$/)) && method === 'PATCH') {
    return sendJson(res, 200, await vrchatStore.updateAvatar(session, decodeURIComponent(m[1]), await readBody(req)));
  }
  if (method === 'GET' && pathname === '/api/friends/emojis') {
    return sendJson(res, 200, await vrc.getEmojis(session));
  }
  if (method === 'GET' && pathname === '/api/friends/invite-messages') {
    return sendJson(res, 200, await vrc.getInviteMessages(session));
  }
  if (method === 'POST' && pathname === '/api/friends/invite-message') {
    return sendJson(res, 200, await vrc.setCustomRequestMessage(session, (await readBody(req)).message));
  }
  if ((m = pathname.match(/^\/api\/friends\/([^/]+)\/boop$/)) && method === 'POST') {
    return sendJson(res, 200, await vrc.boopUser(session, decodeURIComponent(m[1]), await readBody(req)));
  }
  if ((m = pathname.match(/^\/api\/friends\/([^/]+)\/requestInvite$/)) && method === 'POST') {
    return sendJson(res, 200, await vrc.requestInvite(session, decodeURIComponent(m[1]), await readBody(req)));
  }

  sendJson(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
  const cookies = parseCookies(req);
  const { session, created } = sessions.resolve(cookies.sid);
  if (created) {
    res.setHeader('Set-Cookie', `sid=${session.id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400${SECURE_COOKIES ? '; Secure' : ''}`);
  }
  try {
    if (pathname.startsWith('/api/')) await handleApi(req, res, pathname, session);
    else await serveStatic(res, pathname);
  } catch (err) {
    // If a live session went stale, drop it back to guest so the UI re-prompts login.
    if ((err.status === 401 || err.vrcStatus === 401) && session.mode === 'vrchat' && !pathname.startsWith('/api/auth/')) {
      session.mode = 'guest';
    }
    if (!err.status) console.error(err);
    sendJson(res, err.status || 500, { error: err.message || 'Internal error' });
  }
});

server.listen(PORT, () => {
  console.log(`VRChat World Organizer running at http://localhost:${PORT} (multi-user)`);
});
