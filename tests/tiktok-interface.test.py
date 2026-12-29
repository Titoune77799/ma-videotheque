"""Vue mobile intégrée TikTok : données et lecteur simulés uniquement.

Exécuter avec : python3 tests/tiktok-interface.test.py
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

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
        page = context.new_page()
        requests = []
        fake_player = '''<!doctype html><body>Lecteur simulé<script>
          const send=(type,value)=>parent.postMessage({'x-tiktok-player':true,type,value},'*');
          addEventListener('message',e=>{if(e.data && e.data.type==='play')send('onStateChange',1)});
          setTimeout(()=>send('onPlayerReady',true),10);
        </script></body>'''
        def fulfill_player(route):
            requests.append(route.request.url)
            route.fulfill(status=200, content_type='text/html', body=fake_player)
        page.route('https://www.tiktok.com/player/v1/**', fulfill_player)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base + 'tiktok.html')
        page.evaluate('''async () => {
          const api=window.TikTokArchiveApp;
          const payload={version:1,likesAndFavorites:{
            'Like List':{ItemFavoriteList:[{date:'2024',link:'https://www.tiktokv.com/share/video/1001/'}]},
            'Favorite Videos':{FavoriteVideoList:[{Date:'2024',Link:'https://www.tiktokv.com/share/video/2002/'}]},
            'Favorite Sounds':{FavoriteSoundList:[]},'Favorite Effects':{FavoriteEffectsList:[]},
            'Favorite Collection':{FavoriteCollectionList:[{Date:'2024',FavoriteCollection:'Collection exemple'},{Date:'2024',FavoriteCollection:'Sans contenu'}]},Collection:{}},
            verifiedCollections:[{name:'Collection exemple',sourceUrl:'https://www.tiktok.com/@synthetic/collection/example-12345',expectedCount:3,videos:[{id:'3003',link:'https://www.tiktok.com/@synthetic/video/3003'},{id:'3004',link:'https://www.tiktok.com/@synthetic/video/3004'}]}]};
          const db=await api.openDatabase(indexedDB);await api.ingest(db,api.normalizePayload(payload));db.close();
          localStorage.setItem('youtube-test-sentinel','inchangé');
        }''')
        snapshot = '''async () => {const db=await TikTokArchiveApp.openExistingDatabase(indexedDB);
          const tx=db.transaction(['items','collections']);
          const read=s=>new Promise((resolve,reject)=>{const q=tx.objectStore(s).getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
          const all=await Promise.all([read('items'),read('collections')]);db.close();return JSON.stringify(all)}'''
        before = page.evaluate(snapshot)
        page.goto(base)
        page.locator('.library-shortcuts a[href="#tiktokLibraryView"]').click()
        frame = page.frame_locator('#tiktokLibraryFrame')
        frame.locator('#ttLibrary').wait_for(state='visible')
        assert frame.locator('#ttTransferPanel').is_hidden()
        tabs = frame.locator('#ttLibraryTabs')
        like = frame.locator('[data-group="video-like"].group-card')
        favorite = frame.locator('[data-group="video-favorite"].group-card')
        collection = frame.locator('[data-group="collection:Collection exemple"].group-card')
        assert like.is_visible() and not favorite.is_visible() and not collection.is_visible()
        assert not requests and frame.locator('iframe').count() == 0
        tabs.get_by_role('button', name='Collection exemple', exact=True).click()
        assert collection.is_visible() and not like.is_visible()
        assert '2 vidéos vérifiées' in collection.locator('.group-total').inner_text()
        assert '1 élément non importé sur 3 annoncés' in collection.locator('.group-total').inner_text()
        assert tabs.get_by_role('button', name='Collection exemple', exact=True).get_attribute('aria-pressed') == 'true'
        assert not requests
        collection.locator('li').first.get_by_role('button', name='Démarrer la vidéo — Collection exemple').click()
        first = collection.locator('iframe[src*="/player/v1/3003?"]')
        first.wait_for()
        collection.get_by_text('Lecture en cours dans la vidéothèque — enchaînement activé.').first.wait_for()
        assert 'autoplay=0' in first.get_attribute('src')
        frame.frame_locator('iframe[src*="/player/v1/3003?"]').locator('body').evaluate("() => parent.postMessage({'x-tiktok-player':true,type:'onStateChange',value:0}, '*')")
        collection.locator('iframe[src*="/player/v1/3004?"]').wait_for()
        frame.frame_locator('iframe[src*="/player/v1/3004?"]').locator('body').evaluate("() => parent.postMessage({'x-tiktok-player':true,type:'onStateChange',value:0}, '*')")
        collection.locator('iframe[src*="/player/v1/3003?"]').wait_for()
        assert len(requests) == 3 and not any('/2002?' in u or '/1001?' in u for u in requests)
        tabs.get_by_role('button', name='Favoris vidéo').click()
        assert favorite.is_visible() and not collection.is_visible() and frame.locator('iframe').count() == 0
        assert len(requests) == 3
        tabs.get_by_role('button', name='Sans contenu').click()
        assert frame.get_by_text('Contenu non fourni dans l’archive').is_visible()
        assert not favorite.is_visible() and not collection.is_visible()
        assert page.evaluate("localStorage.getItem('youtube-test-sentinel')") == 'inchangé'
        after = page.locator('#tiktokLibraryFrame').element_handle().content_frame()
        assert after.evaluate(snapshot) == before
        assert not errors, errors
        print('PASS : vue mobile intégrée, lecture manuelle, boucle, séparation et comptes ; données intactes')
        browser.close()
finally:
    server.shutdown()
