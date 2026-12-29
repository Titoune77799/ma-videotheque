'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto').webcrypto;
const fflate = require('../fflate.min.js');
const app = require('../tiktok-app.js');

const videoUrl = id => `https://www.tiktokv.com/share/video/${id}/`;
const resourceUrl = id => `https://m.tiktok.com/a/b/c/${id}`;
const samplePayload = (overrides = {}) => ({
  version: 1,
  likesAndFavorites: {
    'Like List': { ItemFavoriteList: [{ date: '2024-01-02', link: videoUrl('1001') }] },
    'Favorite Videos': { FavoriteVideoList: [{ Date: '2024-01-03', Link: videoUrl('2002') }] },
    'Favorite Sounds': { FavoriteSoundList: [{ Date: '2024-01-04', Link: resourceUrl('sound-1') }] },
    'Favorite Effects': { FavoriteEffectsList: [{ Date: '2024-01-05', EffectLink: resourceUrl('effect-1') }] },
    'Favorite Collection': { FavoriteCollectionList: [{ Date: '2024-01-06', FavoriteCollection: 'Collection <literal> & name' }] },
    Collection: {},
    ...overrides,
  },
});

const localKey = (type, id) => `${type}\\u0000${id}`;

const sampleVerifiedCollection = (overrides = {}) => ({
  name: 'Collection <literal> & name',
  sourceUrl: 'https://www.tiktok.com/@synthetic_owner/collection/sample%20set-123456789',
  expectedCount: 3,
  videos: [{ id: '2002', link: 'https://www.tiktok.com/@synthetic_creator/video/2002' }],
  ...overrides,
});

test('normalise les quatre listes depuis la forme exportée et conserve dates, événement et noms littéraux', () => {
  const value = samplePayload();
  const normalized = app.normalizePayload(value);
  assert.deepEqual(normalized.rows.map(row => row.type), ['video-like', 'video-favorite', 'sound-favorite', 'effect-favorite']);
  assert.equal(normalized.rows[0].sourceDate, '2024-01-02');
  assert.equal(normalized.rows[0].link, videoUrl('1001'));
  assert.deepEqual(normalized.collections, [{ id: 'Collection <literal> & name', name: 'Collection <literal> & name', sourceDate: '2024-01-06' }]);
  assert.equal(normalized.stats['video-like'].originals, 1);
});

test('valide le schéma entier et refuse données incomplètes ou champs inconnus avant toute ingestion', () => {
  assert.throws(() => app.normalizePayload({ version: 2, likesAndFavorites: {} }), /Format TikTok invalide/);
  assert.throws(() => app.normalizePayload({ version: 1, likesAndFavorites: { ...samplePayload().likesAndFavorites, 'Like List': {} } }), /J’aime vidéo/);
  const badRow = samplePayload();
  badRow.likesAndFavorites['Favorite Effects'].FavoriteEffectsList[0].extra = 'not allowed';
  assert.throws(() => app.normalizePayload(badRow), /validation stricte/);
  const missingCollectionNames = samplePayload();
  delete missingCollectionNames.likesAndFavorites['Favorite Collection'];
  assert.throws(() => app.normalizePayload(missingCollectionNames), /noms de collections/);
  const unexpectedContents = samplePayload({ Collection: { Content: [] } });
  assert.throws(() => app.normalizePayload(unexpectedContents), /contenu des collections/);
});

test('valide strictement les collections vérifiées facultatives et lie chaque membre à un nom exact de l’archive', () => {
  const payload = samplePayload();
  payload.verifiedCollections = [sampleVerifiedCollection()];
  const normalized = app.normalizePayload(payload);
  const type = 'collection:Collection <literal> & name';
  assert.deepEqual(normalized.verifiedCollections.map(collection => collection.name), ['Collection <literal> & name']);
  assert.deepEqual(normalized.rows.filter(row => row.type === type).map(row => [row.id, row.link, row.expectedCount]), [
    ['2002', 'https://www.tiktok.com/@synthetic_creator/video/2002', 3],
  ]);
  assert.equal(app.parseCollectionSourceUrl(sampleVerifiedCollection().sourceUrl).collectionId, '123456789');
  assert.equal(app.parseCollectionVideo('https://www.tiktok.com/@synthetic_creator/video/2002', '2002').id, '2002');

  const bad = invalid => {
    const value = samplePayload();
    value.verifiedCollections = [invalid];
    assert.throws(() => app.normalizePayload(value));
  };
  bad(sampleVerifiedCollection({ name: 'not in archive' }));
  bad({ ...sampleVerifiedCollection(), extra: true });
  bad(sampleVerifiedCollection({ expectedCount: 0 }));
  bad(sampleVerifiedCollection({ sourceUrl: 'https://www.tiktok.com.evil.example/@synthetic_owner/collection/sample%20set-123456789' }));
  bad(sampleVerifiedCollection({ sourceUrl: 'https://www.tiktok.com/@synthetic_owner/collection/sample%2fset-123456789' }));
  bad(sampleVerifiedCollection({ videos: [{ id: '2002', link: 'https://www.tiktok.com/@synthetic_creator/video/9999' }] }));
  bad(sampleVerifiedCollection({ videos: [{ id: '2002', link: 'https://www.tiktok.com/@synthetic_creator/video/2002?redirect=x' }] }));
  bad(sampleVerifiedCollection({ videos: [{ id: '2002', link: 'https://www.tiktok.com/@synthetic_creator/video/2002', extra: 1 }] }));
  bad(sampleVerifiedCollection({ videos: [
    { id: '2002', link: 'https://www.tiktok.com/@synthetic_creator/video/2002' },
    { id: '2002', link: 'https://www.tiktok.com/@another_creator/video/2002' },
  ] }));
  const unknownTopLevel = samplePayload();
  unknownTopLevel.extra = true;
  assert.throws(() => app.normalizePayload(unknownTopLevel), /Format TikTok invalide/);
});

test('les URLs vidéo exigent le bon hôte et le chemin /share/video/ numérique exact', () => {
  assert.equal(app.parseTikTokUrl(videoUrl('123456'), 'video').id, '123456');
  for (const url of [
    'https://tiktokv.com/share/video/123456/',
    'https://www.tiktokv.com.evil.example/share/video/123456/',
    'https://evil.example/share/video/123456/',
    'http://www.tiktokv.com/share/video/123456/',
    'https://www.tiktokv.com/share/video/abc/',
    'https://www.tiktokv.com/share/video/123456',
    'https://www.tiktokv.com:443/share/video/123456/',
    'https://user@www.tiktokv.com/share/video/123456/',
    'https://www.tiktokv.com/share/video/123456/?next=https://evil.example/',
    'https://www.tiktokv.com/share/video/123456/#elsewhere',
  ]) assert.throws(() => app.parseTikTokUrl(url, 'video'));
});

test('construit uniquement une URL du lecteur officiel TikTok pour un identifiant numérique', () => {
  assert.equal(app.buildTikTokEmbedUrl('1234567890123456789'), 'https://www.tiktok.com/player/v1/1234567890123456789?music_info=1&description=1&autoplay=0&loop=0&controls=0');
  for (const id of ['', '../123', '12?x=1', 'a123', '1'.repeat(31)]) {
    assert.throws(() => app.buildTikTokEmbedUrl(id), /Identifiant vidéo TikTok invalide/);
  }
});

test('les liens de sons et effets exigent exactement m.tiktok.com et quatre segments sûrs', () => {
  assert.equal(app.parseTikTokUrl(resourceUrl('sound-1'), 'resource').id, '/a/b/c/sound-1');
  for (const url of [
    'https://m.tiktok.com.evil.example/a/b/c/d/',
    'https://evil.example/a/b/c/d/',
    'http://m.tiktok.com/a/b/c/d/',
    'https://m.tiktok.com/a/b/c/',
    'https://m.tiktok.com/a/b/c/d/',
    'https://m.tiktok.com/a/b/c/d?next=evil',
    'https://m.tiktok.com/a/b/c/%2F/',
    'https://m.tiktok.com/a/b/c/d/#x',
  ]) assert.throws(() => app.parseTikTokUrl(url, 'resource'));
});

test('la fusion déduplique par type + ID, compte les entrées d’origine et ne remplace rien', () => {
  const payload = samplePayload();
  const list = payload.likesAndFavorites['Favorite Videos'].FavoriteVideoList;
  list.push({ Date: '2024-02-03', Link: videoUrl('2002') });
  list.push({ Date: '2024-02-04', Link: videoUrl('3003') });
  const normalized = app.normalizePayload(payload);
  assert.equal(normalized.stats['video-favorite'].originals, 3);
  assert.equal(normalized.stats['video-favorite'].duplicatesInSource, 1);
  const first = app.planIngest([localKey('video-favorite', '2002')], ['Collection <literal> & name'], normalized);
  assert.equal(first.stats.groups['video-favorite'].originals, 3);
  assert.equal(first.stats.groups['video-favorite'].added, 1);
  assert.equal(first.stats.groups['video-favorite'].duplicates, 2);
  assert.equal(first.itemsToAdd.find(row => row.type === 'video-favorite').id, '3003');
  assert.equal(first.collectionsToAdd.length, 0);
  const second = app.planIngest(
    [localKey('video-favorite', '2002'), ...first.itemsToAdd.map(row => row.key)],
    ['Collection <literal> & name'], normalized,
  );
  assert.equal(second.stats.groups['video-favorite'].added, 0);
  assert.equal(second.stats.groups['video-favorite'].duplicates, 3);
  assert.equal(second.itemsToAdd.length, 0);
});

test('découpe la collection en lots de 100 et reprend sans doublonner ni perdre son association', () => {
  const payload = samplePayload({
    'Like List': { ItemFavoriteList: [] },
    'Favorite Videos': { FavoriteVideoList: [] },
    'Favorite Sounds': { FavoriteSoundList: [] },
    'Favorite Effects': { FavoriteEffectsList: [] },
  });
  const videos = Array.from({ length: 205 }, (_, index) => {
    const id = String(10000 + index);
    return { id, link: `https://www.tiktok.com/@synthetic_creator/video/${id}` };
  });
  payload.verifiedCollections = [sampleVerifiedCollection({ expectedCount: 210, excludedPhotos: 32, videos })];
  const normalized = app.normalizePayload(payload);
  const batches = app.splitNormalized(normalized, 100);
  assert.deepEqual(batches.map(batch => batch.rows.length), [100, 100, 5]);
  assert.deepEqual(batches.map(batch => batch.verifiedCollections[0].videos.length), [100, 100, 5]);
  assert.equal(normalized.verifiedCollections[0].excludedPhotos, 32);
  assert.equal(batches[0].rows[0].excludedPhotos, 32);
  assert.equal(batches[0].collections.length, 1);
  assert.equal(batches[1].collections.length + batches[2].collections.length, 0);

  const keys = [];
  const collectionIds = [];
  for (const batch of batches) {
    const plan = app.planIngest(keys, collectionIds, batch);
    keys.push(...plan.itemsToAdd.map(item => item.key));
    collectionIds.push(...plan.collectionsToAdd.map(item => item.id));
  }
  assert.equal(keys.length, 205);
  assert.equal(new Set(keys).size, 205);
  assert.deepEqual(collectionIds, ['Collection <literal> & name']);
  const resumed = batches.map(batch => app.planIngest(keys, collectionIds, batch));
  assert.equal(resumed.reduce((sum, plan) => sum + plan.stats.collectionMembers['Collection <literal> & name'].added, 0), 0);
  assert.equal(resumed.reduce((sum, plan) => sum + plan.stats.collectionMembers['Collection <literal> & name'].duplicates, 0), 205);
  assert.throws(() => app.splitNormalized(normalized, 101), /Découpage TikTok par lots invalide/);
});

test('les membres restent séparés des favoris et leur réimportation est idempotente, sans remplacer les clés existantes', () => {
  const payload = samplePayload();
  payload.verifiedCollections = [sampleVerifiedCollection()];
  const normalized = app.normalizePayload(payload);
  const memberType = 'collection:Collection <literal> & name';
  const existingKeys = [localKey('video-favorite', '2002'), localKey('sound-favorite', 'sound-1'), localKey('unrelated-type', 'keep')];
  const first = app.planIngest(existingKeys, ['Collection <literal> & name'], normalized);
  assert.equal(first.itemsToAdd.some(item => item.type === 'video-favorite' && item.id === '2002'), false);
  assert.equal(first.itemsToAdd.some(item => item.type === memberType && item.id === '2002'), true);
  assert.equal(first.stats.collectionMembers['Collection <literal> & name'].added, 1);
  assert.equal(first.stats.collections.added, 0);

  const existingAfterFirst = [...existingKeys, ...first.itemsToAdd.map(item => item.key)];
  const second = app.planIngest(existingAfterFirst, ['Collection <literal> & name'], normalized);
  assert.equal(second.itemsToAdd.length, 0);
  assert.equal(second.stats.collectionMembers['Collection <literal> & name'].duplicates, 1);
  assert.deepEqual(existingKeys, [localKey('video-favorite', '2002'), localKey('sound-favorite', 'sound-1'), localKey('unrelated-type', 'keep')]);
  assert.equal(second.collectionsToAdd.length, 0);

  const html = fs.readFileSync(path.join(__dirname, '..', 'tiktok.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'tiktok-app.js'), 'utf8');
  assert.match(js, /const missing = Math\.max\(0, expected - total\)/);
  assert.match(js, /const missing = Math\.max\(0, item\.expectedCount - item\.originals\)/);
  assert.match(js, /api\.readPage\(window\.__ttDb, group\.type, 1, 1, IDBKeyRange\)/);
  assert.match(js, /elements\.total\.textContent = `.*missing\.toLocaleString\('fr-FR'\).*expected\.toLocaleString\('fr-FR'\).*annoncés/);
  assert.match(js, /item\.querySelector\('span'\)\.textContent = `.*missing\.toLocaleString\('fr-FR'\).*expected\.toLocaleString\('fr-FR'\).*annoncés/);
  assert.match(html, /noms seuls ou des membres vérifiés/);
  assert.match(html, /liste peut néanmoins être incomplète/);
  assert.match(html, /ne démarrent pas automatiquement à l’ouverture/);
  assert.match(html, /après l’erreur 2005, le fil s’arrête sans nouvel essai dans la session en cours/);
  assert.match(html, /À la prochaine ouverture, le lecteur attendra de nouveau ton appui sur Lecture/);
  assert.match(js, /collection:\$\{collection\.name\}/);
  assert.match(js, /group\.isCollection/);
  assert.match(js, /group\.kind === 'video' \? 10 : PAGE_SIZE/);
  assert.match(js, /frame\.src\s*=\s*api\.buildTikTokEmbedUrl\(row\.id\)/);
  assert.match(js, /stage\.replaceChildren\(frame\)/);
  assert.match(js, /frame\.setAttribute\('sandbox', 'allow-scripts allow-same-origin'\)/);
  assert.match(js, /frame\.setAttribute\('inert', ''\)/);
  assert.match(html, /pointer-events:none/);
  assert.match(js, /event\.origin !== 'https:\/\/www\.tiktok\.com'/);
  assert.match(js, /playerHandlers\.get\(event\.source\)/);
  assert.match(js, /message\.value = value/);
  assert.match(js, /postMessage\(message, 'https:\/\/www\.tiktok\.com'\)/);
  assert.match(js, /async function prepareVideoFeed\(\)/);
  assert.match(js, /await prepareVideoFeed\(\)/);
  assert.doesNotMatch(js, /firstItem\._startPlayback\(true\)/);
  assert.match(js, /code === 2005\s*\? 'TikTok limite temporairement les lectures\. Le fil s’arrête sans nouvel essai automatique\.'/);
  assert.doesNotMatch(js, /FEED_BLOCKED_KEY|sessionStorage/);
  assert.doesNotMatch(js, /Ouvrir le post sur TikTok/);
});

test('le fil reboucle dans la rubrique choisie au lieu de passer à une autre collection', () => {
  assert.deepEqual(app.nextFeedPositionWithinGroup(2, 51, 53), { groupIndex: 2, rowIndex: 52 });
  assert.deepEqual(app.nextFeedPositionWithinGroup(2, 52, 53), { groupIndex: 2, rowIndex: 0 });
  assert.throws(() => app.nextFeedPositionWithinGroup(2, 53, 53), /Position du fil invalide/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'tiktok.html'), 'utf8');
  assert.match(html, /rebouclent dans cette même rubrique, sans passer à une autre collection/);
});

test('les noms sans contenu sont acceptés et le libellé impose explicitement l’absence de contenu', () => {
  const normalized = app.normalizePayload(samplePayload());
  assert.equal(normalized.collections.length, 1);
  const html = fs.readFileSync(path.join(__dirname, '..', 'tiktok.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'tiktok-app.js'), 'utf8');
  assert.match(html, /noms seuls ou des membres vérifiés/);
  assert.match(html, /ne démarrent pas automatiquement à l’ouverture/);
  assert.match(html, /après l’erreur 2005, le fil s’arrête sans nouvel essai dans la session en cours/);
  assert.match(html, /À la prochaine ouverture, le lecteur attendra de nouveau ton appui sur Lecture/);
  assert.match(js, /Contenu non fourni dans l’archive/);
  assert.match(js, /name\.textContent\s*=\s*collection\.name/);
  assert.match(js, /frame\.src\s*=\s*api\.buildTikTokEmbedUrl\(row\.id\)/);
  assert.match(js, /stage\.replaceChildren\(frame\)/);
  assert.match(js, /play\.addEventListener\('click'/);
  assert.match(js, /frame\.referrerPolicy\s*=\s*'origin'/);
  assert.match(js, /group\.kind === 'video' \? 10 : PAGE_SIZE/);
  assert.doesNotMatch(js, /innerHTML\s*=/);
});

test('le lien est retiré avant les scripts locaux et le code collé reste masqué, sans envoi à un serveur', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'tiktok.html'), 'utf8');
  const scrub = html.indexOf('history.replaceState');
  const appScript = html.indexOf('<script src="./tiktok-app.js"');
  assert.ok(scrub > 0 && appScript > scrub);
  assert.match(html, /type="password"[^>]*autocomplete="off"/);
  const js = fs.readFileSync(path.join(__dirname, '..', 'tiktok-app.js'), 'utf8');
  assert.match(js, /input\.value\s*=\s*''/);
  assert.match(js, /credentials:\s*'omit'.*redirect:\s*'error'/);
  assert.match(js, /mode:\s*'cors'/);
  assert.match(js, /referrerPolicy:\s*'no-referrer'/);
  assert.doesNotMatch(js, /localStorage|sessionStorage|watchLater|youtube|BULK_ITEMS/i);
  assert.match(js, /const DB_NAME = 'ma-videotheque-tiktok-v1'/);
  const flowStart = js.indexOf('async function importWithTransfer');
  const fetchAt = js.indexOf('api.fetchEnvelope', flowStart);
  const validateAt = js.indexOf('api.normalizePayload', flowStart);
  const openAt = js.indexOf('api.openDatabase', flowStart);
  assert.ok(flowStart >= 0 && fetchAt < validateAt && validateAt < openAt);
  assert.match(js, /tx\.onabort\s*=\s*\(\)\s*=>\s*reject/);
  assert.doesNotMatch(js, /\.put\(/);
});

test('un nouveau fragment tt est retiré et un second transfert concurrent est ignoré', () => {
  const key = Buffer.alloc(32, 9).toString('base64url');
  const code = `123e4567-e89b-12d3-a456-426614174000.${key}`;
  const location = { hash: `#tt=${encodeURIComponent(code)}`, pathname: '/ma-videotheque/tiktok.html', search: '?view=archive' };
  let replacement;
  const history = { replaceState: (...args) => { replacement = args; location.hash = ''; } };
  let busy = false;
  const imports = [];
  const launch = transfer => { imports.push(transfer.uuid); busy = true; };
  assert.equal(app.processHashTransfer(location, history, () => busy, launch), 'started');
  assert.equal(location.hash, '');
  assert.deepEqual(replacement, [null, '', '/ma-videotheque/tiktok.html?view=archive']);
  assert.deepEqual(imports, ['123e4567-e89b-12d3-a456-426614174000']);
  location.hash = `#tt=${encodeURIComponent(`aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.${key}`)}`;
  assert.equal(app.processHashTransfer(location, history, () => busy, launch), 'ignored');
  assert.equal(location.hash, '');
  assert.equal(imports.length, 1);
  const js = fs.readFileSync(path.join(__dirname, '..', 'tiktok-app.js'), 'utf8');
  assert.match(js, /addEventListener\('hashchange'/);
  assert.match(js, /processHashTransfer\(location, history, \(\) => busy, importWithTransfer\)/);
});

test('une page sans transfert peut détecter une base déjà existante sans en créer une', async () => {
  let opened = false;
  const emptyRegistry = { databases: async () => [], open: () => { opened = true; throw new Error('must not open'); } };
  assert.equal(await app.openExistingDatabase(emptyRegistry), null);
  assert.equal(opened, false);
});

test('reconnaît le format UUID.clé de 32 octets et refuse une clé tronquée', () => {
  const key = Buffer.alloc(32, 7).toString('base64url');
  const valid = `123e4567-e89b-12d3-a456-426614174000.${key}`;
  const parsed = app.parseTransferFragment(valid);
  assert.equal(parsed.uuid, '123e4567-e89b-12d3-a456-426614174000');
  assert.equal(parsed.key.byteLength, 32);
  assert.throws(() => app.parseTransferFragment(`${valid.slice(0, -1)}`), /Lien de transfert invalide/);
});

test('déchiffre localement un conteneur AES-GCM gzip synthétique', async () => {
  const payload = samplePayload();
  const compressed = fflate.gzipSync(new TextEncoder().encode(JSON.stringify(payload)));
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, compressed));
  const b64 = bytes => Buffer.from(bytes).toString('base64url');
  const result = await app.decryptEnvelope({ version: 1, iv: b64(iv), ciphertext: b64(ciphertext) }, rawKey, crypto, fflate);
  assert.deepEqual(result, payload);
  await assert.rejects(app.decryptEnvelope({ version: 1, iv: b64(iv), ciphertext: b64(ciphertext) }, new Uint8Array(32), crypto, fflate), /Déchiffrement impossible/);
});

test('la récupération vise uniquement le relais allowlisté et ne transmet jamais le code UUID.clé', async () => {
  const uuid = '123e4567-e89b-12d3-a456-426614174000';
  const key = Buffer.alloc(32, 5).toString('base64url');
  const code = `${uuid}.${key}`;
  const relayOrigin = 'https://8765-ion0oazlbxbz7vr21dwfk-a63b52b1.us7.manus.computer';
  await assert.rejects(app.fetchEnvelope('../evil', async () => { throw new Error('must not fetch'); }), /Identifiant de transfert invalide/);
  let request;
  const payload = JSON.stringify({ version: 1, iv: 'AA', ciphertext: 'AA' });
  const responseUrl = `${relayOrigin}/tiktok-transfer/${uuid}.json`;
  const envelope = await app.fetchEnvelope(uuid, async (url, options) => {
    request = { url, options };
    return { ok: true, url: responseUrl, headers: new Headers({ 'content-length': String(Buffer.byteLength(payload)) }), body: null,
      arrayBuffer: async () => new TextEncoder().encode(payload).buffer };
  });
  assert.deepEqual(envelope, JSON.parse(payload));
  assert.equal(request.url, responseUrl);
  assert.equal(request.options.method, 'GET');
  assert.equal(request.options.mode, 'cors');
  assert.equal(request.options.credentials, 'omit');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.referrerPolicy, 'no-referrer');
  assert.equal(request.options.cache, 'no-store');
  assert.equal(JSON.stringify(request).includes(code), false);
  assert.equal(new URL(request.url).origin, relayOrigin);
  assert.equal(new URL(request.url).pathname, `/tiktok-transfer/${uuid}.json`);
  await assert.rejects(app.fetchEnvelope(uuid, async (url, options) => ({
    ok: true, url: 'https://evil.example/tiktok-transfer/other.json', headers: new Headers(), body: null,
  })), /changé d’adresse/);
  await assert.rejects(app.fetchEnvelope(uuid, async (url, options) => {
    request = { url, options };
    return { ok: false, url, headers: new Headers(), body: null };
  }), /introuvable/);
});
