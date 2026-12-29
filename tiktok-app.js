(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TikTokArchiveApp = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DB_NAME = 'ma-videotheque-tiktok-v1';
  const DB_VERSION = 1;
  const RELAY_ORIGIN = 'https://8765-ion0oazlbxbz7vr21dwfk-a63b52b1.us7.manus.computer';
  const MAX_TRANSFER_BYTES = 64 * 1024 * 1024;
  const MAX_DECOMPRESSED_BYTES = 160 * 1024 * 1024;
  const MAX_ROWS_PER_LIST = 200000;
  const DB_STORES = Object.freeze({ items: 'items', collections: 'collections' });
  const GROUPS = Object.freeze([
    Object.freeze({ type: 'video-like', label: 'J’aime vidéo', section: 'Like List', list: 'ItemFavoriteList', date: 'date', link: 'link', kind: 'video' }),
    Object.freeze({ type: 'video-favorite', label: 'Favoris vidéo', section: 'Favorite Videos', list: 'FavoriteVideoList', date: 'Date', link: 'Link', kind: 'video' }),
    Object.freeze({ type: 'sound-favorite', label: 'Sons favoris', section: 'Favorite Sounds', list: 'FavoriteSoundList', date: 'Date', link: 'Link', kind: 'resource' }),
    Object.freeze({ type: 'effect-favorite', label: 'Effets favoris', section: 'Favorite Effects', list: 'FavoriteEffectsList', date: 'Date', link: 'EffectLink', kind: 'resource' }),
  ]);
  const COLLECTION_SECTION = 'Favorite Collection';
  const COLLECTION_LIST = 'FavoriteCollectionList';
  const KEY_SEPARATOR = '\\u0000';
  const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
  const hasExactKeys = (value, required, optional = []) =>
    value !== null && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.prototype.hasOwnProperty.call(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key));
  const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

  function decodeBase64(value, label, allowStandard = true) {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TRANSFER_BYTES * 2) {
      throw new Error(`${label} absent ou trop volumineux.`);
    }
    const alphabet = allowStandard ? /^[A-Za-z0-9+/_-]+={0,2}$/ : /^[A-Za-z0-9_-]+$/;
    if (!alphabet.test(value) || value.length % 4 === 1 || /=/.test(value.slice(0, -2))) {
      throw new Error(`${label} invalide.`);
    }
    const unpadded = value.replace(/=+$/, '');
    const normalized = unpadded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    let binary;
    try { binary = atob(padded); } catch { throw new Error(`${label} invalide.`); }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function parseTransferFragment(value) {
    if (typeof value !== 'string' || value.length > 256) throw new Error('Lien de transfert invalide.');
    const match = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i.exec(value);
    if (!match) throw new Error('Lien de transfert invalide.');
    const key = decodeBase64(match[2], 'Clé du lien', false);
    if (key.length !== 32) throw new Error('Clé du lien invalide.');
    return { uuid: match[1].toLowerCase(), key };
  }

  function scrubTransferFragment(locationObject, historyObject) {
    let values = [];
    try {
      const rawHash = locationObject.hash;
      if (typeof rawHash === 'string' && rawHash.startsWith('#')) values = new URLSearchParams(rawHash.slice(1)).getAll('tt');
    } catch {}
    try { historyObject.replaceState(null, '', locationObject.pathname + locationObject.search); }
    catch { return { values: [], error: true }; }
    return { values, error: false };
  }

  function processHashTransfer(locationObject, historyObject, isBusy, importTransfer) {
    const fragment = scrubTransferFragment(locationObject, historyObject);
    if (fragment.error) return 'scrub-error';
    if (isBusy() || fragment.values.length === 0) return 'ignored';
    if (fragment.values.length !== 1) return 'ambiguous';
    let transfer;
    try { transfer = parseTransferFragment(fragment.values[0]); }
    catch { return 'invalid'; }
    importTransfer(transfer);
    return 'started';
  }

  function safeSourceDate(value) {
    if (typeof value === 'string') return value.length <= 128 && !CONTROL.test(value);
    return typeof value === 'number' && Number.isFinite(value) && Number.isSafeInteger(value);
  }

  function parseTikTokUrl(value, kind) {
    if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value || /[\\\u0000-\u0020\u007f]/.test(value)) {
      throw new Error('Lien TikTok invalide.');
    }
    let url;
    try { url = new URL(value); } catch { throw new Error('Lien TikTok invalide.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash || url.href !== value) {
      throw new Error('Lien TikTok invalide : protocole, paramètres ou format non autorisés.');
    }
    if (kind === 'video') {
      if (url.hostname !== 'www.tiktokv.com') throw new Error('Hôte vidéo TikTok non autorisé.');
      const match = /^\/share\/video\/([0-9]{1,30})\/$/.exec(url.pathname);
      if (!match) throw new Error('Chemin vidéo TikTok invalide.');
      return { id: match[1], link: value };
    }
    if (url.hostname !== 'm.tiktok.com') throw new Error('Hôte audio/effet TikTok non autorisé.');
    // Les liens exportés pour sons et effets utilisent exactement quatre segments
    // de chemin (sans barre finale), sans paramètres ni fragment.
    const segments = url.pathname.split('/');
    if (segments.length !== 5 || segments[0] !== '' ||
        segments.slice(1, 5).some(segment => !/^[A-Za-z0-9._~%-]{1,200}$/.test(segment))) {
      throw new Error('Chemin de son ou d’effet TikTok invalide.');
    }
    for (const segment of segments.slice(1, 5)) {
      let decoded;
      try { decoded = decodeURIComponent(segment); } catch { throw new Error('Chemin de son ou d’effet TikTok invalide.'); }
      if (!decoded || /[\/\\\u0000-\u0020\u007f]/.test(decoded)) throw new Error('Chemin de son ou d’effet TikTok invalide.');
    }
    return { id: url.pathname, link: value };
  }

  function parseCollectionSourceUrl(value) {
    if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value || /[\\\u0000-\u0020\u007f]/.test(value)) {
      throw new Error('URL source de collection TikTok invalide.');
    }
    let url;
    try { url = new URL(value); } catch { throw new Error('URL source de collection TikTok invalide.'); }
    if (url.protocol !== 'https:' || url.hostname !== 'www.tiktok.com' || url.username || url.password || url.port ||
        url.search || url.hash || url.href !== value) {
      throw new Error('URL source de collection TikTok non autorisée.');
    }
    const match = /^\/@([A-Za-z0-9._]{1,24})\/collection\/([^/]+)-([0-9]{1,30})$/.exec(url.pathname);
    if (!match) throw new Error('Chemin source de collection TikTok invalide.');
    let slug;
    try { slug = decodeURIComponent(match[2]); } catch { throw new Error('Nom de collection source invalide.'); }
    if (!slug || slug.length > 160 || /[\/\\\u0000-\u001f\u007f]/.test(slug) || encodeURIComponent(slug) !== match[2]) {
      throw new Error('Nom de collection source invalide.');
    }
    return { username: match[1], collectionId: match[3] };
  }

  function parseCollectionVideo(value, expectedId) {
    if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value || /[\\\u0000-\u0020\u007f]/.test(value)) {
      throw new Error('Lien vidéo de collection TikTok invalide.');
    }
    let url;
    try { url = new URL(value); } catch { throw new Error('Lien vidéo de collection TikTok invalide.'); }
    if (url.protocol !== 'https:' || url.hostname !== 'www.tiktok.com' || url.username || url.password || url.port ||
        url.search || url.hash || url.href !== value) {
      throw new Error('Lien vidéo de collection TikTok non autorisé.');
    }
    const match = /^\/@([A-Za-z0-9._]{1,24})\/video\/([0-9]{1,30})$/.exec(url.pathname);
    if (!match || match[2] !== expectedId) throw new Error('Le lien vidéo ne correspond pas à son identifiant numérique.');
    return { id: match[2], link: value };
  }

  function buildTikTokEmbedUrl(videoId) {
    if (typeof videoId !== 'string' || !/^\d{1,30}$/.test(videoId)) throw new Error('Identifiant vidéo TikTok invalide.');
    const url = new URL(`https://www.tiktok.com/player/v1/${videoId}`);
    url.searchParams.set('music_info', '1');
    url.searchParams.set('description', '1');
    url.searchParams.set('autoplay', '0');
    url.searchParams.set('loop', '0');
    url.searchParams.set('controls', '0');
    return url.href;
  }

  function readList(section, listName, label, allowedSectionKeys) {
    const sectionValue = section[sectionName(label)];
    if (!isPlainObject(sectionValue) || !Array.isArray(sectionValue[listName]) ||
        Object.keys(sectionValue).some(key => !allowedSectionKeys.includes(key))) {
      throw new Error(`Structure invalide pour ${label}.`);
    }
    if (sectionValue[listName].length > MAX_ROWS_PER_LIST) throw new Error(`Liste ${label} trop volumineuse.`);
    return sectionValue[listName];
  }

  // Mapping isolé pour garder les noms d’export littéraux et éviter toute interprétation du contenu.
  function sectionName(label) {
    const found = GROUPS.find(group => group.label === label);
    return found ? found.section : label;
  }

  function normalizePayload(payload) {
    if (!hasExactKeys(payload, ['version', 'likesAndFavorites'], ['verifiedCollections']) || payload.version !== 1 || !isPlainObject(payload.likesAndFavorites)) {
      throw new Error('Format TikTok invalide : version 1 et likesAndFavorites sont requis.');
    }
    const source = payload.likesAndFavorites;
    const rows = [];
    const originals = Object.create(null);
    const collections = [];
    const verifiedCollections = [];

    for (const group of GROUPS) {
      const allowed = group.section === 'Favorite Videos' || group.section === 'Like List'
        ? ['App', group.list] : [group.list];
      const list = readList(source, group.list, group.label, allowed);
      originals[group.type] = list.length;
      for (let index = 0; index < list.length; index++) {
        const value = list[index];
        if (!hasExactKeys(value, [group.date, group.link])) throw new Error(`Une entrée de ${group.label} ne passe pas la validation stricte.`);
        const sourceDate = value[group.date];
        if (!safeSourceDate(sourceDate)) throw new Error(`Date d’origine invalide dans ${group.label}.`);
        const parsed = parseTikTokUrl(value[group.link], group.kind);
        rows.push({ type: group.type, id: parsed.id, sourceDate, link: parsed.link, sourceOrder: index });
      }
    }

    const collectionSection = source[COLLECTION_SECTION];
    if (!isPlainObject(collectionSection) || !Array.isArray(collectionSection[COLLECTION_LIST]) ||
        Object.keys(collectionSection).some(key => key !== COLLECTION_LIST) || collectionSection[COLLECTION_LIST].length > 10000) {
      throw new Error('Structure invalide pour les noms de collections TikTok.');
    }
    originals.collection = collectionSection[COLLECTION_LIST].length;
    for (const entry of collectionSection[COLLECTION_LIST]) {
      if (!hasExactKeys(entry, ['Date', 'FavoriteCollection']) || !safeSourceDate(entry.Date) ||
          typeof entry.FavoriteCollection !== 'string' || entry.FavoriteCollection.length > 500 || CONTROL.test(entry.FavoriteCollection)) {
        throw new Error('Un nom de collection TikTok ne passe pas la validation stricte.');
      }
      collections.push({ id: entry.FavoriteCollection, name: entry.FavoriteCollection, sourceDate: entry.Date });
    }
    if (Object.prototype.hasOwnProperty.call(source, 'Collection') &&
        (!isPlainObject(source.Collection) || Object.keys(source.Collection).length !== 0)) {
      throw new Error('Le contenu des collections ne peut pas être importé : seules les listes de noms sont prises en charge.');
    }

    if (Object.prototype.hasOwnProperty.call(payload, 'verifiedCollections')) {
      if (!Array.isArray(payload.verifiedCollections) || payload.verifiedCollections.length > 10000) {
        throw new Error('La liste des collections vérifiées est invalide ou trop volumineuse.');
      }
      const archivedNames = new Set(collections.map(collection => collection.name));
      const seenNames = new Set();
      for (const entry of payload.verifiedCollections) {
        if (!hasExactKeys(entry, ['name', 'sourceUrl', 'expectedCount', 'videos'], ['excludedPhotos']) ||
            typeof entry.name !== 'string' || entry.name.length > 500 || CONTROL.test(entry.name) ||
            !Number.isSafeInteger(entry.expectedCount) || entry.expectedCount < 0 || entry.expectedCount > MAX_ROWS_PER_LIST ||
            !Array.isArray(entry.videos) || entry.videos.length > MAX_ROWS_PER_LIST) {
          throw new Error('Une collection vérifiée ne passe pas la validation stricte.');
        }
        const excludedPhotos = entry.excludedPhotos === undefined ? 0 : entry.excludedPhotos;
        if (!Number.isSafeInteger(excludedPhotos) || excludedPhotos < 0 || excludedPhotos > entry.expectedCount) {
          throw new Error('Le nombre de publications photo exclues est invalide.');
        }
        if (!archivedNames.has(entry.name)) throw new Error('Le nom de collection vérifiée ne correspond à aucun nom de l’archive.');
        if (seenNames.has(entry.name)) throw new Error('Une collection vérifiée apparaît plusieurs fois.');
        if (entry.videos.length > entry.expectedCount) throw new Error('Le nombre de vidéos dépasse le total attendu de la collection.');
        const source = parseCollectionSourceUrl(entry.sourceUrl);
        const type = `collection:${entry.name}`;
        const videoIds = new Set();
        const videos = [];
        for (const video of entry.videos) {
          if (!hasExactKeys(video, ['id', 'link']) || typeof video.id !== 'string' || !/^[0-9]{1,30}$/.test(video.id)) {
            throw new Error('Une vidéo de collection ne passe pas la validation stricte.');
          }
          const parsed = parseCollectionVideo(video.link, video.id);
          if (videoIds.has(parsed.id)) throw new Error('Une vidéo apparaît plusieurs fois dans la même collection.');
          videoIds.add(parsed.id);
          videos.push(parsed);
          rows.push({ type, id: parsed.id, link: parsed.link, sourceDate: '', collectionName: entry.name,
            sourceUrl: entry.sourceUrl, expectedCount: entry.expectedCount, excludedPhotos, sourceOrder: videos.length - 1 });
        }
        seenNames.add(entry.name);
        verifiedCollections.push({ name: entry.name, type, sourceUrl: entry.sourceUrl,
          expectedCount: entry.expectedCount, excludedPhotos, videos, sourceUsername: source.username });
      }
    }

    const stats = Object.create(null);
    for (const group of GROUPS) {
      const seen = new Set();
      let duplicatesInSource = 0;
      for (const row of rows) {
        if (row.type !== group.type) continue;
        if (seen.has(row.id)) duplicatesInSource++;
        else seen.add(row.id);
      }
      stats[group.type] = { originals: originals[group.type], duplicatesInSource };
    }
    const seenCollections = new Set();
    let duplicateCollectionsInSource = 0;
    for (const item of collections) {
      if (seenCollections.has(item.id)) duplicateCollectionsInSource++;
      else seenCollections.add(item.id);
    }
    stats.collection = { originals: originals.collection, duplicatesInSource: duplicateCollectionsInSource };
    stats.verifiedCollections = Object.create(null);
    for (const collection of verifiedCollections) {
      stats.verifiedCollections[collection.name] = { originals: collection.videos.length, duplicatesInSource: 0,
        expectedCount: collection.expectedCount, excludedPhotos: collection.excludedPhotos || 0 };
    }
    return { rows, collections, verifiedCollections, stats };
  }

  function gunzipLimited(compressed, fflate) {
    if (!fflate || typeof fflate.Gunzip !== 'function') throw new Error('La bibliothèque locale de décompression est indisponible.');
    const chunks = [];
    let total = 0;
    let finished = false;
    const limitError = new Error('Le contenu décompressé dépasse la limite autorisée.');
    const gunzip = new fflate.Gunzip((chunk, final) => {
      total += chunk.length;
      if (total > MAX_DECOMPRESSED_BYTES) throw limitError;
      chunks.push(chunk);
      if (final) finished = true;
    });
    try { gunzip.push(compressed, true); }
    catch (error) {
      if (error === limitError) throw limitError;
      throw new Error('Le fichier chiffré ne contient pas un flux gzip valide.');
    }
    if (!finished || total === 0) throw new Error('Le flux gzip est incomplet ou vide.');
    const plain = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { plain.set(chunk, offset); offset += chunk.length; }
    return plain;
  }

  function planIngest(existingItemKeys, existingCollectionIds, normalized) {
    if (!Array.isArray(existingItemKeys) || !Array.isArray(existingCollectionIds) ||
        !normalized || !Array.isArray(normalized.rows) || !Array.isArray(normalized.collections) ||
        !Array.isArray(normalized.verifiedCollections)) {
      throw new Error('Données TikTok à fusionner invalides.');
    }
    const seen = new Set(existingItemKeys);
    const nextOrder = Object.create(null);
    for (const group of GROUPS) nextOrder[group.type] = 0;
    for (const key of seen) if (typeof key !== 'string') throw new Error('Clé locale TikTok invalide.');
    for (const collection of normalized.verifiedCollections) nextOrder[collection.type] = 0;
    for (const key of seen) {
      for (const type of Object.keys(nextOrder)) if (key.startsWith(`${type}${KEY_SEPARATOR}`)) nextOrder[type]++;
    }
    const stats = { groups: Object.create(null), collections: { originals: normalized.stats.collection.originals, added: 0, duplicates: 0 },
      collectionMembers: Object.create(null) };
    for (const group of GROUPS) stats.groups[group.type] = { originals: normalized.stats[group.type].originals, added: 0, duplicates: 0 };
    for (const collection of normalized.verifiedCollections) {
      stats.collectionMembers[collection.name] = { originals: collection.videos.length, added: 0, duplicates: 0,
        expectedCount: collection.expectedCount, excludedPhotos: collection.excludedPhotos || 0 };
    }
    const itemsToAdd = [];
    for (const row of normalized.rows) {
      const isBaseGroup = Object.prototype.hasOwnProperty.call(stats.groups, row.type);
      const verifiedCollection = normalized.verifiedCollections.find(collection => collection.type === row.type);
      if ((!isBaseGroup && !verifiedCollection) || typeof row.id !== 'string') throw new Error('Entrée TikTok fusionnée invalide.');
      const key = `${row.type}${KEY_SEPARATOR}${row.id}`;
      const groupStats = isBaseGroup ? stats.groups[row.type] : stats.collectionMembers[verifiedCollection.name];
      if (seen.has(key)) { groupStats.duplicates++; continue; }
      seen.add(key);
      itemsToAdd.push({ ...row, key, order: nextOrder[row.type]++ });
      groupStats.added++;
    }
    const seenCollections = new Set(existingCollectionIds);
    const collectionsToAdd = [];
    for (const collection of normalized.collections) {
      if (!collection || typeof collection.id !== 'string') throw new Error('Nom de collection fusionné invalide.');
      if (seenCollections.has(collection.id)) { stats.collections.duplicates++; continue; }
      seenCollections.add(collection.id);
      collectionsToAdd.push(collection);
      stats.collections.added++;
    }
    return { itemsToAdd, collectionsToAdd, stats };
  }

  function nextFeedPositionWithinGroup(groupIndex, rowIndex, total) {
    if (!Number.isSafeInteger(groupIndex) || groupIndex < 0 || !Number.isSafeInteger(rowIndex) ||
        rowIndex < 0 || !Number.isSafeInteger(total) || total < 1 || rowIndex >= total) {
      throw new Error('Position du fil invalide.');
    }
    return { groupIndex, rowIndex: rowIndex + 1 < total ? rowIndex + 1 : 0 };
  }

  async function decryptEnvelope(envelope, keyBytes, cryptoObject, fflate) {
    if (!hasExactKeys(envelope, ['version', 'iv', 'ciphertext']) || envelope.version !== 1) {
      throw new Error('Fichier de transfert TikTok invalide.');
    }
    const iv = decodeBase64(envelope.iv, 'Vecteur de chiffrement');
    const ciphertext = decodeBase64(envelope.ciphertext, 'Contenu chiffré');
    if (iv.length !== 12 || ciphertext.length < 16 || ciphertext.length > MAX_TRANSFER_BYTES) {
      throw new Error('Taille du transfert chiffré invalide.');
    }
    if (!cryptoObject || !cryptoObject.subtle) throw new Error('Le déchiffrement local exige un navigateur sécurisé compatible Web Crypto.');
    let decrypted;
    try {
      const key = await cryptoObject.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
      decrypted = new Uint8Array(await cryptoObject.subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, ciphertext));
    } catch { throw new Error('Déchiffrement impossible : clé incorrecte ou fichier altéré.'); }
    const plain = gunzipLimited(decrypted, fflate);
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(plain); }
    catch { throw new Error('Le contenu décompressé n’est pas un JSON UTF-8 valide.'); }
    try { return JSON.parse(text); }
    catch { throw new Error('Le contenu décompressé n’est pas un JSON valide.'); }
  }

  async function readLimitedResponse(response) {
    if (!response.ok) throw new Error('Fichier de transfert introuvable ou inaccessible. Aucune donnée locale n’a été modifiée.');
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_TRANSFER_BYTES) throw new Error('Fichier de transfert trop volumineux. Aucune donnée locale n’a été modifiée.');
    if (!response.body || typeof response.body.getReader !== 'function') {
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_TRANSFER_BYTES) throw new Error('Fichier de transfert trop volumineux. Aucune donnée locale n’a été modifiée.');
      return new Uint8Array(buffer);
    }
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_TRANSFER_BYTES) {
          await reader.cancel();
          throw new Error('Fichier de transfert trop volumineux. Aucune donnée locale n’a été modifiée.');
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock?.(); }
    const data = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
    return data;
  }

  async function fetchEnvelope(uuid, fetchImpl) {
    if (typeof uuid !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(uuid)) throw new Error('Identifiant de transfert invalide.');
    const url = new URL(`/tiktok-transfer/${uuid}.json`, RELAY_ORIGIN);
    if (url.origin !== RELAY_ORIGIN || url.pathname !== `/tiktok-transfer/${uuid}.json` || url.search || url.hash) {
      throw new Error('Adresse du fichier de transfert invalide.');
    }
    let response;
    try {
      response = await fetchImpl(url.href, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' } });
    } catch { throw new Error('Fichier de transfert introuvable ou inaccessible. Aucune donnée locale n’a été modifiée.'); }
    let responseUrl;
    try { responseUrl = new URL(response.url); } catch { throw new Error('Le fichier de transfert a changé d’adresse. Aucune donnée locale n’a été modifiée.'); }
    if (responseUrl.origin !== RELAY_ORIGIN || responseUrl.pathname !== url.pathname || responseUrl.search || responseUrl.hash) {
      throw new Error('Le fichier de transfert a changé d’adresse. Aucune donnée locale n’a été modifiée.');
    }
    const bytes = await readLimitedResponse(response);
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error('Fichier de transfert invalide. Aucune donnée locale n’a été modifiée.'); }
    try { return JSON.parse(text); }
    catch { throw new Error('Fichier de transfert invalide. Aucune donnée locale n’a été modifiée.'); }
  }

  function requestPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Erreur IndexedDB.'));
    });
  }

  function openDatabase(indexedDBObject) {
    return new Promise((resolve, reject) => {
      let request;
      try { request = indexedDBObject.open(DB_NAME, DB_VERSION); }
      catch { reject(new Error('IndexedDB dédiée TikTok est indisponible.')); return; }
      request.onupgradeneeded = event => {
        if (event.oldVersion !== 0) { request.transaction.abort(); return; }
        const db = request.result;
        const items = db.createObjectStore(DB_STORES.items, { keyPath: 'key' });
        items.createIndex('byTypeOrder', ['type', 'order'], { unique: true });
        db.createObjectStore(DB_STORES.collections, { keyPath: 'id' });
      };
      request.onsuccess = () => {
        const db = request.result;
        if (db.version !== DB_VERSION || !db.objectStoreNames.contains(DB_STORES.items) || !db.objectStoreNames.contains(DB_STORES.collections)) {
          db.close(); reject(new Error('Le schéma de la base TikTok existante est inattendu ; aucune donnée n’a été remplacée.')); return;
        }
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(new Error('Impossible d’ouvrir la base dédiée TikTok.'));
      request.onblocked = () => reject(new Error('La base TikTok est bloquée par un autre onglet.'));
    });
  }

  async function openExistingDatabase(indexedDBObject) {
    if (!indexedDBObject || typeof indexedDBObject.databases !== 'function') return null;
    const list = await indexedDBObject.databases();
    if (!list.some(entry => entry.name === DB_NAME)) return null;
    return openDatabase(indexedDBObject);
  }

  function dbTransaction(db, stores, mode) {
    try { return db.transaction(stores, mode); }
    catch { throw new Error('Transaction IndexedDB TikTok indisponible.'); }
  }

  async function ingest(db, normalized) {
    const tx = dbTransaction(db, [DB_STORES.items, DB_STORES.collections], 'readwrite');
    const items = tx.objectStore(DB_STORES.items);
    const collectionStore = tx.objectStore(DB_STORES.collections);
    let result;
    const finished = new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(new Error('Transaction TikTok annulée ; aucune modification partielle conservée.'));
      tx.onabort = () => reject(new Error('Transaction TikTok annulée ; aucune modification partielle conservée.'));
    });
    const existingItemsRequest = items.getAllKeys();
    const existingCollectionsRequest = collectionStore.getAllKeys();
    let ready = 0;
    const prepareAdds = () => {
      if (++ready !== 2) return;
      try {
        const plan = planIngest(existingItemsRequest.result, existingCollectionsRequest.result, normalized);
        result = plan.stats;
        for (const row of plan.itemsToAdd) items.add(row);
        for (const collection of plan.collectionsToAdd) collectionStore.add(collection);
      } catch { try { tx.abort(); } catch {} }
    };
    existingItemsRequest.onerror = () => { try { tx.abort(); } catch {} };
    existingCollectionsRequest.onerror = () => { try { tx.abort(); } catch {} };
    existingItemsRequest.onsuccess = prepareAdds;
    existingCollectionsRequest.onsuccess = prepareAdds;
    await finished;
    return result;
  }

  function splitNormalized(normalized, batchSize = 100) {
    if (!normalized || !Array.isArray(normalized.rows) || !Array.isArray(normalized.collections) ||
        !Array.isArray(normalized.verifiedCollections) || !normalized.stats || !normalized.stats.collection ||
        !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) {
      throw new Error('Découpage TikTok par lots invalide.');
    }
    const totalBatches = Math.max(1, Math.ceil(normalized.rows.length / batchSize));
    const batches = [];
    for (let index = 0; index < totalBatches; index++) {
      const rows = normalized.rows.slice(index * batchSize, (index + 1) * batchSize);
      const verifiedCollections = normalized.verifiedCollections.map(collection => {
        const ids = new Set(rows.filter(row => row.type === collection.type).map(row => row.id));
        return { ...collection, videos: collection.videos.filter(video => ids.has(video.id)) };
      }).filter(collection => collection.videos.length > 0 || normalized.rows.length === 0);
      const stats = { collection: { originals: index === 0 ? normalized.stats.collection.originals : 0, duplicatesInSource: 0 },
        verifiedCollections: Object.create(null) };
      for (const group of GROUPS) {
        stats[group.type] = { originals: rows.filter(row => row.type === group.type).length, duplicatesInSource: 0 };
      }
      for (const collection of verifiedCollections) {
        stats.verifiedCollections[collection.name] = { originals: collection.videos.length, duplicatesInSource: 0,
          expectedCount: collection.expectedCount, excludedPhotos: collection.excludedPhotos || 0 };
      }
      batches.push({ rows, collections: index === 0 ? normalized.collections : [], verifiedCollections, stats });
    }
    return batches;
  }

  async function ingestBatched(db, normalized, batchSize = 100, onProgress) {
    const batches = splitNormalized(normalized, batchSize);
    const result = { groups: Object.create(null), collections: { originals: 0, added: 0, duplicates: 0 },
      collectionMembers: Object.create(null), batchSize, batches: batches.length };
    for (const group of GROUPS) result.groups[group.type] = { originals: 0, added: 0, duplicates: 0 };
    for (const collection of normalized.verifiedCollections) {
      result.collectionMembers[collection.name] = { originals: 0, added: 0, duplicates: 0,
        expectedCount: collection.expectedCount, excludedPhotos: collection.excludedPhotos || 0 };
    }
    let completedRows = 0;
    for (let index = 0; index < batches.length; index++) {
      const part = await ingest(db, batches[index]);
      for (const group of GROUPS) {
        for (const key of ['originals', 'added', 'duplicates']) result.groups[group.type][key] += part.groups[group.type][key];
      }
      for (const key of ['originals', 'added', 'duplicates']) result.collections[key] += part.collections[key];
      for (const [name, stats] of Object.entries(part.collectionMembers)) {
        const target = result.collectionMembers[name];
        for (const key of ['originals', 'added', 'duplicates']) target[key] += stats[key];
      }
      completedRows += batches[index].rows.length;
      if (typeof onProgress === 'function') onProgress({ batch: index + 1, totalBatches: batches.length,
        completedRows, totalRows: normalized.rows.length });
    }
    return result;
  }

  function rangeForType(type, idbKeyRange) {
    return idbKeyRange.bound([type, 0], [type, Number.MAX_SAFE_INTEGER]);
  }

  function countGroup(db, type, idbKeyRange) {
    const tx = dbTransaction(db, [DB_STORES.items], 'readonly');
    return requestPromise(tx.objectStore(DB_STORES.items).index('byTypeOrder').count(rangeForType(type, idbKeyRange)));
  }

  function readPage(db, type, page, pageSize, idbKeyRange) {
    const tx = dbTransaction(db, [DB_STORES.items], 'readonly');
    const index = tx.objectStore(DB_STORES.items).index('byTypeOrder');
    const offset = (page - 1) * pageSize;
    // TikTok entries are add-only and receive a dense per-type order; this indexed seek avoids rescanning prior pages.
    const range = idbKeyRange.bound([type, offset], [type, Number.MAX_SAFE_INTEGER]);
    return new Promise((resolve, reject) => {
      const rows = [];
      const request = index.openCursor(range);
      request.onerror = () => reject(request.error || new Error('Lecture de la base TikTok impossible.'));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || rows.length >= pageSize) { resolve(rows); return; }
        rows.push(cursor.value);
        cursor.continue();
      };
    });
  }

  function readCollections(db) {
    const tx = dbTransaction(db, [DB_STORES.collections], 'readonly');
    return requestPromise(tx.objectStore(DB_STORES.collections).getAll());
  }

  return Object.freeze({
    DB_NAME, DB_VERSION, MAX_TRANSFER_BYTES, MAX_DECOMPRESSED_BYTES, MAX_ROWS_PER_LIST,
    GROUPS, COLLECTION_SECTION, COLLECTION_LIST,
    decodeBase64, parseTransferFragment, scrubTransferFragment, processHashTransfer, parseTikTokUrl, parseCollectionSourceUrl, parseCollectionVideo, buildTikTokEmbedUrl, normalizePayload, planIngest, nextFeedPositionWithinGroup, decryptEnvelope,
    fetchEnvelope, openDatabase, openExistingDatabase, ingest, splitNormalized, ingestBatched, countGroup, readPage, readCollections,
  });
});

(function () {
  'use strict';
  if (typeof document === 'undefined' || !document.getElementById) return;
  const api = globalThis.TikTokArchiveApp;
  if (!api) return;
  const $ = selector => document.querySelector(selector);
  const status = $('#ttStatus');
  const details = $('#ttDetails');
  const importPanel = $('#ttImportSummary');
  const groupsRoot = $('#ttGroups');
  const collectionRoot = $('#ttCollections');
  const libraryTabs = $('#ttLibraryTabs');
  const PAGE_SIZE = 100;
  const currentPages = Object.create(null);
  const displayError = message => { status.textContent = message; status.className = 'status error'; };
  const displayOk = message => { status.textContent = message; status.className = 'status ok'; };
  const playerHandlers = new WeakMap();
  let activePlayerCleanup = null;
  let videoFeedGroups = [];
  let continuousFeed = null;
  let feedSequence = 0;
  let preferredMuted = true;
  let selectedGroup = 'video-like';

  function stopContinuousFeed() {
    feedSequence++;
    continuousFeed = null;
  }

  function startContinuousFeed(groupType, rowIndex) {
    const groupIndex = videoFeedGroups.findIndex(entry => entry.group.type === groupType);
    if (groupIndex < 0) { stopContinuousFeed(); return null; }
    const entry = videoFeedGroups[groupIndex];
    const token = ++feedSequence;
    continuousFeed = {
      token, groupIndex,
      rowIndex: ((Math.trunc(rowIndex) % entry.total) + entry.total) % entry.total,
      advancing: false,
    };
    return token;
  }

  async function advanceContinuousFeed(token) {
    const feed = continuousFeed;
    if (!feed || feed.token !== token || feed.advancing) return;
    feed.advancing = true;
    try {
      const current = videoFeedGroups[feed.groupIndex];
      const position = api.nextFeedPositionWithinGroup(feed.groupIndex, feed.rowIndex, current.total);
      const next = videoFeedGroups[position.groupIndex];
      feed.groupIndex = position.groupIndex;
      feed.rowIndex = position.rowIndex;
      const rowIndex = position.rowIndex;
      const targetPage = Math.floor(rowIndex / next.pageSize) + 1;
      if (currentPages[next.group.type] !== targetPage) {
        currentPages[next.group.type] = targetPage;
        await refreshGroup(next.group, next.section, { preserveFeed: true });
      }
      if (continuousFeed !== feed) return;
      const item = next.section._elements.list.children[rowIndex % next.pageSize];
      if (!item || typeof item._startPlayback !== 'function') throw new Error('Vidéo suivante indisponible.');
      item._startPlayback(true);
    } catch {
      if (continuousFeed === feed) stopContinuousFeed();
    } finally {
      if (continuousFeed === feed) feed.advancing = false;
    }
  }

  window.addEventListener('message', event => {
    if (event.origin !== 'https://www.tiktok.com' || !event.source || !event.data ||
        event.data['x-tiktok-player'] !== true) return;
    const handler = playerHandlers.get(event.source);
    if (handler) handler(event.data);
  });

  function formatDate(value) {
    if (value === '') return 'Date d’origine non renseignée';
    return `Date d’origine : ${String(value)}`;
  }

  function buildGroupCard(group, targetRoot = groupsRoot) {
    const section = document.createElement('section');
    section.className = 'group-card';
    section.dataset.group = group.type;
    section._group = group;
    const heading = document.createElement('h2'); heading.textContent = group.label;
    const total = document.createElement('p'); total.className = 'group-total'; total.textContent = 'Chargement…';
    const list = document.createElement('ol'); list.className = 'item-list'; list.setAttribute('aria-label', group.label);
    if (group.kind === 'video') list.classList.add('video-feed');
    const controls = document.createElement('div'); controls.className = 'pagination';
    const prev = document.createElement('button'); prev.type = 'button'; prev.textContent = 'Précédent';
    const pageText = document.createElement('span'); pageText.setAttribute('aria-live', 'polite'); pageText.textContent = 'Page 1';
    const next = document.createElement('button'); next.type = 'button'; next.textContent = 'Suivant';
    controls.append(prev, pageText, next); section.append(heading, total, list, controls); targetRoot.append(section);
    currentPages[group.type] = 1;
    prev.addEventListener('click', () => { if (currentPages[group.type] > 1) { stopContinuousFeed(); currentPages[group.type]--; refreshGroup(group, section); } });
    next.addEventListener('click', () => { stopContinuousFeed(); currentPages[group.type]++; refreshGroup(group, section); });
    section._elements = { total, list, prev, next, pageText };
    return section;
  }

  function addVideoRow(list, row, group, section, absoluteIndex) {
    const item = document.createElement('li');
    item.dataset.feedIndex = String(absoluteIndex);
    const card = document.createElement('article'); card.className = 'tiktok-video-card';
    const meta = document.createElement('div'); meta.className = 'tiktok-video-meta';
    const label = document.createElement('span'); label.className = 'tiktok-video-label'; label.textContent = group.label;
    const date = document.createElement('span'); date.className = 'source-date'; date.textContent = formatDate(row.sourceDate);
    meta.append(label, date);
    const stage = document.createElement('div'); stage.className = 'tiktok-player-stage';
    const placeholder = document.createElement('div'); placeholder.className = 'tiktok-embed-placeholder';
    const instruction = document.createElement('p'); instruction.textContent = 'Appuie sur Lecture pour charger cette vidéo dans la vidéothèque.';
    placeholder.append(instruction); stage.append(placeholder);
    const controls = document.createElement('div'); controls.className = 'tiktok-player-controls';
    const toolbar = document.createElement('div'); toolbar.className = 'tiktok-controls-toolbar';
    const play = document.createElement('button'); play.type = 'button'; play.textContent = 'Lecture';
    play.setAttribute('aria-label', `Lecture — ${group.label}`);
    const centralPlay = document.createElement('button'); centralPlay.type = 'button'; centralPlay.className = 'tiktok-central-play';
    centralPlay.textContent = '▶'; centralPlay.setAttribute('aria-label', `Démarrer la vidéo — ${group.label}`);
    centralPlay.addEventListener('click', () => play.click()); placeholder.prepend(centralPlay);
    const mute = document.createElement('button'); mute.type = 'button'; mute.textContent = 'Couper le son';
    mute.setAttribute('aria-label', 'Couper le son'); mute.disabled = true;
    const fullscreen = document.createElement('button'); fullscreen.type = 'button'; fullscreen.textContent = 'Plein écran';
    fullscreen.setAttribute('aria-label', 'Plein écran'); fullscreen.disabled = typeof stage.requestFullscreen !== 'function';
    const reload = document.createElement('button'); reload.type = 'button'; reload.textContent = 'Recharger la vidéo'; reload.hidden = true;
    const seek = document.createElement('input'); seek.type = 'range'; seek.className = 'tiktok-player-seek';
    seek.min = '0'; seek.max = '1000'; seek.step = '1'; seek.value = '0'; seek.disabled = true;
    seek.setAttribute('aria-label', 'Position dans la vidéo');
    const timeLabel = document.createElement('span'); timeLabel.className = 'tiktok-player-time'; timeLabel.textContent = '0:00 / 0:00';
    const playerStatus = document.createElement('p'); playerStatus.className = 'tiktok-player-status';
    playerStatus.setAttribute('role', 'status'); playerStatus.setAttribute('aria-live', 'polite');
    toolbar.append(play, mute, fullscreen, reload);
    controls.append(toolbar, seek, timeLabel, playerStatus);
    let frame = null;
    let playing = false;
    let wantPlay = false;
    let timer = null;
    let playerReady = false;
    let duration = 0;
    let currentTime = 0;
    let muted = false;
    let scrubbing = false;

    const send = (type, value) => {
      if (!frame || !frame.contentWindow) return;
      const message = { 'x-tiktok-player': true, type };
      if (value !== undefined) message.value = value;
      frame.contentWindow.postMessage(message, 'https://www.tiktok.com');
    };
    const updatePlay = () => {
      play.textContent = playing ? 'Pause' : 'Lecture';
      play.setAttribute('aria-label', `${playing ? 'Pause' : 'Lecture'} — ${group.label}`);
    };
    const updateMute = () => {
      mute.textContent = muted ? 'Activer le son' : 'Couper le son';
      mute.setAttribute('aria-label', mute.textContent);
    };
    const updateControls = () => {
      play.disabled = !!frame && !playerReady;
      mute.disabled = !frame || !playerReady;
      seek.disabled = !frame || !playerReady || duration <= 0;
      fullscreen.disabled = !frame || typeof stage.requestFullscreen !== 'function';
    };
    const formatTime = seconds => {
      const total = Math.max(0, Math.floor(seconds));
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor((total % 3600) / 60);
      const remainder = total % 60;
      return hours > 0
        ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
        : `${minutes}:${String(remainder).padStart(2, '0')}`;
    };
    const updateTimeLabel = () => { timeLabel.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`; };
    const updateProgress = (time, length) => {
      if (!Number.isFinite(time) || !Number.isFinite(length) || length <= 0 || time < 0) return;
      duration = length;
      currentTime = Math.min(time, length);
      if (!scrubbing) seek.value = String(Math.round((currentTime / duration) * 1000));
      updateTimeLabel(); updateControls();
    };
    const unload = (message = 'Lecteur arrêté : un seul lecteur TikTok est conservé à la fois.') => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (frame && frame.contentWindow) playerHandlers.delete(frame.contentWindow);
      if (frame) { frame.remove(); frame = null; }
      playing = false; wantPlay = false; playerReady = false; duration = 0; currentTime = 0; muted = preferredMuted; scrubbing = false;
      seek.value = '0'; updateTimeLabel(); updatePlay(); updateMute(); updateControls(); reload.hidden = true;
      stage.replaceChildren(placeholder);
      playerStatus.textContent = message;
      if (activePlayerCleanup === unload) activePlayerCleanup = null;
    };
    const load = () => {
      if (activePlayerCleanup) activePlayerCleanup();
      activePlayerCleanup = unload;
      playing = false; wantPlay = true; playerReady = false; duration = 0; currentTime = 0; muted = preferredMuted; scrubbing = false;
      seek.value = '0'; updateTimeLabel(); updatePlay(); updateMute(); updateControls(); reload.hidden = true;
      playerStatus.textContent = 'Chargement de la vidéo…';
      frame = document.createElement('iframe');
      play.disabled = true;
      frame.title = `Lecteur TikTok — ${group.label}`;
      frame.referrerPolicy = 'origin';
      frame.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      frame.setAttribute('inert', '');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.src = api.buildTikTokEmbedUrl(row.id);
      stage.replaceChildren(frame);
      const loadedFrame = frame;
      playerHandlers.set(frame.contentWindow, data => {
        if (frame !== loadedFrame || !frame.isConnected) return;
        if (data.type === 'onPlayerReady') {
          playerReady = true; updateControls(); updateMute();
          if (wantPlay) { send(preferredMuted ? 'mute' : 'unMute'); send('play'); }
        }
        if (data.type === 'onStateChange' && data.value === 1) {
          clearTimeout(timer); playing = true; wantPlay = false; reload.hidden = true;
          playerStatus.textContent = 'Lecture en cours dans la vidéothèque — enchaînement activé.'; updatePlay();
        } else if (data.type === 'onStateChange' && data.value === 2) {
          playing = false; wantPlay = false; playerStatus.textContent = 'Vidéo en pause.'; updatePlay();
        } else if (data.type === 'onStateChange' && data.value === 3) {
          playing = false; playerStatus.textContent = 'Mise en mémoire tampon…'; updatePlay();
        } else if (data.type === 'onStateChange' && data.value === 0) {
          clearTimeout(timer); playing = false; wantPlay = false; updatePlay();
          if (continuousFeed && videoFeedGroups[continuousFeed.groupIndex]?.group.type === group.type && continuousFeed.rowIndex === absoluteIndex) {
            playerStatus.textContent = 'Vidéo terminée — lancement automatique de la suivante…';
            void advanceContinuousFeed(continuousFeed.token);
          } else playerStatus.textContent = 'Vidéo terminée.';
        } else if (data.type === 'onCurrentTime' && data.value && typeof data.value === 'object') {
          updateProgress(data.value.currentTime, data.value.duration);
        } else if (data.type === 'onMute' && typeof data.value === 'boolean') {
          muted = data.value; preferredMuted = muted; updateMute();
        } else if (data.type === 'onPlayerError') {
          clearTimeout(timer); playing = false; wantPlay = false;
          const code = data.value && data.value.errorCode;
          if (code === 3002) {
            playerReady = true; reload.hidden = true; updateControls();
            playerStatus.textContent = 'Le navigateur a bloqué la lecture. Appuie sur Lecture pour reprendre.';
          } else {
            stopContinuousFeed();
            playerReady = false; reload.hidden = false; updateControls();
            playerStatus.textContent = code === 2005
              ? 'TikTok limite temporairement les lectures. Le fil s’arrête sans nouvel essai automatique.'
              : 'TikTok ne peut pas lire cette vidéo. Tu peux réessayer manuellement.';
          }
          updatePlay();
        }
      });
      timer = setTimeout(() => {
        if (frame === loadedFrame && frame.isConnected && !playing) {
          reload.hidden = false;
          playerStatus.textContent = 'Si la lecture ne démarre pas, appuie sur Lecture ou recharge la vidéo.';
        }
      }, 12000);
    };
    seek.addEventListener('input', () => {
      if (duration <= 0) return;
      scrubbing = true;
      currentTime = (Number(seek.value) / 1000) * duration;
      updateTimeLabel();
    });
    seek.addEventListener('change', () => {
      if (duration <= 0 || !playerReady) return;
      currentTime = (Number(seek.value) / 1000) * duration;
      send('seekTo', currentTime);
      scrubbing = false; updateTimeLabel();
    });
    mute.addEventListener('click', () => {
      if (playerReady) send(muted ? 'unMute' : 'mute');
    });
    fullscreen.addEventListener('click', async () => {
      try { await stage.requestFullscreen(); }
      catch { playerStatus.textContent = 'Le plein écran n’est pas disponible sur cet appareil.'; }
    });
    play.addEventListener('click', () => {
      if (!frame) { item._startPlayback(false); return; }
      if (!playerReady) { wantPlay = !wantPlay; return; }
      wantPlay = !playing;
      send(playing ? 'pause' : 'play');
    });
    item._startPlayback = fromFeed => {
      if (!fromFeed) startContinuousFeed(group.type, absoluteIndex);
      load();
      stage.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    reload.addEventListener('click', () => item._startPlayback(false));
    card.append(meta, stage, controls); item.append(card); list.append(item);
  }

  async function refreshGroup(group, section, options = {}) {
    const elements = section._elements;
    const page = currentPages[group.type];
    if (!options.preserveFeed) stopContinuousFeed();
    try {
      const total = await api.countGroup(window.__ttDb, group.type, IDBKeyRange);
      const pageSize = group.kind === 'video' ? 10 : PAGE_SIZE;
      section._total = total; section._pageSize = pageSize;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      if (page > pages) currentPages[group.type] = pages;
      const effectivePage = currentPages[group.type];
      const rows = await api.readPage(window.__ttDb, group.type, effectivePage, pageSize, IDBKeyRange);
      if (group.isCollection) {
        const expected = rows.length ? rows[0].expectedCount : 0;
        const missing = Math.max(0, expected - total);
        const excludedPhotos = rows.length ? rows[0].excludedPhotos || 0 : 0;
        const missingLabel = missing === 1 ? 'élément non importé' : 'éléments non importés';
        const photoNote = excludedPhotos ? ` ; ${excludedPhotos.toLocaleString('fr-FR')} photos exclues` : '';
        elements.total.textContent = `${total.toLocaleString('fr-FR')} vidéo${total > 1 ? 's vérifiées' : ' vérifiée'} — ${missing.toLocaleString('fr-FR')} ${missingLabel} sur ${expected.toLocaleString('fr-FR')} annoncés${photoNote}.`;
      } else {
        elements.total.textContent = `${total.toLocaleString('fr-FR')} entrée${total > 1 ? 's' : ''}`;
      }
      elements.pageText.textContent = `Page ${effectivePage} sur ${pages}`;
      elements.prev.disabled = effectivePage <= 1;
      elements.next.disabled = effectivePage >= pages;
      if (activePlayerCleanup) activePlayerCleanup('Lecture arrêtée, car la liste a changé.');
      elements.list.replaceChildren();
      for (let index = 0; index < rows.length; index++) addVideoRow(elements.list, rows[index], group, section, (effectivePage - 1) * pageSize + index);
    } catch { elements.total.textContent = 'Lecture indisponible'; }
  }

  function showImportSummary(result) {
    importPanel.replaceChildren();
    const intro = document.createElement('p');
    const originals = Object.values(result.groups).reduce((sum, item) => sum + item.originals, 0) + result.collections.originals;
    const duplicates = Object.values(result.groups).reduce((sum, item) => sum + item.duplicates, 0) + result.collections.duplicates;
    intro.textContent = `Import terminé en ${result.batches} lots de 100 au maximum : ${originals.toLocaleString('fr-FR')} entrées d’origine examinées, ${duplicates.toLocaleString('fr-FR')} doublon${duplicates > 1 ? 's' : ''} ignoré${duplicates > 1 ? 's' : ''}. Les doublons déjà présents n’ont pas été remplacés.`;
    importPanel.append(intro);
    for (const group of api.GROUPS) {
      const item = result.groups[group.type];
      const line = document.createElement('p');
      line.textContent = `${group.label} — originales : ${item.originals.toLocaleString('fr-FR')} ; ajoutées : ${item.added.toLocaleString('fr-FR')} ; doublons ignorés : ${item.duplicates.toLocaleString('fr-FR')}.`;
      importPanel.append(line);
    }
    const collectionLine = document.createElement('p');
    collectionLine.textContent = `Noms de collections — originaux : ${result.collections.originals.toLocaleString('fr-FR')} ; ajoutés : ${result.collections.added.toLocaleString('fr-FR')} ; doublons ignorés : ${result.collections.duplicates.toLocaleString('fr-FR')}.`;
    importPanel.append(collectionLine);
    for (const [name, item] of Object.entries(result.collectionMembers || {})) {
      const line = document.createElement('p');
      const missing = Math.max(0, item.expectedCount - item.originals);
      const missingLabel = missing === 1 ? 'élément non importé' : 'éléments non importés';
      const photoNote = item.excludedPhotos ? ` ; ${item.excludedPhotos.toLocaleString('fr-FR')} photos exclues` : '';
      line.textContent = `${name} — vidéos vérifiées : ${item.originals.toLocaleString('fr-FR')} ; ${missing.toLocaleString('fr-FR')} ${missingLabel} sur ${item.expectedCount.toLocaleString('fr-FR')} annoncés${photoNote} ; ajoutées : ${item.added.toLocaleString('fr-FR')} ; doublons ignorés : ${item.duplicates.toLocaleString('fr-FR')}.`;
      importPanel.append(line);
    }
    importPanel.hidden = false;
  }

  async function renderCollections(collections) {
    collectionRoot.replaceChildren();
    if (!collections.length) {
      const none = document.createElement('p'); none.textContent = 'Aucun nom de collection fourni dans l’archive.'; collectionRoot.append(none); return;
    }
    const list = document.createElement('ul'); list.className = 'collection-list';
    const verifiedSections = [];
    for (const collection of collections) {
      const item = document.createElement('li');
      item.dataset.collectionType = `collection:${collection.name}`;
      const name = document.createElement('strong'); name.textContent = collection.name;
      const note = document.createElement('span'); note.textContent = 'Contenu non fourni dans l’archive';
      item.append(name, note); list.append(item);
      const group = { type: `collection:${collection.name}`, label: collection.name, kind: 'video', isCollection: true };
      try {
        const [count, firstPage] = await Promise.all([
          api.countGroup(window.__ttDb, group.type, IDBKeyRange),
          api.readPage(window.__ttDb, group.type, 1, 1, IDBKeyRange),
        ]);
        if (count > 0) {
          item.dataset.hasMembers = 'true';
          const expected = firstPage[0]?.expectedCount || 0;
          const missing = Math.max(0, expected - count);
          const excludedPhotos = firstPage[0]?.excludedPhotos || 0;
          const missingLabel = missing === 1 ? 'élément non importé' : 'éléments non importés';
          const photoNote = excludedPhotos ? ` ; ${excludedPhotos.toLocaleString('fr-FR')} photos exclues` : '';
          const section = buildGroupCard(group, collectionRoot);
          verifiedSections.push([group, section]);
          item.querySelector('span').textContent = `${count.toLocaleString('fr-FR')} vidéo${count > 1 ? 's vérifiées' : ' vérifiée'} — ${missing.toLocaleString('fr-FR')} ${missingLabel} sur ${expected.toLocaleString('fr-FR')} annoncés${photoNote}`;
        }
      } catch {}
    }
    collectionRoot.prepend(list);
    await Promise.all(verifiedSections.map(([group, section]) => refreshGroup(group, section)));
  }

  function selectLibraryGroup(type) {
    if (type !== selectedGroup) {
      stopContinuousFeed();
      if (activePlayerCleanup) activePlayerCleanup('Lecture arrêtée : une autre rubrique a été choisie.');
    }
    selectedGroup = type;
    const isCollection = type.startsWith('collection:');
    groupsRoot.hidden = isCollection;
    collectionRoot.hidden = !isCollection;
    for (const section of groupsRoot.querySelectorAll('.group-card')) section.hidden = section.dataset.group !== type;
    for (const section of collectionRoot.querySelectorAll('.group-card')) section.hidden = section.dataset.group !== type;
    for (const item of collectionRoot.querySelectorAll('.collection-list li')) {
      item.hidden = item.dataset.collectionType !== type || item.dataset.hasMembers === 'true';
    }
    const collectionList = collectionRoot.querySelector('.collection-list');
    if (collectionList) collectionList.hidden = ![...collectionList.children].some(item => !item.hidden);
    for (const button of libraryTabs.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.group === type));
    }
  }

  function renderLibraryTabs(collections) {
    libraryTabs.replaceChildren();
    const choices = [...api.GROUPS.map(({ type, label }) => ({ type, label })),
      ...collections.map(collection => ({ type: `collection:${collection.name}`, label: collection.name }))];
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.group = choice.type; button.textContent = choice.label;
      button.addEventListener('click', () => selectLibraryGroup(choice.type));
      libraryTabs.append(button);
    }
    selectLibraryGroup(choices.some(choice => choice.type === selectedGroup) ? selectedGroup : choices[0].type);
  }

  async function prepareVideoFeed() {
    videoFeedGroups = [];
    const sections = [...groupsRoot.querySelectorAll('.group-card'), ...collectionRoot.querySelectorAll('.group-card')];
    for (const section of sections) {
      const group = section._group;
      if (!group || group.kind !== 'video') continue;
      const total = await api.countGroup(window.__ttDb, group.type, IDBKeyRange);
      if (total > 0) videoFeedGroups.push({ group, section, total, pageSize: 10 });
    }
  }

  async function renderDatabase(db) {
    window.__ttDb = db;
    stopContinuousFeed();
    for (const group of api.GROUPS) currentPages[group.type] = 1;
    groupsRoot.replaceChildren();
    const sections = new Map();
    for (const group of api.GROUPS) sections.set(group.type, buildGroupCard(group));
    await Promise.all(api.GROUPS.map(group => refreshGroup(group, sections.get(group.type))));
    const collections = await api.readCollections(db);
    await renderCollections(collections);
    renderLibraryTabs(collections);
    $('#ttLibrary').hidden = false;
    document.documentElement.classList.add('tt-has-library');
    await prepareVideoFeed();
  }

  function readBootstrapTransfer() {
    const boot = window.__ttBoot;
    window.__ttBoot = null;
    if (!boot || boot.error) throw new Error('Le code du lien n’a pas pu être retiré de la barre d’adresse. Aucun transfert n’a été lancé.');
    if (boot.values.length !== 1) {
      if (boot.values.length > 1) return { invalid: 'Lien ambigu : un seul code de transfert est autorisé. Aucun import n’a été lancé.' };
      return { transfer: null };
    }
    try { return { transfer: api.parseTransferFragment(boot.values[0]) }; }
    catch (error) { return { invalid: error.message }; }
  }

  let busy = false;
  async function importWithTransfer(transfer) {
    if (busy) return;
    busy = true;
    $('#ttPasteSubmit').disabled = true;
    status.textContent = 'Récupération du fichier chiffré…';
    details.textContent = 'La clé reste dans la mémoire de cette page pendant le déchiffrement local.';
    let validated;
    try {
      const envelope = await api.fetchEnvelope(transfer.uuid, window.fetch.bind(window));
      const payload = await api.decryptEnvelope(envelope, transfer.key, window.crypto, window.fflate);
      validated = api.normalizePayload(payload);
    } catch (error) {
      displayError(error.message || 'Transfert invalide. Aucune donnée locale n’a été modifiée.');
      busy = false; $('#ttPasteSubmit').disabled = false; return;
    }

    let db;
    let committedRows = 0;
    try {
      db = await api.openDatabase(window.indexedDB);
      const result = await api.ingestBatched(db, validated, 100, progress => {
        committedRows = progress.completedRows;
        status.textContent = `Import par lots de 100 : lot ${progress.batch} sur ${progress.totalBatches}.`;
        details.textContent = `${progress.completedRows.toLocaleString('fr-FR')} entrée${progress.completedRows > 1 ? 's' : ''} validée${progress.completedRows > 1 ? 's' : ''} sur ${progress.totalRows.toLocaleString('fr-FR')} dans la bibliothèque locale de cet appareil.`;
      });
      showImportSummary(result);
      displayOk('Archive TikTok validée et ajoutée à la base TikTok séparée de cet appareil.');
      await renderDatabase(db);
    } catch (error) {
      const resumeNote = committedRows
        ? ` ${committedRows.toLocaleString('fr-FR')} entrées des lots terminés restent enregistrées. Rouvre le même lien pour reprendre ; les doublons seront ignorés.`
        : ' Aucun lot terminé n’a été confirmé.';
      displayError(`${error.message || 'Import interrompu.'}${resumeNote}`);
      if (db) {
        try { await renderDatabase(db); } catch {}
        db.close();
      }
    }
    busy = false;
    $('#ttPasteSubmit').disabled = false;
  }

  async function showExistingLibrary() {
    try {
      const db = await api.openExistingDatabase(window.indexedDB);
      if (!db) {
        displayError('Aucun code de lien reçu et aucune bibliothèque TikTok existante sur cet appareil. Collez le code UUID.clé ci-dessus ou ouvrez le lien complet.');
        return;
      }
      details.textContent = 'Consultation en lecture seule de la base TikTok locale ; aucun import ni aucune écriture n’a été lancé.';
      displayOk('Bibliothèque TikTok locale ouverte en lecture seule.');
      await renderDatabase(db);
    } catch {
      displayError('Impossible d’ouvrir la bibliothèque TikTok existante en lecture seule. Aucun import n’a été lancé.');
    }
  }

  $('#ttPasteForm').addEventListener('submit', event => {
    event.preventDefault();
    const input = $('#ttPasteCode');
    const value = input.value.trim();
    input.value = '';
    let transfer;
    try { transfer = api.parseTransferFragment(value); }
    catch (error) { displayError(error.message); return; }
    importWithTransfer(transfer);
  });

  window.addEventListener('hashchange', () => {
    const result = api.processHashTransfer(location, history, () => busy, importWithTransfer);
    if (result === 'scrub-error') {
      displayError('Le code du lien n’a pas pu être retiré de la barre d’adresse. Aucun transfert n’a été lancé.');
      return;
    }
    if (result === 'ambiguous') {
      displayError('Lien ambigu : un seul code de transfert est autorisé. Aucun import n’a été lancé.');
      return;
    }
    if (result === 'invalid') displayError('Lien de transfert invalide. Aucun import n’a été lancé.');
  });

  let bootstrap = null;
  let bootError = false;
  try { bootstrap = readBootstrapTransfer(); }
  catch (error) { bootError = true; displayError(error.message); }
  if (!bootError && bootstrap.transfer) {
    $('#ttPasteForm').hidden = true;
    importWithTransfer(bootstrap.transfer);
  } else if (!bootError && bootstrap.invalid) {
    displayError(`${bootstrap.invalid} Vous pouvez coller le code complet ci-dessus.`);
  } else if (!bootError) {
    showExistingLibrary();
  } else {
    $('#ttPasteForm').hidden = true;
  }
})();
