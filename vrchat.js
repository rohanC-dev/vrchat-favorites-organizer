// vrchat.js — per-session VRChat API client (node:https; multi-user safe).
//
// Security:
//  - Credentials are sent ONLY to VRChat, never stored.
//  - Each browser session keeps its own cookie jar in server memory (see sessions.js);
//    nothing sensitive is written to disk or sent to the browser.
//  - TLS verification stays ON. Behind a corporate TLS proxy, drop its root CA at
//    data/corp-ca.pem (or set VRCHAT_CA_FILE) to trust it alongside Node's roots.

import https from 'node:https';
import tls from 'node:tls';
import fss from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as authStore from './authStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

const HOST = 'api.vrchat.cloud';
const BASE = '/api/1';
const USER_AGENT = process.env.VRCHAT_USER_AGENT || 'VRChatWorldOrganizer/1.0 (personal tool)';
const WORLD_TTL = 7 * 24 * 3600 * 1000;
const MIN_GAP = 130; // ms between request starts (shared, gentle rate limiting)

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const httpError = (code, msg) => Object.assign(new Error(msg), { status: code });

/* ---------------- TLS agent (shared) ---------------- */
function buildAgent() {
  const opts = { keepAlive: true };
  if (process.env.VRCHAT_INSECURE_TLS === '1') {
    opts.rejectUnauthorized = false;
    console.warn('[vrchat] WARNING: TLS verification is DISABLED (VRCHAT_INSECURE_TLS=1).');
    return new https.Agent(opts);
  }
  const caFile = process.env.VRCHAT_CA_FILE || path.join(DATA_DIR, 'corp-ca.pem');
  try {
    if (fss.existsSync(caFile)) {
      const extra = fss.readFileSync(caFile, 'utf8');
      opts.ca = tls.rootCertificates ? [...tls.rootCertificates, extra] : [extra];
    }
  } catch { /* fall back to default roots */ }
  return new https.Agent(opts);
}
const agent = buildAgent();

/* ---------------- Cookie jar (per session) ---------------- */
const cookieHeader = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
function storeSetCookies(jar, setCookie) {
  if (!setCookie) return;
  const arr = Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const line of arr) {
    const first = line.split(';')[0];
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (['auth', 'twoFactorAuth', 'apiKey'].includes(name)) jar[name] = value;
  }
}

/* ---------------- Shared rate-limited pipeline ---------------- */
let queue = Promise.resolve();
let lastStart = 0;
function schedule(fn) {
  const run = queue.then(async () => {
    const wait = Math.max(0, MIN_GAP - (Date.now() - lastStart));
    if (wait) await delay(wait);
    lastStart = Date.now();
    return fn();
  });
  queue = run.then(() => {}, () => {});
  return run;
}

function raw(jar, method, fullPath, { body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request(
      {
        host: HOST, path: BASE + fullPath, method, agent,
        headers: {
          'User-Agent': USER_AGENT, Accept: 'application/json',
          ...(cookieHeader(jar) ? { Cookie: cookieHeader(jar) } : {}),
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          storeSetCookies(jar, res.headers['set-cookie']);
          let parsed = null;
          try { parsed = data ? JSON.parse(data) : null; } catch { parsed = data; }
          resolve({ status: res.statusCode, data: parsed });
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('VRChat request timed out')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function apiCall(jar, method, fullPath, opts = {}) {
  const res = await schedule(() => raw(jar, method, fullPath, opts));
  if (res.status < 200 || res.status >= 300) {
    let msg = res.data && res.data.error && res.data.error.message
      ? res.data.error.message
      : (typeof res.data === 'string' && res.data ? res.data : `VRChat API error ${res.status}`);
    if (typeof msg === 'string') msg = msg.replace(/^"+|"+$/g, '').trim() || `VRChat API error ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status || 500, vrcStatus: res.status });
  }
  return res.data;
}

/* ---------------- Helpers ---------------- */
const basicAuth = (u, p) => 'Basic ' + Buffer.from(`${encodeURIComponent(u)}:${encodeURIComponent(p)}`).toString('base64');
function publicUser(u) {
  if (!u) return null;
  return { id: u.id, displayName: u.displayName, avatar: u.profilePicOverrideThumbnail || u.userIcon || u.currentAvatarThumbnailImageUrl || '' };
}
function slimWorld(w) {
  return {
    id: w.id, name: w.name, authorName: w.authorName,
    imageUrl: w.thumbnailImageUrl || w.imageUrl || '', capacity: w.capacity || 0,
    favorites: w.favorites || 0, visits: w.visits || 0, description: w.description || '',
    tags: Array.isArray(w.tags) ? w.tags : [],
  };
}
function slimAvatar(a) {
  return {
    id: a.id, name: a.name, authorName: a.authorName,
    imageUrl: a.thumbnailImageUrl || a.imageUrl || '', capacity: 0,
    favorites: a.favorites || 0, visits: 0, description: a.description || '',
    releaseStatus: a.releaseStatus || '',
    tags: Array.isArray(a.tags) ? a.tags : [],
  };
}

/* ---------------- Auth (per session) ---------------- */
export async function login(session, username, password) {
  session.jar = {};
  session.user = null;
  const data = await apiCall(session.jar, 'GET', '/auth/user', { headers: { Authorization: basicAuth(username, password) } });
  if (data && Array.isArray(data.requiresTwoFactorAuth) && data.requiresTwoFactorAuth.length) {
    session.twoFaMethods = data.requiresTwoFactorAuth;
    return { requiresTwoFactor: true, methods: data.requiresTwoFactorAuth };
  }
  session.user = data;
  authStore.save(session.jar);
  return { user: publicUser(data) };
}

export async function verifyTwoFactor(session, method, code) {
  const endpoint = method === 'totp' ? '/auth/twofactorauth/totp/verify'
    : method === 'otp' ? '/auth/twofactorauth/otp/verify'
      : '/auth/twofactorauth/emailotp/verify';
  const res = await apiCall(session.jar, 'POST', endpoint, { body: { code: String(code).trim() } });
  if (!res || res.verified !== true) throw httpError(401, 'Invalid or expired 2FA code');
  session.user = await apiCall(session.jar, 'GET', '/auth/user');
  authStore.save(session.jar);
  return { user: publicUser(session.user) };
}

export async function logout(session) {
  try { await apiCall(session.jar, 'PUT', '/logout'); } catch { /* ignore */ }
  authStore.clear();
  session.jar = {};
  session.user = null;
  session.favorites = null;
  session.groups = null;
}

export async function getCurrentUser(session) {
  if (session.user && session.user.id) return session.user;
  session.user = await apiCall(session.jar, 'GET', '/auth/user');
  return session.user;
}

export function sessionInfo(session) {
  return { loggedIn: !!(session.jar && session.jar.auth), user: publicUser(session.user) };
}

/* ---------------- Favorites / groups / worlds ---------------- */
// A favorite/group's type is inferred from the group name: worlds1..4 -> "world",
// vrcPlusWorlds* -> "vrcPlusWorld", avatars1..4 -> "avatar", vrcPlusAvatars* -> "vrcPlusAvatar".
function favTypeForGroup(group) {
  const g = String(group || '');
  if (g.startsWith('vrcPlusWorlds')) return 'vrcPlusWorld';
  if (g.startsWith('worlds')) return 'world';
  if (g.startsWith('vrcPlusAvatars')) return 'vrcPlusAvatar';
  if (g.startsWith('avatars')) return 'avatar';
  return 'world';
}

async function getFavoriteGroupsByTypes(session, types) {
  const raw = await apiCall(session.jar, 'GET', '/favorite/groups?n=100&offset=0');
  const arr = Array.isArray(raw) ? raw : [];
  const set = new Set(types);
  return arr.filter((g) => set.has(g.type));
}
// Free groups are type "world"/"avatar"; VRC+ groups are "vrcPlusWorld"/"vrcPlusAvatar".
// NOTE: VRChat omits EMPTY favorite groups from the API entirely (both the list and the
// single-group endpoints 404), so a group only appears once it has >=1 favorite.
export const getFavoriteGroups = (session) => getFavoriteGroupsByTypes(session, ['world', 'vrcPlusWorld']);
export const getFavoriteAvatarGroups = (session) => getFavoriteGroupsByTypes(session, ['avatar', 'vrcPlusAvatar']);

async function fetchFavoritesOfType(session, type) {
  const all = [];
  const n = 100;
  let offset = 0;
  for (let i = 0; i < 25; i++) {
    let batch;
    try {
      batch = await apiCall(session.jar, 'GET', `/favorites?type=${type}&n=${n}&offset=${offset}`);
    } catch { break; }
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < n) break;
    offset += n;
  }
  return all;
}

async function getFavoritesByTypes(session, types) {
  const byId = new Map();
  for (const type of types) {
    for (const f of await fetchFavoritesOfType(session, type)) byId.set(f.id, f);
  }
  return [...byId.values()];
}
// Free favorites are type "world"/"avatar"; VRC+ favorites are "vrcPlusWorld"/"vrcPlusAvatar".
export const getFavoriteWorlds = (session) => getFavoritesByTypes(session, ['world', 'vrcPlusWorld']);
export const getFavoriteAvatars = (session) => getFavoritesByTypes(session, ['avatar', 'vrcPlusAvatar']);

// The current user's OWN uploaded avatars (full details available since you own them).
export async function getMyAvatars(session) {
  const all = [];
  const n = 100;
  let offset = 0;
  for (let i = 0; i < 10; i++) {
    let batch;
    try {
      batch = await apiCall(session.jar, 'GET', `/avatars?user=me&releaseStatus=all&n=${n}&offset=${offset}&order=descending&sort=updated`);
    } catch { break; }
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < n) break;
    offset += n;
  }
  return all.map(slimAvatar);
}

export async function addFavorite(session, favoriteId, group) {
  return apiCall(session.jar, 'POST', '/favorites', { body: { type: favTypeForGroup(group), favoriteId, tags: [group] } });
}

export async function removeFavorite(session, favoriteId) {
  return apiCall(session.jar, 'DELETE', `/favorites/${encodeURIComponent(favoriteId)}`);
}

export async function renameGroup(session, group, displayName) {
  const user = await getCurrentUser(session);
  return apiCall(session.jar, 'PUT', `/favorite/group/${favTypeForGroup(group)}/${encodeURIComponent(group)}/${encodeURIComponent(user.id)}`, { body: { displayName } });
}

/* ---------------- Friends / online / social actions ---------------- */
function slimFriend(f) {
  return {
    id: f.id,
    displayName: f.displayName,
    status: f.status || 'active',
    statusDescription: f.statusDescription || '',
    imageUrl: f.profilePicOverride || f.userIcon || f.currentAvatarThumbnailImageUrl || f.currentAvatarImageUrl || '',
    location: f.location || '',
    platform: f.platform || '',
  };
}

export async function getOnlineFriends(session) {
  const all = [];
  const n = 100;
  let offset = 0;
  for (let i = 0; i < 20; i++) {
    const batch = await apiCall(session.jar, 'GET', `/auth/user/friends?offline=false&n=${n}&offset=${offset}`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < n) break;
    offset += n;
  }
  return all.map(slimFriend);
}

export async function boopUser(session, userId, opts = {}) {
  const body = {};
  if (opts.emojiId) body.emojiId = opts.emojiId;
  if (opts.emojiVersion != null) body.emojiVersion = opts.emojiVersion;
  return apiCall(session.jar, 'POST', `/users/${encodeURIComponent(userId)}/boop`, { body });
}

export async function requestInvite(session, userId, opts = {}) {
  const body = {};
  if (opts.requestSlot != null && opts.requestSlot !== '') body.requestSlot = Number(opts.requestSlot);
  return apiCall(session.jar, 'POST', `/requestInvite/${encodeURIComponent(userId)}`, { body });
}

// The current user's saved "request" invite messages (slots 0-11).
export async function getInviteMessages(session) {
  const user = await getCurrentUser(session);
  const list = await apiCall(session.jar, 'GET', `/message/${encodeURIComponent(user.id)}/request`);
  return (Array.isArray(list) ? list : []).map((m) => ({ slot: m.slot, message: m.message || '' }));
}

// Write custom text into a free request-message slot, then return that slot to send with.
// VRChat allows editing each slot only once per hour, so prefer an empty/updatable slot.
export async function setCustomRequestMessage(session, message) {
  const text = String(message || '').trim();
  if (!text) throw httpError(400, 'Message is empty');
  if (text.length > 64) throw httpError(400, 'Message too long (max 64 characters)');
  const user = await getCurrentUser(session);
  const list = await apiCall(session.jar, 'GET', `/message/${encodeURIComponent(user.id)}/request`);
  const msgs = Array.isArray(list) ? list : [];
  const updatable = msgs.filter((m) => (m.remainingCooldownMinutes || 0) === 0 && m.canBeUpdated !== false);
  const pick = updatable.find((m) => !m.message) || updatable[0];
  if (!pick) throw httpError(429, 'All your request-message slots are on cooldown (VRChat allows one edit per slot per hour). Use a saved message instead.');
  await apiCall(session.jar, 'PUT', `/message/${encodeURIComponent(user.id)}/request/${pick.slot}`, { body: { message: text } });
  return { slot: pick.slot };
}

// The current user's emoji files (custom / purchased) for attaching to a boop.
export async function getEmojis(session) {
  let list;
  try { list = await apiCall(session.jar, 'GET', '/files?tag=emoji&n=100&offset=0'); }
  catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.map((f) => {
    const versions = Array.isArray(f.versions) ? f.versions : [];
    let ver = 1;
    for (const v of versions) { if (typeof v.version === 'number' && v.version > ver) ver = v.version; }
    const clean = /^file_/.test(f.name || '') ? '' : (f.name || '');
    return { id: f.id, name: clean || 'Emoji', version: ver, url: `https://${HOST}/api/1/image/${f.id}/${ver}/256` };
  });
}

/* ---------------- Detail cache (shared public data; fetched per session) ---------------- */
// Cache world/avatar detail lookups to disk so reloads are fast and gentle on VRChat.
function makeDetailCache(fileName, endpoint, slim) {
  const file = path.join(DATA_DIR, fileName);
  let cache = null;
  let timer = null;
  async function load() {
    if (cache) return cache;
    try { cache = JSON.parse(await fs.readFile(file, 'utf8')); } catch { cache = {}; }
    return cache;
  }
  function scheduleWrite() {
    if (timer) return;
    timer = setTimeout(async () => {
      timer = null;
      try { await fs.mkdir(DATA_DIR, { recursive: true }); await fs.writeFile(file, JSON.stringify(cache)); } catch { /* ignore */ }
    }, 600);
  }
  return async function get(session, id) {
    const c = await load();
    const hit = c[id];
    if (hit && Date.now() - hit._ts < WORLD_TTL) return hit.data;
    try {
      const data = slim(await apiCall(session.jar, 'GET', `${endpoint}/${encodeURIComponent(id)}`));
      c[id] = { _ts: Date.now(), data };
      scheduleWrite();
      return data;
    } catch (e) {
      if (e.vrcStatus === 404 || e.vrcStatus === 403) {
        const stub = { id, name: '(unavailable)', authorName: '', imageUrl: '', capacity: 0, favorites: 0, visits: 0, description: '', tags: [], unavailable: true };
        c[id] = { _ts: Date.now(), data: stub };
        scheduleWrite();
        return stub;
      }
      throw e;
    }
  };
}

export const getWorld = makeDetailCache('world-cache.json', '/worlds', slimWorld);
export const getAvatar = makeDetailCache('avatar-cache.json', '/avatars', slimAvatar);
