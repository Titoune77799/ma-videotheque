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
    fake_player = '''<!doctype html><p>Lecteur TikTok simulé</p>
      <a href="https://www.tiktok.com/@example/video/123" target="_blank">Lien externe simulé</a>
      <pre id="last-player-command"></pre>
      <script>
      const send = (type, value) => parent.postMessage({'x-tiktok-player':true,type,value}, '*');
      const commandLog = document.querySelector('#last-player-command');
      const duration = 60;
      let currentTime = 5;
      addEventListener('message', e => {
        if (!e.data || e.data['x-tiktok-player'] !== true) return;
        commandLog.textContent = JSON.stringify(e.data);
        if (e.data.type === 'play') { send('onStateChange', 1); send('onCurrentTime', {currentTime,duration}); }
        if (e.data.type === 'pause') send('onStateChange', 2);
        if (e.data.type === 'seekTo') { currentTime = Number(e.data.value); send('onCurrentTime', {currentTime,duration}); }
        if (e.data.type === 'mute') send('onMute', true);
        if (e.data.type === 'unMute') send('onMute', false);
      });
      if (location.pathname.includes('/2002')) send('onPlayerError', {errorCode:2005,errorType:'TOO_MANY_REQUESTS'});
      else setTimeout(() => { send('onPlayerReady', true); send('onStateChange', 1); send('onCurrentTime', {currentTime,duration}); }, 0);
      </script>'''
    player_requests = []
    def fulfill_player(route):
        player_requests.append(route.request.url)
        route.fulfill(status=200, content_type='text/html', body=fake_player)
    page.route('https://www.tiktok.com/player/v1/**', fulfill_player)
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
    like = frame_locator.locator('[data-group="video-like"]')
    favorite = frame_locator.locator('[data-group="video-favorite"]')
    assert like.locator('iframe').count() == 0
    assert favorite.locator('iframe').count() == 0
    assert collection.locator('iframe').count() == 0
    like.get_by_role('button', name='Lecture — J’aime vidéo').click()
    like_frame = like.locator('iframe')
    assert '/player/v1/1001?' in like_frame.get_attribute('src')
    assert 'autoplay=1' in like_frame.get_attribute('src')
    assert 'controls=0' in like_frame.get_attribute('src')
    assert like_frame.get_attribute('sandbox') == 'allow-scripts allow-same-origin'
    assert like_frame.get_attribute('referrerpolicy') == 'origin'
    assert like_frame.get_attribute('inert') == ''
    assert like_frame.get_attribute('tabindex') == '-1'
    assert like_frame.evaluate("e => getComputedStyle(e).pointerEvents") == 'none'
    assert player_requests == ['https://www.tiktok.com/player/v1/1001?music_info=1&description=1&autoplay=1&loop=1&controls=0']
    like.get_by_text('Lecture en cours dans la vidéothèque.').wait_for()
    player = frame_locator.frame_locator('iframe[src*="/player/v1/1001"]')
    assert like.get_by_role('slider', name='Position dans la vidéo').is_enabled()
    assert like.get_by_text('0:05 / 1:00').is_visible()
    like.get_by_role('button', name='Couper le son').click()
    like.get_by_role('button', name='Activer le son').wait_for()
    assert '"type":"mute"' in player.locator('#last-player-command').inner_text()
    seek = like.get_by_role('slider', name='Position dans la vidéo')
    seek.evaluate("el => { el.value = '500'; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); }")
    assert '"type":"seekTo","value":30' in player.locator('#last-player-command').inner_text()
    assert like.get_by_role('button', name='Plein écran').is_visible()
    # Les messages émis par la page principale ne viennent pas du lecteur TikTok.
    page.evaluate("window.frames[0].postMessage({'x-tiktok-player':true,type:'onStateChange',value:2}, '*')")
    assert like.get_by_role('button', name='Pause — J’aime vidéo').is_visible()
    like.get_by_role('button', name='Pause — J’aime vidéo').click()
    like.get_by_text('Vidéo en pause.').wait_for()
    like.get_by_role('button', name='Lecture — J’aime vidéo').click()
    like.get_by_text('Lecture en cours dans la vidéothèque.').wait_for()
    favorite.get_by_role('button', name='Lecture — Favoris vidéo').click()
    assert like.locator('iframe').count() == 0
    assert frame_locator.locator('#ttGroups iframe, #ttCollections iframe').count() == 1
    assert '/player/v1/2002?' in favorite.locator('iframe').get_attribute('src')
    favorite.get_by_text('TikTok limite temporairement les lectures. Réessaie plus tard.').wait_for()
    assert favorite.get_by_role('button', name='Recharger la vidéo').is_visible()
    assert len(player_requests) == 2
    page.wait_for_timeout(250)
    assert len(player_requests) == 2, 'aucune nouvelle requête ne doit être lancée automatiquement après une erreur 2005'
    favorite.get_by_role('button', name='Recharger la vidéo').click()
    favorite.get_by_text('TikTok limite temporairement les lectures. Réessaie plus tard.').wait_for()
    assert len(player_requests) == 3, 'une seule requête supplémentaire après l’action manuelle'
    collection.get_by_role('button', name='Lecture — Collection exemple').click()
    assert favorite.locator('iframe').count() == 0
    assert frame_locator.locator('#ttGroups iframe, #ttCollections iframe').count() == 1
    assert '/player/v1/3003?' in collection.locator('iframe').get_attribute('src')
    collection.get_by_text('Lecture en cours dans la vidéothèque.').wait_for()
    assert len(context.pages) == 1
    assert page.url.endswith('/#tiktokLibraryView')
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
