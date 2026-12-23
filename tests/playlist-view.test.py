"""Regression test: python3 tests/playlist-view.test.py (requires Playwright and Chromium)."""
import json
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox'])
    context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.goto(url, wait_until='domcontentloaded')
    page.wait_for_selector('#pairingImportBtn:not([disabled])')
    assert page.locator('aside[aria-label="Navigation principale"] a').all_text_contents().count('▤Playlists') == 1
    assert page.get_by_role('link', name='Groupes séparés').count() == 0
    assert page.locator('#bulkPlaylistEmpty').is_visible()
    # Set up only invented local data in the isolated browser, using the existing schemas.
    page.evaluate('''async () => {
      const playlists=[{id:'PLone',title:'Voyages'},{id:'PLtwo',title:'Musique'},{id:'YS',title:'Shorts enregistrés'},{id:'WL',title:'À regarder plus tard'}];
      localStorage.setItem('ma-videotheque-playlists-v1', JSON.stringify(playlists));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLone',JSON.stringify([{id:'oldvideo001',title:'Ancienne vidéo',position:4}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLtwo',JSON.stringify([{id:'musicvideo2',title:'Deuxième chanson',position:1},{id:'musicvideo1',title:'Première chanson',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:YS',JSON.stringify([{id:'shortvideo1',title:'Short historique',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:WL',JSON.stringify([{id:'watchvideo1',title:'À voir demain',position:0}]));
      await new Promise((resolve,reject)=>{const r=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction(['playlists','items'],'readwrite');tx.objectStore('playlists').put({playlistId:'PLone',title:'Voyages',status:'complete',nextPageToken:''});for(let i=0;i<38;i++)tx.objectStore('items').put({playlistId:'PLone',itemKey:'item'+i,title:'Vidéo '+i,videoId:'bulkvideo'+String(i).padStart(2,'0'),position:i,sortPosition:i});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)};r.onerror=()=>reject(r.error)});
    }''')
    before = page.evaluate('''async()=>({local:{...localStorage}, bulk:await new Promise((resolve,reject)=>{const r=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction(['playlists','items'],'readonly'),m=tx.objectStore('playlists').getAll(),i=tx.objectStore('items').getAll();tx.oncomplete=()=>{db.close();resolve({meta:m.result,items:i.result})};tx.onerror=()=>reject(tx.error)}})})''')
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("document.querySelectorAll('#bulkPlaylistGrid [data-bulk-playlist-id]').length===3 && document.querySelector('[data-bulk-playlist-id=PLone] [data-bulk-view]')")
    assert page.locator('#playlistCount').inner_text() == '3 playlists'
    assert page.locator('#playlistGrid .playlist-card').count() == 1
    assert page.locator('#playlistGrid').get_by_text('À voir demain').count() == 1
    assert page.locator('#bulkPlaylistGrid [data-bulk-playlist-id]').count() == 3
    assert page.locator('#bulkPlaylistGrid [data-bulk-playlist-id=WL]').count() == 0
    page.locator('[data-bulk-playlist-id=PLone] button[data-bulk-view]').first.click()
    page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Voyages' && document.querySelectorAll('#bulkItems li').length===35")
    assert page.locator('#bulkItems li').first.inner_text().startswith('Vidéo 0')
    assert page.locator('#bulkItems li').last.inner_text().startswith('Vidéo 34')
    assert page.locator('#legacyPlaylistItems summary').count() == 1
    page.locator('#legacyPlaylistItems summary').click()
    assert page.locator('#legacyPlaylistItems').get_by_text('Ancienne vidéo').is_visible()
    page.locator('#bulkNextBtn').click()
    page.wait_for_function("document.querySelector('#bulkItems li')?.textContent.includes('Vidéo 35')")
    assert page.locator('#bulkItems li').count() == 3
    page.locator('[data-bulk-playlist-id=PLtwo] button[data-bulk-view]').first.click()
    page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Musique' && document.querySelector('#legacyPlaylistItems li')?.textContent.includes('Première chanson')")
    assert page.locator('#legacyPlaylistItems li').all_text_contents()[0].startswith('Première chanson')
    assert page.locator('#legacyPlaylistItems li').all_text_contents()[1].startswith('Deuxième chanson')
    page.locator('[data-bulk-playlist-id=YS] button[data-bulk-view]').first.click()
    page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Shorts enregistrés' && document.querySelector('#legacyPlaylistItems li')?.textContent.includes('Short historique')")
    assert page.locator('#legacyPlaylistItems').get_by_text('Short historique').is_visible()
    after = page.evaluate('''async()=>({local:{...localStorage}, bulk:await new Promise((resolve,reject)=>{const r=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction(['playlists','items'],'readonly'),m=tx.objectStore('playlists').getAll(),i=tx.objectStore('items').getAll();tx.oncomplete=()=>{db.close();resolve({meta:m.result,items:i.result})};tx.onerror=()=>reject(tx.error)}})})''')
    assert before == after, 'Simply viewing playlists must not change browser data'
    # WL import/export is still separate and additive.
    with page.expect_download() as download_info:
        page.locator('#watchLaterExportBtn').click()
    wl_export = json.loads(Path(download_info.value.path()).read_text())
    assert wl_export['playlistId'] == 'WL' and wl_export['videos'][0]['title'] == 'À voir demain'
    wl_import={'app':'ma-videotheque-watch-later','version':1,'playlistId':'WL','videos':[{'id':'watchvideo2','title':'À voir ensuite','position':1}]}
    page.locator('#watchLaterFile').set_input_files({'name':'wl.json','mimeType':'application/json','buffer':json.dumps(wl_import).encode()})
    page.wait_for_function("document.querySelector('#watchLaterStatus').textContent.includes('1 nouvelle')")
    assert page.locator('#playlistGrid').get_by_text('À voir demain').count() == 1
    assert page.locator('#playlistGrid').get_by_text('À voir ensuite').count() == 1
    assert json.loads(page.evaluate("localStorage.getItem('ma-videotheque-playlists-v1')")) == json.loads(before['local']['ma-videotheque-playlists-v1'])
    backup={'app':'ma-videotheque-playlists','version':1,'playlists':[{'id':'PLthree','title':'Nouvelle playlist'}]}
    page.locator('#playlistBackupInput').set_input_files({'name':'backup.json','mimeType':'application/json','buffer':json.dumps(backup).encode()})
    page.wait_for_function("document.querySelectorAll('#bulkPlaylistGrid [data-bulk-playlist-id]').length===4")
    assert page.locator('#playlistCount').inner_text() == '4 playlists'
    page.locator('[data-bulk-playlist-id=PLthree] [data-bulk-remove]').click()
    page.wait_for_function("document.querySelectorAll('#bulkPlaylistGrid [data-bulk-playlist-id]').length===3")
    assert page.locator('#playlistGrid').get_by_text('À voir demain').count() == 1
    assert not errors, errors
    print('PASS: navigation unique, cartes distinctes, anciens stockages, pagination, WL et restauration')
    browser.close()
server.shutdown()
