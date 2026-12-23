'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ys = require('../ys-import-core.js');

const video = (suffix, extra = {}) => ({
  id: `abcdefghij${suffix}`,
  title: `Video ${suffix}`,
  position: Number(suffix) || 0,
  ...extra,
});
const payload = (videos = [video('1')], overrides = {}) => ({
  version: 1,
  playlistId: 'YS',
  title: 'Shorts enregistrés',
  reportedCount: 402,
  videos,
  ...overrides,
});

test('accepts 391-entry and 500-entry YS payloads within the strict bound', () => {
  const input = payload([video('1', { availableDate: '2024-02-29' })]);
  assert.deepEqual(ys.validatePayload(input), input);
  const makeBatch = size => Array.from({ length: size }, (_, i) => ({
    id: `id${String(i).padStart(9, '0')}`,
    title: `Video ${i}`,
    position: i,
  }));
  const batch391 = payload(makeBatch(391), { reportedCount: 391 });
  assert.equal(ys.validatePayload(batch391).videos.length, 391);
  assert.equal(ys.validatePayload(payload(makeBatch(500), { reportedCount: 1200 })).videos.length, 500);
  assert.equal(ys.MAX_VIDEOS, 500);
});

test('rejects a different playlist, altered reported count, extras, and >500 videos', () => {
  assert.throws(() => ys.validatePayload(payload([video('1')], { playlistId: 'WL' })), /Format YS invalide/);
  assert.throws(() => ys.validatePayload(payload([video('1')], { reportedCount: -1 })), /Format YS invalide/);
  assert.throws(() => ys.validatePayload({ ...payload(), groups: [] }), /Format YS invalide/);
  const tooMany = Array.from({ length: 501 }, (_, i) => ({ id: `id${String(i).padStart(9, '0')}`, title: `V${i}`, position: i }));
  assert.throws(() => ys.validatePayload(payload(tooMany)), /Format YS invalide/);
});

test('rejects malformed rows, duplicate source IDs, and invalid dates instead of skipping them', () => {
  assert.throws(() => ys.validatePayload(payload([{ ...video('1'), id: 'short' }])), /validation stricte/);
  assert.throws(() => ys.validatePayload(payload([video('1'), video('1')])), /double/);
  assert.throws(() => ys.validatePayload(payload([video('1', { availableDate: '2025-02-29' })])), /validation stricte/);
  assert.throws(() => ys.validatePayload(payload([{ ...video('1'), extra: true }])), /validation stricte/);
});

test('merges by video ID without overwriting or reordering existing YS rows', () => {
  const prior = [
    { ...video('1', { position: 10, availableDate: '2020-01-01' }), localNote: 'preserve me' },
    video('2', { position: 20 }),
  ];
  const snapshot = structuredClone(prior);
  const incoming = [video('1', { title: 'different title', position: 0 }), video('3', { position: 30 })];
  const result = ys.mergeRows(prior, incoming);
  assert.equal(result.added, 1);
  assert.equal(result.duplicates, 1);
  assert.deepEqual(result.videos.slice(0, 2), snapshot);
  assert.deepEqual(result.videos.map(row => row.id), ['abcdefghij1', 'abcdefghij2', 'abcdefghij3']);
  assert.deepEqual(prior, snapshot);
});

test('YS receiver reuses the existing same-title playlist and preserves other groups', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const start = page.indexOf('async function consumeYsInlineTransfer()');
  const end = page.indexOf('\n  }', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const receiver = page.slice(start, end);
  assert.match(receiver, /sameTitle=savedPlaylists\.filter/);
  assert.match(receiver, /existingRecords=sameTitle\.filter/);
  assert.match(receiver, /existingRecords\.length>1/);
  assert.match(receiver, /targetId=existingTarget\?\.id\|\|YSPlaylistImport\.PLAYLIST_ID/);
  assert.match(receiver, /oldTarget=loadPlaylistVideoSnapshot\(targetId\),oldYs=targetId===YSPlaylistImport\.PLAYLIST_ID\?\[\]:loadPlaylistVideoSnapshot\(YSPlaylistImport\.PLAYLIST_ID\)/);
  assert.match(receiver, /YSPlaylistImport\.mergeRows\(oldTarget,oldYs\)/);
  assert.match(receiver, /localStorage\.setItem\(targetKey/);
  assert.match(receiver, /localStorage\.removeItem\(ysKey\)/);
  assert.match(receiver, /previousTargetRaw/);
  assert.match(receiver, /localStorage\.setItem\(PLAYLIST_KEY/);
  assert.doesNotMatch(receiver, /PLAYLIST_VIDEO_PREFIX\s*\+\s*['"]WL['"]/);
  assert.doesNotMatch(receiver, /watchlist-api-snapshot|bulkSavePage|watchLater/);
});

test('does not exceed the existing 500-video YS localStorage ceiling', () => {
  const prior = Array.from({ length: 500 }, (_, i) => ({
    id: `id${String(i).padStart(9, '0')}`,
    title: `Existing ${i}`,
    position: i,
  }));
  assert.equal(ys.mergeRows(prior, [{ ...prior[0] }]).added, 0);
  assert.throws(() => ys.mergeRows(prior, [video('1')]), /limite locale est de 500/);
});
