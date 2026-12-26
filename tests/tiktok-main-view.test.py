"""Test d’intégration mobile avec données synthétiques uniquement.

Exécuter : python3 tests/tiktok-main-view.test.py (Playwright et Chromium requis).
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}/'

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox'])
    context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    page = context.new_page()
    page.route('https://www.tiktok.com/player/v1/**', lambda route: route.fulfill(status=200, content_type='text/html', body='<p>Lecteur TikTok simulé</p>'))
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base + 'tiktok.html', wait_until='load')
    page.evaluate('''async () => {
      const api = window.TikTokArchiveApp;
      const payload = {
        version: 1,
        likesAndFavorites: {
          'Like List': { ItemFavoriteList: [{date: '2024-01-01', link: 'https://www.tiktokv.com/share/video/1001/'}] },
          'Favorite Videos': { FavoriteVideoList: [{Date: '2024-01-02', Link: 'https://www.tiktokv.com/share/video/2002/'}] },
          'Favorite Sounds': { FavoriteSoundList: [] },
          'Favorite Effects': { FavoriteEffectsList: [] },
          'Favorite Collection': { FavoriteCollectionList: [
            {Date:'2024-01-03', FavoriteCollection:'Collection exemple'},
            {Date:'2024-01-04', FavoriteCollection:'Collection sans contenu'}
          ] },
          Collection: {}
        },
        verifiedCollections: [{name:'Collection exemple', sourceUrl:'https://www.tiktok.com/@synthetic_owner/collection/example-12345', expectedCount:2, videos:[{id:'3003',link:'https://www.tiktok.com/@synthetic_creator/video/3003'}]}]
      };
      const db = await api.openDatabase(indexedDB);
      await api.ingest(db, api.normalizePayload(payload));
      db.close();
      localStorage.setItem('youtube-test-sentinel', 'non modifié');
    }''')
    page.goto(base, wait_until='domcontentloaded')
    page.locator('.library-shortcuts a[href="#tiktokLibraryView"]').click()
    page.wait_for_url('**/#tiktokLibraryView')
    assert page.locator('#tiktokLibraryView').is_visible()
    assert page.locator('#libraryHomeView').is_hidden()
    frame_locator = page.frame_locator('#tiktokLibraryFrame')
    frame_locator.locator('#ttLibrary').wait_for(state='visible')
    assert frame_locator.locator('#ttTransferPanel').is_hidden()
    assert frame_locator.locator('header').is_hidden()
    assert frame_locator.locator('[data-group="video-like"] .group-total').inner_text() == '1 entrée'
    assert frame_locator.locator('[data-group="video-favorite"] .group-total').inner_text() == '1 entrée'
    collection = frame_locator.locator('[data-group="collection:Collection exemple"]')
    assert '1 vidéo vérifiée' in collection.locator('.group-total').inner_text()
    assert '2 attendues' in collection.locator('.group-total').inner_text()
    assert frame_locator.get_by_text('Collection sans contenu').is_visible()
    assert frame_locator.get_by_text('Contenu non fourni dans l’archive').is_visible()
    assert '/player/v1/1001?' in frame_locator.locator('[data-group="video-like"] iframe').get_attribute('src')
    assert '/player/v1/2002?' in frame_locator.locator('[data-group="video-favorite"] iframe').get_attribute('src')
    assert '/player/v1/3003?' in collection.locator('iframe').get_attribute('src')
    assert page.locator('#tiktokLibraryFrame').get_attribute('allowfullscreen') == ''
    assert page.evaluate("localStorage.getItem('youtube-test-sentinel')") == 'non modifié'
    page.get_by_role('button', name='← Retour à la vidéothèque').click()
    assert page.locator('#tiktokLibraryView').is_hidden()
    assert page.locator('#libraryHomeView').is_visible()
    assert page.locator('#tiktokLibraryFrame').count() == 0
    page.locator('.library-shortcuts a[href="#tiktokLibraryView"]').click()
    frame_locator.locator('#ttLibrary').wait_for(state='visible')
    assert frame_locator.locator('[data-group="video-like"] .group-total').inner_text() == '1 entrée'
    page.reload(wait_until='domcontentloaded')
    frame_locator.locator('#ttLibrary').wait_for(state='visible')
    assert page.locator('#tiktokLibraryView').is_visible()
    page.go_back(wait_until='domcontentloaded')
    assert page.locator('#libraryHomeView').is_visible()
    assert page.locator('#tiktokLibraryView').is_hidden()
    page.go_forward(wait_until='domcontentloaded')
    frame_locator.locator('#ttLibrary').wait_for(state='visible')
    assert page.locator('#tiktokLibraryView').is_visible()
    assert page.evaluate("localStorage.getItem('youtube-test-sentinel')") == 'non modifié'
    assert not errors, errors
    browser.close()
server.shutdown()
print('PASS : vue mobile TikTok, données locales séparées, lecteur intégré et retour')
