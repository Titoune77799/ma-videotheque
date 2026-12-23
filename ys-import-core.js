(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.YSPlaylistImport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PLAYLIST_ID = 'YS';
  const PLAYLIST_TITLE = 'Shorts enregistrés';
  const MAX_VIDEOS = 500;
  const STORAGE_MAX = 500;
  const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const hasExactKeys = (value, required, optional = []) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const keys = Object.keys(value);
    return required.every(key => Object.prototype.hasOwnProperty.call(value, key)) &&
      keys.every(key => required.includes(key) || optional.includes(key));
  };

  function normalizeVideo(value) {
    if (!hasExactKeys(value, ['id', 'title', 'position'], ['availableDate'])) return null;
    const { id, title, position } = value;
    if (typeof id !== 'string' || !VIDEO_ID.test(id) ||
        typeof title !== 'string' || !title || title !== title.trim() || title.length > 500 ||
        /[\u0000-\u001f\u007f]/.test(title) ||
        !Number.isSafeInteger(position) || position < 0 || position > 10000000) return null;
    const row = { id, title, position };
    if (Object.prototype.hasOwnProperty.call(value, 'availableDate')) {
      const date = value.availableDate;
      if (typeof date !== 'string' || !DATE.test(date) || !Number.isFinite(Date.parse(date + 'T00:00:00Z')) ||
          new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) return null;
      row.availableDate = date;
    }
    return row;
  }

  function validatePayload(value) {
    if (!hasExactKeys(value, ['version', 'playlistId', 'title', 'reportedCount', 'videos']) ||
        value.version !== 1 || value.playlistId !== PLAYLIST_ID || value.title !== PLAYLIST_TITLE ||
        (!Number.isSafeInteger(value.reportedCount) || value.reportedCount < 0 || value.reportedCount > 500000) || !Array.isArray(value.videos) ||
        value.videos.length < 1 || value.videos.length > MAX_VIDEOS) {
      throw new Error(`Format YS invalide : version 1, playlist YS, un nombre annoncé valide et de 1 à ${MAX_VIDEOS} vidéos sont requis.`);
    }
    const seen = new Set();
    const videos = value.videos.map(item => {
      const row = normalizeVideo(item);
      if (!row) throw new Error('Une vidéo du transfert YS ne passe pas la validation stricte.');
      if (seen.has(row.id)) throw new Error('Le transfert YS contient un identifiant vidéo en double.');
      seen.add(row.id);
      return row;
    });
    return { version: 1, playlistId: PLAYLIST_ID, title: PLAYLIST_TITLE, reportedCount: value.reportedCount, videos };
  }

  function mergeRows(existing, incoming) {
    if (!Array.isArray(existing) || existing.length > STORAGE_MAX || !Array.isArray(incoming)) {
      throw new Error('Données locales YS invalides ou limite de 500 vidéos dépassée.');
    }
    const seen = new Set();
    for (const row of existing) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !VIDEO_ID.test(row.id) ||
          typeof row.title !== 'string' || !Number.isSafeInteger(row.position) || row.position < 0) {
        throw new Error('Les données locales YS ne passent pas la validation ; elles restent inchangées.');
      }
      seen.add(row.id);
    }
    const additions = [];
    let duplicates = 0;
    for (const row of incoming) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !VIDEO_ID.test(row.id)) {
        throw new Error('Une vidéo entrante YS ne passe pas la validation.');
      }
      if (seen.has(row.id)) {
        duplicates++;
        continue;
      }
      seen.add(row.id);
      additions.push(row);
    }
    if (existing.length + additions.length > STORAGE_MAX) {
      throw new Error(`Capacité YS insuffisante : la limite locale est de ${STORAGE_MAX} vidéos ; aucune modification effectuée.`);
    }
    // Keep existing rows and their order/fields exactly as stored; only append unseen IDs.
    return { videos: existing.concat(additions), added: additions.length, duplicates };
  }

  return Object.freeze({ PLAYLIST_ID, PLAYLIST_TITLE, MAX_VIDEOS, STORAGE_MAX, normalizeVideo, validatePayload, mergeRows });
});
