// sessions.js — per-browser session store (in-memory, multi-user safe).
//
// Each browser gets an opaque random `sid` cookie. The VRChat cookies/user live HERE,
// server-side — never sent to the browser and never written to disk. Sessions are
// evicted after a period of inactivity.
import { randomBytes } from 'node:crypto';
import * as authStore from './authStore.js';

const SESSIONS = new Map();
const TTL_MS = 24 * 60 * 60 * 1000;

// Desktop "remember me": if a saved auth token exists, attach it to the first session.
let restoredJar = authStore.load();

function create() {
  const id = randomBytes(32).toString('hex');
  const session = {
    id,
    mode: 'guest',    // 'guest' | 'vrchat'
    jar: {},          // VRChat cookies (auth / twoFactorAuth)
    user: null,       // VRChat user object
    twoFaMethods: [], // pending 2FA methods during login
    favorites: null,  // cached world favorite entries
    groups: null,     // cached world favorite groups
    avatarFavorites: null, // cached avatar favorite entries
    avatarGroups: null,    // cached avatar favorite groups
    lastSeen: Date.now(),
  };
  if (restoredJar) {
    session.jar = restoredJar;
    session.mode = 'vrchat';
    restoredJar = null;
  }
  SESSIONS.set(id, session);
  return session;
}

export function resolve(sid) {
  const existing = sid && SESSIONS.get(sid);
  if (existing) {
    existing.lastSeen = Date.now();
    return { session: existing, created: false };
  }
  return { session: create(), created: true };
}

export function destroy(sid) {
  if (sid) SESSIONS.delete(sid);
}

export function count() {
  return SESSIONS.size;
}

// Evict idle sessions periodically so memory doesn't grow unbounded.
const timer = setInterval(() => {
  const now = Date.now();
  for (const [id, s] of SESSIONS) {
    if (now - s.lastSeen > TTL_MS) SESSIONS.delete(id);
  }
}, 60 * 60 * 1000);
if (timer.unref) timer.unref();
