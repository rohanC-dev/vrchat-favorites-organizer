// authStore.js — "remember me" for the desktop app.
// Persists the VRChat auth cookies (NOT your password) to a local file so the app
// stays logged in between launches. Enabled only when VRC_STORE_FILE is set — the
// Electron wrapper points it at <userData>/auth.json. Running the plain `node server.js`
// web server leaves it unset, so nothing is written to disk (original behaviour).
import fss from 'node:fs';

const FILE = process.env.VRC_STORE_FILE || '';

export function save(jar) {
  if (!FILE || !jar || !jar.auth) return;
  try { fss.writeFileSync(FILE, JSON.stringify({ v: 1, jar }), { mode: 0o600 }); } catch { /* ignore */ }
}

export function clear() {
  if (!FILE) return;
  try { if (fss.existsSync(FILE)) fss.unlinkSync(FILE); } catch { /* ignore */ }
}

export function load() {
  if (!FILE) return null;
  try {
    const d = JSON.parse(fss.readFileSync(FILE, 'utf8'));
    if (d && d.jar && d.jar.auth) return d.jar;
  } catch { /* ignore */ }
  return null;
}
