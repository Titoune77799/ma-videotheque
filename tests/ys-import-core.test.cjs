'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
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

test('accepts only a bounded, explicitly partial YS payload', () => {
  const input = payload([video('1', { availableDate: '2024-02-29' })]);
  assert.deepEqual(ys.validatePayload(input), input);
  assert.equal(ys.MAX_VIDEOS, 100);
});

test('rejects a different playlist, altered reported count, extras, and >100 videos', () => {
  assert.throws(() => ys.validatePayload(payload([video('1')], { playlistId: 'WL' })), /Format YS invalide/);
  assert.throws(() => ys.validatePayload(payload([video('1')], { reportedCount: -1 })), /Format YS invalide/);
  assert.throws(() => ys.validatePayload({ ...payload(), groups: [] }), /Format YS invalide/);
  const tooMany = Array.from({ length: 101 }, (_, i) => ({ id: `id${String(i).padStart(9, '0')}`, title: `V${i}`, position: i }));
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

test('does not exceed the existing 500-video YS localStorage ceiling', () => {
  const prior = Array.from({ length: 500 }, (_, i) => ({
    id: `id${String(i).padStart(9, '0')}`,
    title: `Existing ${i}`,
    position: i,
  }));
  assert.equal(ys.mergeRows(prior, [{ ...prior[0] }]).added, 0);
  assert.throws(() => ys.mergeRows(prior, [video('1')]), /limite locale est de 500/);
});
