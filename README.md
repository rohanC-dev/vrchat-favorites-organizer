# VRChat Favorites Organizer

<p align="center">
  <img src="docs/screenshot-main.png" alt="VRChat Favorites Organizer — Main View" width="720" />
</p>

A sleek desktop app for organizing your favorited **VRChat worlds** into folders with a premium dark-pink UI, animated drag-and-drop, and multi-select. Connect your VRChat account and start managing your real favorites.

---

## ✨ Features

| Feature | Description |
|---------|-------------|
| 🔐 **VRChat Login** | Connect with username/password + 2FA (email, authenticator, or recovery code) |
| 📂 **Drag & Drop Folders** | Drag world cards onto sidebar folders to organize your favorite groups |
| 🎨 **Rename & Recolor** | Customize folder names and colors |
| 🔍 **Search & Sort** | Filter by name, author, or tags — sort by name, author, popularity, or recency |
| 👥 **Friends Tab** | View your VRChat friends list with online status and location |
| 🖱️ **Multi-Select** | Shift/Ctrl-click to select multiple worlds, then drag them all at once |
| 🎬 **Smooth Animations** | View Transitions, card hover effects, and fluid drag interactions |
| 💾 **Persistent Auth** | Credentials are sent straight to VRChat — auth tokens are stored locally so you stay logged in |
| 🖥️ **Desktop App** | Runs as a native Windows desktop application (Electron) |

---

## 🎥 Demo

### Login Flow

<p align="center">
  <img src="docs/demo-login-flow.webp" alt="Login flow demo" width="720" />
</p>

### Login Modal

<p align="center">
  <img src="docs/screenshot-login.png" alt="Login modal" width="720" />
</p>

---

## 🚀 Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) v18+

### Run in Development Mode

```bash
npm start
```

Then open http://localhost:3000 and click **Connect VRChat account**.

### Build Desktop App (Windows)

```bash
npm install
npm run dist
```

The portable executable will be at `dist/VRChat Favorites Organizer 1.0.0.exe`.

---

## 🔒 Security & Privacy

- **Your password is never stored.** Credentials are sent directly to VRChat's API through the local server.
- **Auth tokens are stored locally** in `%APPDATA%/vrchat-world-organizer/auth.json` so you don't have to log in every time.
- **Sessions are server-side only** — cookies are HttpOnly and never exposed to client JavaScript.
- Requests use a descriptive `User-Agent` and are gently rate-limited.

---

## 🗂️ How It Works

| Component | File | Role |
|-----------|------|------|
| HTTP Server + REST API | `server.js` | Zero-dependency `node:http` server |
| Sessions | `sessions.js` | Per-browser isolated sessions (in-memory) |
| Auth Persistence | `authStore.js` | Stores VRChat auth tokens to disk |
| VRChat Client | `vrchat.js` | `node:https` API client (auth, favorites, worlds) |
| VRChat Data | `vrchatStore.js` | Maps favorites/groups to the UI |
| Desktop Wrapper | `electron-main.cjs` | Electron shell for native window |
| UI | `public/` | Plain HTML, CSS, and JS (no build step) |

---

## 🌐 Self-Hosting (Optional)

The app is also a normal Node web server, so it runs on any always-on host. See below for cloud deployment.

<details>
<summary><strong>Oracle Cloud Always Free (or any VPS)</strong></summary>

> **Always serve over HTTPS.** Visitors type their VRChat password, so never expose plain HTTP publicly.

1. **Create a VM** — Ubuntu 22.04, with your SSH key
2. **Open ports** 80 and 443
3. **Install Node and clone:**
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
   sudo apt-get install -y nodejs git
   git clone <your-repo-url> vrc-organizer && cd vrc-organizer
   ```
4. **Run as a systemd service** — see the full systemd unit in the `scripts/` folder
5. **Add HTTPS with Caddy** for automatic TLS

</details>

<details>
<summary><strong>Docker</strong></summary>

```bash
docker build -t vrc-organizer .
docker run -d --restart unless-stopped -p 3000:3000 \
  -e SECURE_COOKIES=1 \
  -e "VRCHAT_USER_AGENT=VRChatWorldOrganizer/1.0 (you@example.com)" \
  vrc-organizer
```

</details>

### Environment Variables

| Variable | Purpose |
|----------|---------|
| `PORT` | Port to listen on (default `3000`) |
| `SECURE_COOKIES` | Set `1` when served over HTTPS |
| `VRCHAT_USER_AGENT` | Your unique User-Agent — include contact info |
| `DATA_DIR` | Where the shared world cache is written (default `./data`) |

---

## 📡 API

| Method | Endpoint | Purpose |
|--------|----------|---------|
| `GET` | `/api/session` | Current mode + user + capabilities |
| `POST` | `/api/auth/login` | Log in (`{ username, password }`) |
| `POST` | `/api/auth/verify` | Submit 2FA code (`{ method, code }`) |
| `POST` | `/api/auth/logout` | Log out of VRChat |
| `POST` | `/api/refresh` | Re-pull favorites from VRChat |
| `GET` | `/api/state` | Get your folders and worlds |
| `PATCH` | `/api/folders/:id` | Rename a favorite group |
| `PATCH` | `/api/worlds/:id` | Move a world (`{ "folderId": "..." }`) |

> VRChat's API is unofficial. Use your own account and keep a respectful request rate.

---

## 📝 License

MIT
