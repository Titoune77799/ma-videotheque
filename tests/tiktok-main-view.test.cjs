'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const tiktokHtml = fs.readFileSync(path.join(root, 'tiktok.html'), 'utf8');
const tiktokApp = fs.readFileSync(path.join(root, 'tiktok-app.js'), 'utf8');

function routeScript() {
  const script = [...indexHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map(match => match[1])
    .find(value => value.includes("const route='#tiktokLibraryView'"));
  assert.ok(script, 'le contrôleur de la vue TikTok est présent dans la page principale');
  return script;
}

function mockElement(href = null, hidden = true) {
  const attributes = new Map();
  const listeners = new Map();
  if (href !== null) attributes.set('href', href);
  return {
    hidden,
    dataset: {},
    src: '',
    firstElementChild: null,
    attributes,
    listeners,
    append(child) { this.firstElementChild = child; },
    replaceChildren() { this.firstElementChild = null; },
    addEventListener(type, callback) { listeners.set(type, callback); },
    setAttribute(name, value) { attributes.set(name, value); },
    removeAttribute(name) { attributes.delete(name); },
    getAttribute(name) { return attributes.get(name) ?? null; },
  };
}

function runRouteController(initialHash = '#homeStart') {
  const home = mockElement(null, false);
  const detail = mockElement(null, true);
  const view = mockElement(null, true);
  const mount = mockElement();
  const back = mockElement();
  const byId = {
    libraryHomeView: home,
    bulkDetail: detail,
    tiktokLibraryView: view,
    tiktokFrameMount: mount,
    tiktokViewBackBtn: back,
  };
  const navLinks = ['#homeStart', '#libraryTitle', '#tiktokLibraryView'].map(href => mockElement(href));
  const documentListeners = new Map();
  const windowListeners = new Map();
  const location = { hash: initialHash, pathname: '/ma-videotheque/', search: '' };
  const document = {
    title: 'Ma vidéothèque — YouTube',
    getElementById(id) { return byId[id] || null; },
    createElement() { return mockElement(); },
    querySelectorAll() { return navLinks; },
    addEventListener(type, callback) { documentListeners.set(type, callback); },
  };
  const history = {
    replacedUrl: null,
    state: null,
    replaceState(state, _title, url) {
      this.state = state;
      this.replacedUrl = url;
      location.hash = new URL(url, 'https://library.example').hash;
    },
  };
  const window = {
    addEventListener(type, callback) { windowListeners.set(type, callback); },
    scrollTo() {},
  };
  vm.runInNewContext(routeScript(), { document, window, location, history, URL });
  return { home, detail, view, mount, back, navLinks, document, documentListeners, windowListeners, location, history };
}

test('le menu et le raccourci ouvrent une vue intégrée de la bibliothèque, avec un retour compatible avec les ancres', () => {
  assert.match(indexHtml, /<a class="sidebar-link" href="#tiktokLibraryView">[\s\S]*?<span>TikTok<\/span>/);
  assert.match(indexHtml, /<a href="#tiktokLibraryView">TikTok<\/a>/);
  assert.match(indexHtml, /<section class="tiktok-main-view" id="tiktokLibraryView" hidden/);
  assert.match(indexHtml, /<div id="tiktokFrameMount"><\/div>/);

  const ui = runRouteController();
  ui.location.hash = '#tiktokLibraryView';
  ui.windowListeners.get('hashchange')();
  assert.equal(ui.home.hidden, true);
  assert.equal(ui.detail.hidden, true);
  assert.equal(ui.view.hidden, false);
  assert.equal(ui.mount.firstElementChild.src, './tiktok.html?embedded=1');
  assert.equal(ui.mount.firstElementChild.title, 'J’aime, favoris et collections TikTok');
  assert.equal(ui.document.title, 'TikTok — Ma vidéothèque');
  assert.equal(ui.navLinks[2].getAttribute('aria-current'), 'page');

  ui.back.listeners.get('click')();
  assert.equal(ui.view.hidden, true);
  assert.equal(ui.mount.firstElementChild, null);
  assert.equal(ui.home.hidden, false);
  assert.equal(ui.detail.hidden, true);
  assert.equal(ui.document.title, 'Ma vidéothèque — YouTube');
  assert.match(ui.history.replacedUrl, /#homeStart$/);
  assert.equal(ui.navLinks[0].getAttribute('aria-current'), 'page');
});

test('la vue intégrée masque l’en-tête TikTok et le transfert une fois les données locales reconnues', () => {
  assert.match(tiktokHtml, /new URLSearchParams\(location\.search\)\.get\('embedded'\) === '1'/);
  assert.match(tiktokHtml, /html\[data-embedded="true"\] header\{display:none\}/);
  assert.match(tiktokHtml, /html\[data-embedded="true"\]\.tt-has-library #ttTransferPanel\{display:none\}/);
  assert.match(tiktokApp, /document\.documentElement\.classList\.add\('tt-has-library'\)/);
});

test('les données TikTok restent dans une base IndexedDB distincte des données YouTube', () => {
  const youtubeDb = indexHtml.match(/const DB='([^']+)', STORE='videos'/)?.[1];
  const tiktokDb = tiktokApp.match(/const DB_NAME = '([^']+)'/)?.[1];
  assert.equal(youtubeDb, 'ma-videotheque-db-v1');
  assert.equal(tiktokDb, 'ma-videotheque-tiktok-v1');
  assert.notEqual(tiktokDb, youtubeDb);
  assert.doesNotMatch(indexHtml, /ma-videotheque-tiktok-v1/);
  assert.doesNotMatch(tiktokApp, /ma-videotheque-db-v1/);
});
