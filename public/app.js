'use strict';

/* ---------------- Environment ---------------- */
const SUPPORTS_VT = typeof document.startViewTransition === 'function';
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------------- Utilities ---------------- */
const $ = (sel) => document.querySelector(sel);

const ICONS = {
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7-4.35-9.5-8.5C1 9 3 5.5 6.5 5.5c2 0 3.2 1 5.5 3 2.3-2 3.5-3 5.5-3C21 5.5 23 9 21.5 12.5 19 16.65 12 21 12 21z"/></svg>',
  grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  people: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-3.6 0-8 1.8-8 4.2V21h16v-2.8c0-2.4-4.4-4.2-8-4.2z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 17.3l-5.4 3.3 1.5-6.1L3.2 10.3l6.3-.5L12 4l2.5 5.8 6.3.5-4.9 4.2 1.5 6.1z"/></svg>',
};

const SWATCH_COLORS = [
  '#6366f1', '#8b5cf6', '#ec4899', '#f43f5e', '#f59e0b', '#10b981',
  '#14b8a6', '#0ea5e9', '#3b82f6', '#f97316', '#84cc16', '#64748b',
];

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function formatNum(n) {
  n = Number(n) || 0;
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
}

const vtName = (id) => 'vt-' + String(id).replace(/[^a-zA-Z0-9_-]/g, '_');

/* ---------------- API ---------------- */
async function readError(res) {
  let message = res.statusText;
  try { const j = await res.json(); message = j.error || message; } catch {}
  const err = new Error(message);
  err.status = res.status;
  return err;
}

const api = {
  async get(url) {
    const res = await fetch(url);
    if (!res.ok) throw await readError(res);
    return res.json();
  },
  async send(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw await readError(res);
    return res.json();
  },
};

/* ---------------- State ---------------- */
const TABS = {
  worlds: { statePath: '/api/state', move: (id) => `/api/worlds/${id}`, noun: 'world', title: 'Worlds', placeholder: 'Search worlds, authors, tags…' },
  avatars: { statePath: '/api/avatars/state', move: (id) => `/api/avatars/${id}`, noun: 'avatar', title: 'Avatars', placeholder: 'Search avatars, authors, tags…' },
  friends: { statePath: '/api/friends/state', noun: 'friend', title: 'Friends', placeholder: 'Search friends…', friends: true },
};
let activeTab = 'worlds';
const tabCfg = () => TABS[activeTab];
let state = { folders: [], worlds: [] };
let activeFolder = 'all';
let searchQuery = '';
let sortBy = 'name';
let editorFolderId = null;
const prevCounts = {};
let meta = { mode: 'guest', user: null, capabilities: { createFolder: false, deleteFolder: false, renameFolder: false } };
const selectedIds = new Set();
let selectAnchorId = null;
let draggingIds = null;
let friendEmojis = null;
let inviteMessages = null;

function folderById(id) { return state.folders.find((f) => f.id === id); }
function worldById(id) { return state.worlds.find((w) => w.id === id); }

function folderCount(id) {
  if (id === 'all') return state.worlds.length;
  return state.worlds.filter((w) => w.folderId === id).length;
}

function visibleWorlds() {
  let list = state.worlds.slice();
  if (activeFolder !== 'all') list = list.filter((w) => w.folderId === activeFolder);

  const q = searchQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((w) =>
      w.name.toLowerCase().includes(q) ||
      (w.authorName || '').toLowerCase().includes(q) ||
      (w.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }

  list.sort((a, b) => {
    if (sortBy === 'author') return (a.authorName || '').localeCompare(b.authorName || '');
    if (sortBy === 'favorites') return (b.favorites || 0) - (a.favorites || 0);
    if (sortBy === 'recent') return new Date(b.addedAt) - new Date(a.addedAt);
    return a.name.localeCompare(b.name);
  });
  return list;
}

/* ---------------- Animation helper ---------------- */
// Wrap a DOM mutation in a View Transition for smooth morphing, with a
// staggered-entrance fallback when the API is unavailable.
let vtBusy = false;
function applyUpdate(mutator, { vt = false, stagger = false } = {}) {
  // Only start a transition when one isn't already running; overlapping
  // transitions abort each other and reject their `ready` promise.
  if (vt && SUPPORTS_VT && !REDUCED && !vtBusy) {
    vtBusy = true;
    const t = document.startViewTransition(mutator);
    t.ready.catch(() => {}); // swallow abort rejection if superseded
    return t.finished.catch(() => {}).finally(() => { vtBusy = false; });
  }
  mutator();
  if (stagger && !REDUCED) playStagger();
  return Promise.resolve();
}

function playStagger() {
  const grid = $('#worldGrid');
  grid.classList.remove('stagger');
  void grid.offsetWidth; // restart animation
  grid.classList.add('stagger');
  setTimeout(() => grid.classList.remove('stagger'), 900);
}

/* ---------------- Rendering ---------------- */
function renderAll() {
  renderSidebar();
  renderMain();
}

function folderRowHTML(f) {
  const active = f.id === activeFolder ? ' active' : '';
  const editable = !f.virtual;
  return `<div class="folder${active}" data-id="${f.id}" tabindex="0">
    <span class="folder-dot" style="background:${f.color};color:${f.color}"></span>
    <span class="folder-name">${escapeHtml(f.name)}</span>
    <span class="folder-count">${folderCount(f.id)}</span>
    ${editable ? `<span class="folder-edit" title="Edit folder">${ICONS.edit}</span>` : ''}
  </div>`;
}

function renderSidebar() {
  const list = $('#folderList');
  const isFriends = activeTab === 'friends';
  const all = { id: 'all', name: `All ${tabCfg().title}`, color: '#94a3b8', virtual: true };
  list.innerHTML = [all, ...state.folders].map(folderRowHTML).join('');

  const hint = document.querySelector('.sidebar-hint');
  if (hint) hint.innerHTML = `<span class="hint-dot"></span>${isFriends
    ? 'Select several (Shift/Ctrl-click), then Boop or Request invite.'
    : 'Shift or Ctrl-click to select several, then drag them onto a folder.'}`;

  list.querySelectorAll('.folder').forEach((row) => {
    const id = row.dataset.id;

    // Count-change pop animation.
    const badge = row.querySelector('.folder-count');
    const c = folderCount(id);
    if (badge && prevCounts[id] !== undefined && prevCounts[id] !== c) {
      badge.classList.add('bump');
      setTimeout(() => badge.classList.remove('bump'), 460);
    }
    prevCounts[id] = c;

    row.addEventListener('click', (e) => {
      if (e.target.closest('.folder-edit')) return;
      setActiveFolder(id);
    });
    if (id !== 'all' && id !== 'uploads' && !isFriends) {
      row.addEventListener('dragover', onFolderDragOver);
      row.addEventListener('dragleave', onFolderDragLeave);
      row.addEventListener('drop', onFolderDrop);
      const edit = row.querySelector('.folder-edit');
      if (edit) edit.addEventListener('click', (e) => {
        e.stopPropagation();
        openFolderEditor(id, edit);
      });
    }
  });
}

function worldCardHTML(w, i) {
  const folder = folderById(w.folderId);
  const initials = w.name.split(/\s+/).slice(0, 2).map((s) => s[0] || '').join('').toUpperCase();
  return `<article class="card${selectedIds.has(w.id) ? ' selected' : ''}" draggable="true" data-id="${w.id}"
      style="--accent:${w.accent || '#6366f1'};--i:${i};view-transition-name:${vtName(w.id)}">
    <span class="select-check">✓</span>
    <div class="thumb">
      <span class="thumb-fallback">${escapeHtml(initials)}</span>
      <img class="thumb-img" src="${escapeHtml(w.imageUrl)}" alt="" loading="lazy" />
      ${activeTab === 'worlds' ? `<span class="thumb-cap">${ICONS.people}${w.capacity}</span>` : ''}
    </div>
    <div class="card-body">
      <h3 class="card-title" title="${escapeHtml(w.name)}">${escapeHtml(w.name)}</h3>
      <p class="card-author">by ${escapeHtml(w.authorName || 'Unknown')}</p>
      <div class="card-meta">
        ${folder ? `<span class="chip" style="--c:${folder.color}"><span class="chip-dot"></span>${escapeHtml(folder.name)}</span>` : ''}
        ${w.favorites ? `<span class="card-fav">${ICONS.star}${formatNum(w.favorites)}</span>` : ''}
      </div>
    </div>
    <span class="card-grip" title="Drag to a folder">${ICONS.grip}</span>
  </article>`;
}

function friendLocationLabel(loc) {
  if (!loc || loc === 'offline') return 'Offline';
  if (loc === 'private') return 'In a private world';
  if (loc === 'traveling') return 'Traveling…';
  return 'In a world';
}

function friendCardHTML(w, i) {
  const st = folderById(w.folderId) || { name: 'Online', color: '#38bdf8' };
  const initials = w.name.split(/\s+/).slice(0, 2).map((s) => s[0] || '').join('').toUpperCase();
  return `<article class="card friend-card${selectedIds.has(w.id) ? ' selected' : ''}" data-id="${w.id}"
      style="--accent:${w.accent || '#38bdf8'};--i:${i};view-transition-name:${vtName(w.id)}">
    <span class="select-check">✓</span>
    <div class="friend-av">
      <span class="thumb-fallback">${escapeHtml(initials)}</span>
      ${w.imageUrl ? `<img class="thumb-img" src="${escapeHtml(w.imageUrl)}" alt="" loading="lazy" />` : ''}
      <span class="status-dot" style="background:${st.color};box-shadow:0 0 8px ${st.color}" title="${escapeHtml(st.name)}"></span>
    </div>
    <div class="friend-info">
      <h3 class="card-title" title="${escapeHtml(w.name)}">${escapeHtml(w.name)}</h3>
      <p class="friend-status" style="color:${st.color}">${escapeHtml(st.name)}</p>
      <p class="friend-loc">${escapeHtml(w.statusDescription || friendLocationLabel(w.location))}</p>
    </div>
  </article>`;
}

function renderMain() {
  const cfg = tabCfg();
  if (meta.mode !== 'vrchat') {
    $('#worldGrid').innerHTML = '';
    $('#emptyState').classList.add('hide');
    $('#connectState').classList.remove('hide');
    $('#viewTitle').textContent = 'Welcome';
    $('#viewCount').textContent = '';
    if (selectedIds.size) clearSelection();
    return;
  }
  $('#connectState').classList.add('hide');
  const list = visibleWorlds();
  const allName = `All ${cfg.title}`;
  const f = activeFolder === 'all' ? { name: allName } : folderById(activeFolder);
  $('#viewTitle').textContent = f ? f.name : allName;
  $('#viewCount').textContent = `${list.length} ${cfg.noun}${list.length === 1 ? '' : 's'}`;

  const grid = $('#worldGrid');
  const empty = $('#emptyState');
  if (!list.length) {
    grid.innerHTML = '';
    empty.classList.remove('hide');
    $('#emptyMsg').textContent = searchQuery.trim()
      ? `No ${cfg.noun}s match your search.`
      : cfg.friends ? 'No friends online right now.' : `Drag some ${cfg.noun}s into this folder.`;
    return;
  }

  empty.classList.add('hide');
  const isFriends = activeTab === 'friends';
  grid.innerHTML = list.map(isFriends ? friendCardHTML : worldCardHTML).join('');
  grid.querySelectorAll('.card').forEach((card) => {
    card.addEventListener('click', onCardClick);
    if (!isFriends) {
      card.addEventListener('dragstart', onCardDragStart);
      card.addEventListener('dragend', onCardDragEnd);
    }
  });
  grid.querySelectorAll('img.thumb-img').forEach((img) => {
    img.addEventListener('error', () => img.classList.add('hide'));
  });
}

function setActiveFolder(id) {
  if (id === activeFolder) return;
  clearSelection();
  applyUpdate(() => { activeFolder = id; renderSidebar(); renderMain(); }, { vt: true, stagger: true });
}

/* ---------------- Drag & drop ---------------- */
function onCardDragStart(e) {
  const card = e.currentTarget;
  const id = card.dataset.id;
  // Dragging an unselected card drags just that one; dragging a selected card
  // drags the whole selection.
  if (!selectedIds.has(id)) {
    selectedIds.clear();
    selectedIds.add(id);
    selectAnchorId = id;
    updateSelectionUI();
  }
  draggingIds = [...selectedIds];
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', id);
  document.body.classList.add('is-dragging');
  if (draggingIds.length > 1) setMultiDragImage(e, draggingIds.length);
  // Defer so the drag ghost is captured before the sources fade.
  requestAnimationFrame(() => {
    draggingIds.forEach((wid) => {
      const el = document.querySelector(`.card[data-id="${wid}"]`);
      if (el) el.classList.add('dragging');
    });
  });
}

function onCardDragEnd() {
  document.body.classList.remove('is-dragging');
  document.querySelectorAll('.card.dragging').forEach((el) => el.classList.remove('dragging'));
  document.querySelectorAll('.folder.drop-target').forEach((el) => el.classList.remove('drop-target'));
  draggingIds = null;
}

function onFolderDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  e.currentTarget.classList.add('drop-target');
}

function onFolderDragLeave(e) {
  e.currentTarget.classList.remove('drop-target');
}

async function onFolderDrop(e) {
  e.preventDefault();
  e.currentTarget.classList.remove('drop-target');
  document.body.classList.remove('is-dragging');
  const folderId = e.currentTarget.dataset.id;
  const ids = (draggingIds && draggingIds.length)
    ? draggingIds.slice()
    : [e.dataTransfer.getData('text/plain')].filter(Boolean);
  if (ids.length) await moveWorlds(ids, folderId);
}

async function moveWorlds(ids, folderId) {
  const targets = ids.map((id) => worldById(id)).filter((w) => w && w.folderId !== folderId);
  if (!targets.length) { clearSelection(); return; }
  const prev = new Map(targets.map((w) => [w.id, w.folderId]));

  applyUpdate(() => {
    targets.forEach((w) => { w.folderId = folderId; });
    renderSidebar();
    renderMain();
  }, { vt: true }).then(() => flashFolder(folderId));

  const results = await Promise.allSettled(
    targets.map((w) => api.send('PATCH', tabCfg().move(w.id), { folderId }))
  );
  const failed = [];
  results.forEach((r, i) => { if (r.status === 'rejected') failed.push({ world: targets[i], err: r.reason }); });

  const name = folderById(folderId)?.name || 'folder';
  if (failed.length) {
    applyUpdate(() => {
      failed.forEach(({ world }) => { world.folderId = prev.get(world.id); });
      renderSidebar();
      renderMain();
    }, { vt: true });
    if (failed.some((f) => f.err && f.err.status === 401)) {
      await refreshSession();
      toast('VRChat session expired — please log in again', 'error');
    } else if (failed.length === targets.length) {
      toast(failed[0].err && failed[0].err.message ? failed[0].err.message : `Could not move ${tabCfg().noun}s`, 'error');
    } else {
      toast(`Moved ${targets.length - failed.length}; ${failed.length} failed`, 'error');
    }
  } else {
    toast(targets.length === 1
      ? `Moved “${targets[0].name}” to ${name}`
      : `Moved ${targets.length} ${tabCfg().noun}s to ${name}`);
  }
  clearSelection();
}

async function moveWorld(id, folderId) { return moveWorlds([id], folderId); }

async function bulkFriendAction(action, opts = {}) {
  const ids = [...selectedIds];
  if (!ids.length) return;
  const path = action === 'boop' ? 'boop' : 'requestInvite';
  const label = action === 'boop' ? 'Boop' : 'Invite request';
  const results = await Promise.allSettled(ids.map((id) => api.send('POST', `/api/friends/${id}/${path}`, opts)));
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  const fail = results.length - ok;
  if (ok && !fail) toast(`${label} sent to ${ok} ${ok === 1 ? 'friend' : 'friends'}`);
  else if (ok && fail) toast(`${label}: ${ok} sent, ${fail} failed`, 'error');
  else {
    const first = results.find((r) => r.status === 'rejected');
    if (first && first.reason && first.reason.status === 401) { await refreshSession(); toast('VRChat session expired — please log in again', 'error'); }
    else toast(`${label} failed${first && first.reason && first.reason.message ? ': ' + first.reason.message : ''}`, 'error');
  }
  clearSelection();
}

async function openBoopMenu() {
  if (!selectedIds.size) return;
  if (!friendEmojis) { try { friendEmojis = await api.get('/api/friends/emojis'); } catch { friendEmojis = []; } }
  const pop = $('#actionMenu');
  const tiles = friendEmojis.map((e, i) =>
    `<button class="emoji-tile" data-i="${i}" title="${escapeHtml(e.name)}">${e.url ? `<img src="${escapeHtml(e.url)}" alt="${escapeHtml(e.name)}" />` : `<span>${escapeHtml(e.name)}</span>`}</button>`).join('');
  pop.innerHTML = `<div class="menu-head">Boop with…</div>
    <button class="menu-item" data-plain="1"><span>Just boop (no emoji)</span></button>
    ${friendEmojis.length ? `<div class="emoji-grid">${tiles}</div>` : '<div class="menu-empty">No custom emojis found on your account.</div>'}`;
  pop.querySelector('.menu-item[data-plain]').addEventListener('click', () => { pop.classList.add('hide'); bulkFriendAction('boop', {}); });
  pop.querySelectorAll('.emoji-tile').forEach((b) => b.addEventListener('click', () => {
    pop.classList.add('hide');
    const i = Number(b.dataset.i);
    bulkFriendAction('boop', { emojiId: friendEmojis[i].id, emojiVersion: friendEmojis[i].version });
  }));
  positionPopover(pop, $('#actBoop'));
}

async function openInviteMenu() {
  if (!selectedIds.size) return;
  if (!inviteMessages) { try { inviteMessages = await api.get('/api/friends/invite-messages'); } catch { inviteMessages = []; } }
  const pop = $('#actionMenu');
  const saved = inviteMessages
    .filter((mm) => mm.message)
    .map((mm) => `<button class="menu-item" data-slot="${mm.slot}"><span>${escapeHtml(mm.message)}</span></button>`)
    .join('');
  pop.innerHTML = `<div class="menu-head">Request invite</div>
    <div class="menu-compose">
      <input id="inviteText" type="text" maxlength="64" placeholder="Type a message…" />
      <button id="inviteSend" class="btn-primary" type="button">Send</button>
    </div>
    <button class="menu-item" data-slot=""><span>No message</span></button>
    ${saved ? `<div class="menu-head">Saved messages</div>${saved}` : ''}`;
  pop.querySelectorAll('.menu-item').forEach((b) => b.addEventListener('click', () => {
    pop.classList.add('hide');
    bulkFriendAction('requestInvite', b.dataset.slot ? { requestSlot: Number(b.dataset.slot) } : {});
  }));
  const input = pop.querySelector('#inviteText');
  const doSend = async () => {
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    pop.classList.add('hide');
    try {
      const r = await api.send('POST', '/api/friends/invite-message', { message: text });
      inviteMessages = null; // a slot's text changed
      await bulkFriendAction('requestInvite', { requestSlot: r.slot });
    } catch (e) {
      toast(e && e.message ? e.message : 'Could not set message', 'error');
    }
  };
  pop.querySelector('#inviteSend').addEventListener('click', doSend);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSend(); } });
  positionPopover(pop, $('#actInvite'));
  setTimeout(() => input.focus(), 30);
}

/* ---------------- Selection ---------------- */
function onCardClick(e) {
  const id = e.currentTarget.dataset.id;
  if (e.shiftKey) {
    const sel = window.getSelection && window.getSelection();
    if (sel) sel.removeAllRanges();
    selectRange(id);
  } else if (e.ctrlKey || e.metaKey) {
    if (selectedIds.has(id)) selectedIds.delete(id);
    else selectedIds.add(id);
    selectAnchorId = id;
  } else {
    const onlyThis = selectedIds.size === 1 && selectedIds.has(id);
    selectedIds.clear();
    if (!onlyThis) selectedIds.add(id);
    selectAnchorId = id;
  }
  updateSelectionUI();
}

function selectRange(id) {
  const order = visibleWorlds().map((w) => w.id);
  const b = order.indexOf(id);
  if (b === -1) return;
  let a = selectAnchorId ? order.indexOf(selectAnchorId) : -1;
  if (a === -1) a = b;
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  for (let i = lo; i <= hi; i++) selectedIds.add(order[i]);
}

function updateSelectionUI() {
  document.querySelectorAll('#worldGrid .card').forEach((card) => {
    card.classList.toggle('selected', selectedIds.has(card.dataset.id));
  });
  const info = $('#selectionInfo');
  const showActs = activeTab === 'friends' && selectedIds.size >= 1;
  $('#actBoop').classList.toggle('hide', !showActs);
  $('#actInvite').classList.toggle('hide', !showActs);
  if (selectedIds.size >= 1) {
    $('#selectionCount').textContent = `${selectedIds.size} selected`;
    info.classList.remove('hide');
  } else {
    info.classList.add('hide');
  }
}

function clearSelection() {
  selectedIds.clear();
  selectAnchorId = null;
  updateSelectionUI();
}

function setMultiDragImage(e, count) {
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.textContent = `${count} worlds`;
  document.body.appendChild(ghost);
  try { e.dataTransfer.setDragImage(ghost, 24, 20); } catch {}
  setTimeout(() => ghost.remove(), 0);
}

function flashFolder(id) {
  const row = document.querySelector(`.folder[data-id="${id}"]`);
  if (!row || REDUCED) return;
  row.classList.remove('flash');
  void row.offsetWidth;
  row.classList.add('flash');
  setTimeout(() => row.classList.remove('flash'), 700);
}

/* ---------------- Folders: edit ---------------- */
function positionPopover(pop, anchor) {
  pop.classList.remove('hide');
  const a = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth || 254;
  const ph = pop.offsetHeight || 210;
  let left = a.right + 8;
  let top = a.top;
  if (left + pw > window.innerWidth - 8) left = a.left - pw - 8;
  if (left < 8) left = 8;
  if (top + ph > window.innerHeight - 8) top = window.innerHeight - ph - 8;
  pop.style.left = `${Math.max(8, left)}px`;
  pop.style.top = `${Math.max(8, top)}px`;
}

function openFolderEditor(id, anchor) {
  const folder = folderById(id);
  if (!folder || !anchor) return;
  editorFolderId = id;

  const pop = $('#folderEditor');
  $('#folderNameInput').value = folder.name;

  const swatches = $('#colorSwatches');
  swatches.innerHTML = SWATCH_COLORS.map((c) =>
    `<button class="swatch${c === folder.color ? ' sel' : ''}" style="background:${c};color:${c}" data-color="${c}"></button>`
  ).join('');
  swatches.querySelectorAll('.swatch').forEach((b) =>
    b.addEventListener('click', () => setFolderColor(id, b.dataset.color))
  );

  const canDelete = !folder.system && (meta.capabilities ? meta.capabilities.deleteFolder : true);
  $('#folderDeleteBtn').classList.toggle('hide', !canDelete);

  positionPopover(pop, anchor);
  const input = $('#folderNameInput');
  input.focus();
  input.select();
}

function closeEditor() {
  $('#folderEditor').classList.add('hide');
  editorFolderId = null;
}

async function commitFolderName() {
  const folder = folderById(editorFolderId);
  if (!folder) return;
  const name = $('#folderNameInput').value.trim();
  if (!name || name === folder.name) return;
  const prev = folder.name;
  folder.name = name;
  renderSidebar();
  renderMain();
  try {
    await api.send('PATCH', `/api/folders/${folder.id}`, { name });
  } catch (e) {
    folder.name = prev;
    renderSidebar();
    if (e && e.status === 401) { await refreshSession(); toast('VRChat session expired — please log in again', 'error'); }
    else toast(e && e.message ? e.message : 'Rename failed', 'error');
  }
}

async function setFolderColor(id, color) {
  const folder = folderById(id);
  if (!folder) return;
  const prev = folder.color;
  folder.color = color;
  $('#colorSwatches').querySelectorAll('.swatch').forEach((b) =>
    b.classList.toggle('sel', b.dataset.color === color)
  );
  renderSidebar();
  renderMain();
  if (meta.mode === 'vrchat') return; // colors are local-only for VRChat groups
  try {
    await api.send('PATCH', `/api/folders/${id}`, { color });
  } catch {
    folder.color = prev;
    renderSidebar();
    toast('Could not update color', 'error');
  }
}

async function deleteActiveFolder() {
  const folder = folderById(editorFolderId);
  if (!folder) return;
  if (!confirm(`Delete “${folder.name}”? Its worlds will move to Unsorted.`)) return;
  try {
    const next = await api.send('DELETE', `/api/folders/${folder.id}`);
    if (activeFolder === folder.id) activeFolder = 'all';
    closeEditor();
    applyUpdate(() => { state = next; renderAll(); }, { vt: true });
    toast('Folder deleted');
  } catch {
    toast('Could not delete folder', 'error');
  }
}

/* ---------------- Toasts ---------------- */
function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="toast-bar"></span><span>${escapeHtml(msg)}</span>`;
  $('#toasts').appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 400);
  }, 2600);
}

/* ---------------- Wiring ---------------- */
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function bindStaticUi() {
  $('#searchIcon').innerHTML = ICONS.search;
  $('#folderDeleteBtn').innerHTML = `${ICONS.trash}<span>Delete</span>`;

  const runSearch = debounce(() => renderMain(), 90);
  $('#searchInput').addEventListener('input', (e) => { searchQuery = e.target.value; if (selectedIds.size) clearSelection(); runSearch(); });
  $('#sortSelect').addEventListener('change', (e) => {
    sortBy = e.target.value;
    applyUpdate(() => renderMain(), { vt: true });
  });
  $('#connectBtn').addEventListener('click', openAuth);

  document.querySelectorAll('#tabs .tab').forEach((btn) =>
    btn.addEventListener('click', () => switchTab(btn.dataset.tab))
  );

  $('#selectionClear').addEventListener('click', clearSelection);
  $('#actBoop').addEventListener('click', openBoopMenu);
  $('#actInvite').addEventListener('click', openInviteMenu);
  $('#worldGrid').addEventListener('click', (e) => { if (e.target === e.currentTarget) clearSelection(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && selectedIds.size) clearSelection(); });

  $('#folderEditorDone').addEventListener('click', () => { commitFolderName(); closeEditor(); });
  $('#folderDeleteBtn').addEventListener('click', deleteActiveFolder);
  $('#folderNameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitFolderName(); closeEditor(); }
    if (e.key === 'Escape') closeEditor();
  });

  document.addEventListener('click', (e) => {
    const pop = $('#folderEditor');
    if (pop.classList.contains('hide')) return;
    if (pop.contains(e.target) || e.target.closest('.folder-edit') || e.target.closest('#newFolderBtn')) return;
    commitFolderName();
    closeEditor();
  });

  document.addEventListener('click', (e) => {
    const pop = $('#actionMenu');
    if (pop.classList.contains('hide')) return;
    if (pop.contains(e.target) || e.target.closest('#actBoop') || e.target.closest('#actInvite')) return;
    pop.classList.add('hide');
  });

  // Account menu
  $('#accountBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleAccountMenu(); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#accountMenu') && !e.target.closest('#accountBtn')) toggleAccountMenu(false);
  });

  // Auth modal
  $('#authClose').addEventListener('click', closeAuth);
  $('#authModal').addEventListener('click', (e) => { if (e.target.id === 'authModal') closeAuth(); });
  $('#authLogin').addEventListener('click', submitLogin);
  $('#authVerify').addEventListener('click', submit2FA);
  $('#authBack').addEventListener('click', () => {
    $('#authStep2').classList.add('hide');
    $('#authStep1').classList.remove('hide');
    hideAuthError();
  });
  $('#authPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitLogin(); });
  $('#authCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit2FA(); });
  $('#authModal').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAuth(); });
}

/* ---------------- Session & account ---------------- */
async function refreshSession() {
  try {
    const s = await api.get('/api/session');
    meta = { mode: s.mode, user: s.user, capabilities: s.capabilities };
  } catch {
    meta = { mode: 'guest', user: null, capabilities: { createFolder: false, deleteFolder: false, renameFolder: false } };
  }
  renderAccount();
  applyCapabilities();
}

async function switchTab(tab) {
  if (tab === activeTab || !TABS[tab]) return;
  activeTab = tab;
  document.querySelectorAll('#tabs .tab').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const search = $('#searchInput');
  if (search) search.placeholder = tabCfg().placeholder;
  clearSelection();
  await loadState();
}

async function loadState() {
  if (meta.mode === 'vrchat') showLoading('Loading your favorites from VRChat…');
  try {
    state = await api.get(tabCfg().statePath);
    if (state.meta) meta = state.meta;
  } catch (e) {
    state = { folders: [], worlds: [] };
    if (e && e.status === 401) { await refreshSession(); toast('VRChat session expired — please log in again', 'error'); }
    else toast('Failed to load data. Is the server running?', 'error');
  } finally {
    hideLoading();
  }
  activeFolder = 'all';
  searchQuery = '';
  const search = $('#searchInput');
  if (search) search.value = '';
  renderAccount();
  applyCapabilities();
  renderSidebar();
  renderMain();
  if (!REDUCED) playStagger();
}

function applyCapabilities() {
  const btn = $('#newFolderBtn');
  if (btn) btn.classList.toggle('hide', !(meta.capabilities && meta.capabilities.createFolder));
}

function renderAccount() {
  const btn = $('#accountBtn');
  if (meta.mode === 'vrchat' && meta.user) {
    const u = meta.user;
    const av = u.avatar
      ? `<img class="account-av" src="${escapeHtml(u.avatar)}" alt="" onerror="this.style.display='none'">`
      : '<span class="account-av account-av-fallback"></span>';
    btn.classList.add('connected');
    btn.innerHTML = `${av}<span class="account-name">${escapeHtml(u.displayName || 'VRChat')}</span><span class="account-caret">▾</span>`;
  } else {
    btn.classList.remove('connected');
    btn.innerHTML = '<span class="account-dot"></span><span class="account-name">Connect VRChat</span><span class="account-caret">▾</span>';
  }
}

function toggleAccountMenu(force) {
  const menu = $('#accountMenu');
  const show = force === undefined ? menu.classList.contains('hide') : force;
  if (!show) { menu.classList.add('hide'); return; }
  if (meta.mode === 'vrchat') {
    menu.innerHTML = `<div class="menu-head">${escapeHtml(meta.user ? meta.user.displayName : 'VRChat')}</div>
      <button class="menu-item" data-act="refresh">Refresh favorites</button>
      <button class="menu-item danger" data-act="logout">Log out</button>`;
  } else {
    menu.innerHTML = `<div class="menu-head">Not connected</div>
      <button class="menu-item" data-act="connect">Connect VRChat account…</button>`;
  }
  menu.querySelectorAll('.menu-item').forEach((it) => it.addEventListener('click', () => {
    toggleAccountMenu(false);
    const act = it.dataset.act;
    if (act === 'connect') openAuth();
    else if (act === 'refresh') doRefresh();
    else if (act === 'logout') doLogout();
  }));
  menu.classList.remove('hide');
}

/* ---------------- Auth flow ---------------- */
let twoFaMethods = [];

function openAuth() {
  $('#authStep1').classList.remove('hide');
  $('#authStep2').classList.add('hide');
  $('#authUser').value = '';
  $('#authPass').value = '';
  $('#authCode').value = '';
  hideAuthError();
  $('#authModal').classList.remove('hide');
  setTimeout(() => $('#authUser').focus(), 50);
}

function closeAuth() { $('#authModal').classList.add('hide'); }
function hideAuthError() { $('#authError1').classList.add('hide'); $('#authError2').classList.add('hide'); }
function showAuthError(step, msg) {
  const el = $(step === 2 ? '#authError2' : '#authError1');
  el.textContent = msg;
  el.classList.remove('hide');
}

async function submitLogin() {
  const username = $('#authUser').value.trim();
  const password = $('#authPass').value;
  if (!username || !password) { showAuthError(1, 'Enter your username/email and password.'); return; }
  const btn = $('#authLogin');
  btn.disabled = true;
  btn.textContent = 'Logging in…';
  hideAuthError();
  try {
    const r = await api.send('POST', '/api/auth/login', { username, password });
    if (r.status === '2fa') {
      twoFaMethods = r.methods || [];
      const m = twoFaMethods[0];
      $('#auth2faHint').textContent = m === 'totp'
        ? 'Enter the 6-digit code from your authenticator app.'
        : m === 'otp' ? 'Enter one of your recovery codes.'
          : 'Enter the code VRChat just emailed you.';
      $('#authStep1').classList.add('hide');
      $('#authStep2').classList.remove('hide');
      setTimeout(() => $('#authCode').focus(), 50);
    } else {
      await afterLogin();
    }
  } catch (e) {
    showAuthError(1, (e && e.message) || 'Login failed.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Log in';
  }
}

async function submit2FA() {
  const code = $('#authCode').value.trim();
  if (!code) { showAuthError(2, 'Enter your verification code.'); return; }
  const btn = $('#authVerify');
  btn.disabled = true;
  btn.textContent = 'Verifying…';
  hideAuthError();
  try {
    await api.send('POST', '/api/auth/verify', { method: twoFaMethods[0], code });
    await afterLogin();
  } catch (e) {
    showAuthError(2, (e && e.message) || 'Verification failed.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Verify';
  }
}

async function afterLogin() {
  closeAuth();
  await refreshSession();
  await loadState();
  toast(`Connected as ${meta.user ? meta.user.displayName : 'VRChat'}`);
}

async function doLogout() {
  try { await api.send('POST', '/api/auth/logout'); } catch {}
  friendEmojis = null; inviteMessages = null;
  await refreshSession();
  await loadState();
  toast('Logged out');
}

async function doRefresh() {
  try { await api.send('POST', '/api/refresh'); } catch {}
  friendEmojis = null; inviteMessages = null;
  await loadState();
  toast('Favorites refreshed');
}

/* ---------------- Loading overlay ---------------- */
function showLoading(msg) { $('#loadingMsg').textContent = msg || 'Loading…'; $('#loading').classList.remove('hide'); }
function hideLoading() { $('#loading').classList.add('hide'); }

async function init() {
  bindStaticUi();
  await refreshSession();
  await loadState();
}

init();
