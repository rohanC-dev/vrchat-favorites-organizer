// Electron desktop wrapper: starts the built-in web server and shows it in a native
// window. The app itself is unchanged — this just hosts it and points it at writable,
// per-user paths (so caches and the saved auth token persist across launches).
const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const http = require('http');
const { pathToFileURL } = require('url');

const PORT = 34115; // uncommon localhost port to avoid clashing with other dev servers

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  app.whenReady().then(async () => {
    process.env.PORT = String(PORT);
    process.env.DATA_DIR = path.join(app.getPath('userData'), 'data');
    process.env.VRC_STORE_FILE = path.join(app.getPath('userData'), 'auth.json');
    process.env.SECURE_COOKIES = '0';
    process.env.NODE_ENV = 'production';

    // server.js is an ES module; import it (this starts it listening on PORT).
    await import(pathToFileURL(path.join(__dirname, 'server.js')).href);
    waitForServer(() => createWindow());

    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => app.quit());
}

function waitForServer(cb, tries = 0) {
  http.get({ host: '127.0.0.1', port: PORT, path: '/api/session' }, () => cb())
    .on('error', () => {
      if (tries > 150) return cb();
      setTimeout(() => waitForServer(cb, tries + 1), 80);
    });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0c0910',
    autoHideMenuBar: true,
    title: 'VRChat Favorites Organizer',
    webPreferences: { contextIsolation: true },
  });
  win.loadURL(`http://127.0.0.1:${PORT}/`);
  // Open any external links in the system browser, not inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}
