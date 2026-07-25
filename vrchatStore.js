// vrchatStore.js — per-session adapter mapping VRChat data to the provider interface.
import * as vrc from './vrchat.js';

const GROUP_COLORS = [
  '#6366f1', '#8b5cf6', '#ec4899', '#f43f5e', '#f59e0b',
  '#10b981', '#14b8a6', '#0ea5e9', '#3b82f6', '#f97316',
];

function accentFrom(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) & 0xffffff;
  return `hsl(${h % 360}, 62%, 55%)`;
}
function groupOf(fav, folderIds, fallback) {
  const tag = (fav.tags || []).find((t) => folderIds.has(t));
  return tag || fallback;
}

async function buildState(session, groups, favorites, getDetail, fallbackGroup) {
  const user = await vrc.getCurrentUser(session); // throws 401 if the session is invalid

  const folders = groups.map((g, i) => ({
    id: g.name,
    name: g.displayName && g.displayName.trim() ? g.displayName : g.name,
    color: GROUP_COLORS[i % GROUP_COLORS.length],
    system: false,
  }));
  const folderIds = new Set(folders.map((f) => f.id));
  const fallback = folders[0] ? folders[0].id : fallbackGroup;

  const details = await Promise.all(
    favorites.map((f) => getDetail(session, f.favoriteId).catch(() => ({ id: f.favoriteId, name: '(unavailable)', unavailable: true })))
  );
  const byId = {};
  details.forEach((d) => { byId[d.id] = d; });

  const items = favorites.map((f) => {
    const d = byId[f.favoriteId] || { id: f.favoriteId, name: f.favoriteId };
    return {
      id: d.id,
      favoriteId: f.id,
      name: d.name || '(unknown)',
      authorName: d.authorName || '',
      capacity: d.capacity || 0,
      tags: (d.tags || []).filter((t) => t.startsWith('author_tag_')).map((t) => t.slice(11)).slice(0, 4),
      favorites: d.favorites || 0,
      visits: d.visits || 0,
      description: d.description || '',
      imageUrl: d.imageUrl || '',
      accent: accentFrom(d.id || 'x'),
      folderId: groupOf(f, folderIds, fallback),
      unavailable: !!d.unavailable,
      addedAt: f.$addedAt || new Date().toISOString(),
    };
  });

  return {
    folders,
    worlds: items,
    meta: {
      mode: 'vrchat',
      user: { id: user.id, displayName: user.displayName, avatar: user.currentAvatarThumbnailImageUrl || user.userIcon || '' },
      capabilities: { createFolder: false, deleteFolder: false, renameFolder: true },
    },
  };
}

export async function getState(session) {
  const groups = await vrc.getFavoriteGroups(session);
  const favorites = await vrc.getFavoriteWorlds(session);
  session.groups = groups;
  session.favorites = favorites;
  return buildState(session, groups, favorites, vrc.getWorld, 'worlds1');
}

function avatarItem(d, fav, folderId) {
  return {
    id: d.id,
    favoriteId: fav ? fav.id : null,
    name: d.name || '(unknown)',
    authorName: d.authorName || '',
    capacity: 0,
    tags: (d.tags || []).filter((t) => t.startsWith('author_tag_')).map((t) => t.slice(11)).slice(0, 4),
    favorites: d.favorites || 0,
    visits: 0,
    description: d.description || '',
    imageUrl: d.imageUrl || '',
    accent: accentFrom(d.id || 'x'),
    folderId,
    unavailable: !!d.unavailable,
    addedAt: (fav && fav.$addedAt) || new Date().toISOString(),
  };
}

export async function getAvatarState(session) {
  const user = await vrc.getCurrentUser(session);
  const groups = await vrc.getFavoriteAvatarGroups(session);
  const favorites = await vrc.getFavoriteAvatars(session);
  const mine = await vrc.getMyAvatars(session);
  session.avatarGroups = groups;
  session.avatarFavorites = favorites;

  const folders = groups.map((g, i) => ({
    id: g.name,
    name: g.displayName && g.displayName.trim() ? g.displayName : g.name,
    color: GROUP_COLORS[i % GROUP_COLORS.length],
    system: false,
  }));
  const folderIds = new Set(folders.map((f) => f.id));
  const fallback = folders[0] ? folders[0].id : 'avatars1';

  // Own avatars carry full details, so use them as a detail source (VRChat blocks
  // fetching OTHER people's avatars by id, which fall back to "(unavailable)").
  const mineById = new Map(mine.map((a) => [a.id, a]));
  const details = await Promise.all(
    favorites.map((f) => mineById.get(f.favoriteId) || vrc.getAvatar(session, f.favoriteId).catch(() => ({ id: f.favoriteId, name: '(unavailable)', unavailable: true })))
  );
  const detById = {};
  details.forEach((d) => { detById[d.id] = d; });

  const favItems = favorites.map((f) => {
    const d = detById[f.favoriteId] || { id: f.favoriteId, name: f.favoriteId };
    return avatarItem(d, f, groupOf(f, folderIds, fallback));
  });

  // Your uploaded avatars that aren't favorited yet -> a "My Uploads" folder.
  const favIds = new Set(favorites.map((f) => f.favoriteId));
  const uploadItems = mine.filter((a) => !favIds.has(a.id)).map((a) => avatarItem(a, null, 'uploads'));

  const outFolders = [...folders];
  if (mine.length) outFolders.push({ id: 'uploads', name: 'My Uploads', color: '#a78bfa', virtual: true, noDrop: true });

  return {
    folders: outFolders,
    worlds: [...favItems, ...uploadItems],
    meta: {
      mode: 'vrchat',
      user: { id: user.id, displayName: user.displayName, avatar: user.currentAvatarThumbnailImageUrl || user.userIcon || '' },
      capabilities: { createFolder: false, deleteFolder: false, renameFolder: true },
    },
  };
}

const FRIEND_STATUS = {
  'join me': { id: 'joinme', name: 'Join Me', color: '#22c55e' },
  'active':  { id: 'active', name: 'Active',  color: '#38bdf8' },
  'ask me':  { id: 'askme',  name: 'Ask Me',  color: '#f59e0b' },
  'busy':    { id: 'busy',   name: 'Busy',    color: '#ef4444' },
};

export async function getFriendsState(session) {
  const user = await vrc.getCurrentUser(session);
  const friends = await vrc.getOnlineFriends(session);
  const present = new Map();
  const items = friends.map((f) => {
    const s = FRIEND_STATUS[f.status] || FRIEND_STATUS.active;
    present.set(s.id, s);
    return {
      id: f.id,
      name: f.displayName || '(unknown)',
      authorName: '',
      status: f.status,
      statusDescription: f.statusDescription || '',
      location: f.location || '',
      imageUrl: f.imageUrl || '',
      accent: accentFrom(f.id || 'x'),
      folderId: s.id,
      favorites: 0,
      addedAt: new Date().toISOString(),
      kind: 'friend',
    };
  });
  const order = ['joinme', 'active', 'askme', 'busy'];
  const folders = order.filter((id) => present.has(id)).map((id) => ({ ...present.get(id), virtual: true }));
  return {
    folders,
    worlds: items,
    meta: {
      mode: 'vrchat',
      user: { id: user.id, displayName: user.displayName, avatar: user.currentAvatarThumbnailImageUrl || user.userIcon || '' },
      capabilities: { createFolder: false, deleteFolder: false, renameFolder: false },
    },
  };
}

async function moveItem(session, favorites, groups, itemId, folderId) {
  const fav = favorites.find((f) => f.favoriteId === itemId);
  if (!fav) throw Object.assign(new Error('Favorite not found — try refreshing'), { status: 404 });
  // Match the item's current group against the account's real group names so it
  // works for VRC+ groups regardless of naming.
  const known = new Set(groups.map((g) => g.name));
  const current = (fav.tags || []).find((t) => known.has(t)) || (fav.tags || []).find((t) => t.startsWith('worlds') || t.startsWith('avatars'));
  if (current === folderId) return { id: itemId, folderId };

  await vrc.removeFavorite(session, fav.id);
  let added;
  try {
    added = await vrc.addFavorite(session, itemId, folderId);
  } catch (e) {
    try { if (current) await vrc.addFavorite(session, itemId, current); } catch { /* best effort restore */ }
    throw e;
  }
  fav.id = added.id;
  fav.tags = added.tags || [folderId];
  return { id: itemId, favoriteId: added.id, folderId };
}

export async function updateWorld(session, worldId, patch = {}) {
  if (typeof patch.folderId !== 'string') throw Object.assign(new Error('Nothing to update'), { status: 400 });
  const favorites = session.favorites || await vrc.getFavoriteWorlds(session);
  const groups = session.groups || await vrc.getFavoriteGroups(session);
  return moveItem(session, favorites, groups, worldId, patch.folderId);
}

export async function updateAvatar(session, avatarId, patch = {}) {
  if (typeof patch.folderId !== 'string') throw Object.assign(new Error('Nothing to update'), { status: 400 });
  if (patch.folderId === 'uploads') throw Object.assign(new Error("Can't move an avatar into My Uploads"), { status: 400 });
  const favorites = session.avatarFavorites || await vrc.getFavoriteAvatars(session);
  const groups = session.avatarGroups || await vrc.getFavoriteAvatarGroups(session);
  const fav = favorites.find((f) => f.favoriteId === avatarId);
  if (!fav) {
    // Not favorited yet (one of your uploads) -> add it to the target group.
    const added = await vrc.addFavorite(session, avatarId, patch.folderId);
    favorites.push({ id: added.id, favoriteId: avatarId, tags: added.tags || [patch.folderId] });
    return { id: avatarId, favoriteId: added.id, folderId: patch.folderId };
  }
  return moveItem(session, favorites, groups, avatarId, patch.folderId);
}

export async function updateFolder(session, group, patch = {}) {
  if (typeof patch.name === 'string' && patch.name.trim()) {
    await vrc.renameGroup(session, group, patch.name.trim());
    for (const key of ['groups', 'avatarGroups']) {
      const g = session[key] && session[key].find((x) => x.name === group);
      if (g) g.displayName = patch.name.trim();
    }
    return { id: group, name: patch.name.trim() };
  }
  throw Object.assign(new Error('Nothing to update'), { status: 400 });
}

export async function addFolder() {
  throw Object.assign(new Error("VRChat gives you a fixed set of favorite groups — they can't be created. Rename an existing one instead."), { status: 400 });
}

export async function deleteFolder() {
  throw Object.assign(new Error("VRChat favorite groups can't be deleted. Move its worlds elsewhere to empty it."), { status: 400 });
}

export function refresh(session) {
  session.favorites = null;
  session.groups = null;
  session.avatarFavorites = null;
  session.avatarGroups = null;
}
