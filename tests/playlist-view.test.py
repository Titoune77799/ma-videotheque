"""Regression test: python3 tests/playlist-view.test.py (requires Playwright and Chromium)."""
import base64
import gzip
import json
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox'])
    context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    page = context.new_page()
    page.route('https://www.youtube.com/iframe_api', lambda route: route.fulfill(status=200, content_type='application/javascript', body='''window.YT={Player:function(target,options){const mount=typeof target==='string'?document.getElementById(target):target,frame=document.createElement('iframe');frame.id=mount.id;frame.src='about:blank';mount.replaceWith(frame);this.destroy=()=>frame.remove();window.__cuePlayerConfig={videoId:options.videoId,playerVars:options.playerVars};window.__cuePlayerError=code=>options.events.onError({data:code,target:this});setTimeout(()=>options.events.onReady({target:this}),0)}};window.onYouTubeIframeAPIReady();'''))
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
      localStorage.setItem('ma-videotheque-playlist-videos-v1:WL',JSON.stringify([{id:'watchvideo1',title:'À voir demain',position:0},{id:'watchvideo3',title:'Je teste l’application qui rémunère pour regarder des vidéos YouTube.',position:2}]));
      await new Promise((resolve,reject)=>{const r=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction(['playlists','items'],'readwrite');tx.objectStore('playlists').put({playlistId:'PLone',title:'Voyages',status:'complete',nextPageToken:''});for(let i=0;i<38;i++)tx.objectStore('items').put({playlistId:'PLone',itemKey:'item'+i,title:i===0?'Vidéo 0 — opinion: Part 2/2, un titre long à lire sur mobile':'Vidéo '+i,videoId:'bulkvideo'+String(i).padStart(2,'0'),position:i,sortPosition:i});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)};r.onerror=()=>reject(r.error)});
    }''')
    before = page.evaluate('''async()=>({local:{...localStorage}, bulk:await new Promise((resolve,reject)=>{const r=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction(['playlists','items'],'readonly'),m=tx.objectStore('playlists').getAll(),i=tx.objectStore('items').getAll();tx.oncomplete=()=>{db.close();resolve({meta:m.result,items:i.result})};tx.onerror=()=>reject(tx.error)}})})''')
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("document.querySelectorAll('#bulkPlaylistGrid [data-bulk-playlist-id]').length===3 && document.querySelector('[data-bulk-playlist-id=PLone] [data-bulk-view]')")
    assert page.locator('#playlistCount').inner_text() == '3 playlists'
    assert page.locator('#playlistGrid .playlist-card').count() == 1
    assert page.locator('#playlistGrid').get_by_text('À voir demain').count() == 1
    wl_card = page.locator('#watchLaterPlaylist')
    wl_titles = wl_card.locator('.playlist-video-title')
    assert wl_titles.all_text_contents() == ['À voir demain','Je teste l’application qui rémunère pour regarder des vidéos YouTube.']
    assert wl_card.locator('.playlist-video-meta').all_text_contents() == ['1','3']
    wl_mobile_layout = wl_card.evaluate('''card => {
      const title=card.querySelectorAll('.playlist-video-title')[1],grid=card.parentElement;
      const cardBox=card.getBoundingClientRect(),gridBox=grid.getBoundingClientRect(),titleBox=title.getBoundingClientRect();
      return {cardWidth:cardBox.width,gridWidth:gridBox.width,titleWidth:titleBox.width,fontSize:getComputedStyle(title).fontSize,lineClamp:getComputedStyle(title).webkitLineClamp};
    }''')
    assert wl_mobile_layout['cardWidth'] > wl_mobile_layout['gridWidth'] * .9, wl_mobile_layout
    assert wl_mobile_layout['titleWidth'] > 150, wl_mobile_layout
    assert wl_mobile_layout['fontSize'] == '14px' and wl_mobile_layout['lineClamp'] == '2', wl_mobile_layout
    assert page.locator('#watchLaterPlaylist a[target]').count() == 0
    assert page.locator('#watchLaterPlaylist a[href*="youtube.com"]').count() == 0
    page.locator('#watchLaterPlaylist .playlist-cover').click()
    page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='À regarder plus tard' && document.querySelector('#legacyPlaylistItems a.playlist-video-link')?.dataset.videoId==='watchvideo1'")
    assert page.locator('#legacyPlaylistItems .playlist-video-title').all_text_contents() == ['À voir demain','Je teste l’application qui rémunère pour regarder des vidéos YouTube.']
    assert page.locator('#legacyPlaylistItems .playlist-video-meta').all_text_contents() == ['1','3']
    assert page.locator('#bulkDetailArt').evaluate("node => getComputedStyle(node).display!=='none' && node.getBoundingClientRect().width>0")
    wl_video = page.locator('#legacyPlaylistItems a.playlist-video-link').first
    wl_title = wl_video.locator('.playlist-video-title')
    assert wl_title.inner_text() == 'À voir demain'
    assert wl_title.evaluate("node => getComputedStyle(node).webkitLineClamp") == '2'
    assert wl_video.get_attribute('href') == '#bulkPlayerStage' and wl_video.get_attribute('target') is None
    wl_video.click()
    page.wait_for_function("window.__cuePlayerConfig?.videoId==='watchvideo1'")
    assert 'youtube.com' not in page.url and len(context.pages) == 1
    page.locator('#playlistBackBtn').click()
    page.wait_for_function("!document.querySelector('#libraryHomeView').hidden && document.querySelector('#bulkDetail').hidden")
    assert page.locator('#bulkPlaylistGrid [data-bulk-playlist-id]').count() == 3
    assert page.locator('#bulkPlaylistGrid [data-bulk-playlist-id=WL]').count() == 0
    assert page.get_by_text('Afficher la playlist', exact=True).count() == 0
    assert page.locator('[data-bulk-playlist-id=PLone] .bulk-playlist-title').inner_text() == 'Voyages'
    page.locator('[data-bulk-playlist-id=PLone] .bulk-playlist-title').click()
    page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Voyages' && document.querySelectorAll('#bulkItems li').length===35")
    assert page.locator('#libraryHomeView').is_hidden()
    assert page.locator('#bulkDetail').is_visible()
    assert page.locator('#bulkDetailArt').evaluate("node => getComputedStyle(node).display!=='none' && node.getBoundingClientRect().width>0")
    assert page.locator('[data-bulk-playlist-id=PLone] a[href*="youtube.com"]').count() == 0
    assert 'openPlaylist=PLone' in page.url
    assert page.locator('#bulkPlayerFrame').count() == 0, 'Opening a playlist must not autoplay or load a video'
    assert page.locator('#bulkPlayerStage').get_by_text('La lecture ne démarre pas automatiquement').is_visible()
    assert page.locator('#bulkPlayerTitle').evaluate('node => node.tagName') == 'H2'
    assert page.locator('#bulkPlayerStage').evaluate("node => Boolean(node.compareDocumentPosition(document.querySelector('#bulkPlayerTitle')) & Node.DOCUMENT_POSITION_FOLLOWING)")
    first_video = page.locator('#bulkItems li').first
    video_control = first_video.locator('a.youtube-video-link')
    page.wait_for_function("document.querySelector('#bulkItems a.youtube-video-link')?.dataset.videoId==='bulkvideo00'")
    assert video_control.get_attribute('href') == '#bulkPlayerStage'
    assert video_control.get_attribute('target') is None
    assert video_control.get_attribute('role') == 'button'
    video_control.click()
    page.wait_for_function("document.querySelector('#bulkPlayerFrame') && window.__cuePlayerConfig?.videoId==='bulkvideo00'")
    player_config = page.evaluate('window.__cuePlayerConfig')
    assert player_config['playerVars']['autoplay'] == 0, player_config
    assert player_config['playerVars']['controls'] == 1, player_config
    assert page.locator('#bulkPlayerYoutubeLink').count() == 0
    assert page.locator('#bulkDetail a[href^="https://www.youtube.com/"]').count() == 0
    assert 'youtube.com' not in page.url
    assert len(context.pages) == 1
    assert page.locator('#bulkDetail a[target]').count() == 0
    assert page.locator('#bulkDetail a[href*="youtube.com"]').count() == 0
    page.evaluate('window.__cuePlayerError(101)')
    assert page.locator('#bulkPlayerStatus').get_by_text('Le propriétaire de cette vidéo a désactivé la lecture intégrée', exact=False).is_visible()
    assert 'youtube.com' not in page.url
    page.evaluate('window.__cuePlayerError(150)')
    assert page.locator('#bulkPlayerStatus').get_by_text('Le propriétaire de cette vidéo a désactivé la lecture intégrée', exact=False).is_visible()
    assert 'youtube.com' not in page.url
    mobile_row = page.locator('#bulkItems li').first.evaluate('''li => {
      const link=li.querySelector('.youtube-video-link'),thumb=li.querySelector('.youtube-video-thumb'),title=li.querySelector('.youtube-video-title'),meta=li.querySelector('.bulk-item-meta');
      const image=thumb.getBoundingClientRect(),heading=title.getBoundingClientRect(),details=meta.getBoundingClientRect();
      return {rowDisplay:getComputedStyle(li).display,titleWidth:heading.width,titleLeft:heading.left,thumbRight:image.right,metaLeft:details.left,metaTop:details.top,titleBottom:heading.bottom,titleText:title.textContent,titleFontSize:getComputedStyle(title).fontSize,titleLineClamp:getComputedStyle(title).webkitLineClamp};
    }''')
    assert mobile_row['rowDisplay'] == 'block'
    assert mobile_row['titleWidth'] > 100, mobile_row
    assert mobile_row['titleText'] == 'Vidéo 0 — opinion: Part 2/2, un titre long à lire sur mobile', mobile_row
    assert mobile_row['titleFontSize'] == '14px' and mobile_row['titleLineClamp'] == '2', mobile_row
    assert mobile_row['titleLeft'] >= mobile_row['thumbRight'] - 1, mobile_row
    assert abs(mobile_row['metaLeft'] - mobile_row['titleLeft']) < 4, mobile_row
    assert mobile_row['metaTop'] >= mobile_row['titleBottom'] - 1, mobile_row
    assert page.locator('#bulkItems li').first.inner_text().startswith('Vidéo 0')
    assert page.locator('#bulkItems li').last.inner_text().startswith('Vidéo 34')
    assert page.locator('#legacyPlaylistItems summary').count() == 1
    page.locator('#legacyPlaylistItems summary').click()
    assert page.locator('#legacyPlaylistItems').get_by_text('Ancienne vidéo').is_visible()
    page.locator('#bulkNextBtn').click()
    page.wait_for_function("document.querySelector('#bulkItems li')?.textContent.includes('Vidéo 35')")
    assert page.locator('#bulkItems li').count() == 3
    page.locator('#playlistBackBtn').click()
    page.wait_for_function("!document.querySelector('#libraryHomeView').hidden && document.querySelector('#bulkDetail').hidden")
    page.locator('[data-bulk-playlist-id=PLtwo] .bulk-card-status').click()
    page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Musique' && document.querySelector('#legacyPlaylistItems li')?.textContent.includes('Première chanson')")
    assert page.locator('#legacyPlaylistItems li').all_text_contents()[0].startswith('Première chanson')
    assert page.locator('#legacyPlaylistItems li').all_text_contents()[1].startswith('Deuxième chanson')
    legacy_control = page.locator('#legacyPlaylistItems li').first.locator('a.playlist-video-link')
    page.wait_for_function("document.querySelector('#legacyPlaylistItems a.playlist-video-link')?.dataset.videoId==='musicvideo1'")
    assert legacy_control.get_attribute('href') == '#bulkPlayerStage'
    legacy_control.click()
    page.wait_for_function("window.__cuePlayerConfig?.videoId==='musicvideo1'")
    assert page.locator('#bulkDetail a[href^="https://www.youtube.com/"]').count() == 0
    assert 'youtube.com' not in page.url
    assert len(context.pages) == 1
    page.locator('#playlistBackBtn').click()
    page.wait_for_function("!document.querySelector('#libraryHomeView').hidden && document.querySelector('#bulkDetail').hidden")
    page.locator('[data-bulk-playlist-id=YS] button[data-bulk-view]').first.click()
    page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Shorts enregistrés' && document.querySelector('#legacyPlaylistItems li')?.textContent.includes('Short historique')")
    assert page.locator('#legacyPlaylistItems').get_by_text('Short historique').is_visible()
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Shorts enregistrés' && document.querySelector('#libraryHomeView').hidden && !document.querySelector('#bulkDetail').hidden")
    page.locator('#playlistBackBtn').click()
    page.wait_for_function("!document.querySelector('#libraryHomeView').hidden && document.querySelector('#bulkDetail').hidden")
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
    page.evaluate('''async () => {
      await new Promise((resolve,reject)=>{const request=indexedDB.open('ma-videotheque-db-v1',1);request.onsuccess=()=>{const db=request.result,tx=db.transaction('videos','readwrite');tx.objectStore('videos').put({id:'video-ui-test',url:'https://www.youtube.com/watch?v=mainvideo01',title:'Vidéo de test interne',platform:'youtube',created:Date.now(),thumb:'https://i.ytimg.com/vi/mainvideo01/hqdefault.jpg'});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)};request.onerror=()=>reject(request.error)});
    }''')
    page.reload(wait_until='domcontentloaded')
    page.wait_for_selector('#pairingImportBtn:not([disabled])')
    page.locator('.tab[data-filter="all"]').click()
    page.wait_for_selector('#videoGrid [data-play-video="mainvideo01"]')
    assert page.locator('#videoGrid a[href*="youtube.com"]').count() == 0
    assert page.locator('#videoGrid .video-card-thumbnail').count() == 1
    assert page.locator('#videoGrid .video-title-button').inner_text() == 'Vidéo de test interne'
    main_before = page.evaluate('''async()=>({local:{...localStorage},videos:await new Promise((resolve,reject)=>{const request=indexedDB.open('ma-videotheque-db-v1',1);request.onsuccess=()=>{const db=request.result,tx=db.transaction('videos','readonly'),get=tx.objectStore('videos').getAll();tx.oncomplete=()=>{db.close();resolve(get.result)};tx.onerror=()=>reject(tx.error)};request.onerror=()=>reject(request.error)})})''')
    page.locator('#videoGrid .video-title-button').click()
    page.wait_for_function("window.__cuePlayerConfig?.videoId==='mainvideo01'")
    assert page.locator('#bulkDetail').is_visible()
    assert page.locator('#bulkDetail').evaluate("node => node.classList.contains('single-video')")
    assert page.locator('#bulkDetail .playlist-detail-videos').is_hidden()
    assert 'youtube.com' not in page.url and len(context.pages) == 1
    assert page.locator('#bulkDetail a[href*="youtube.com"]').count() == 0
    main_config = page.evaluate('window.__cuePlayerConfig')
    assert main_config['playerVars']['autoplay'] == 0 and main_config['playerVars']['controls'] == 1
    page.locator('#playlistBackBtn').click()
    page.wait_for_function("!document.querySelector('#libraryHomeView').hidden && document.querySelector('#bulkDetail').hidden")
    main_after = page.evaluate('''async()=>({local:{...localStorage},videos:await new Promise((resolve,reject)=>{const request=indexedDB.open('ma-videotheque-db-v1',1);request.onsuccess=()=>{const db=request.result,tx=db.transaction('videos','readonly'),get=tx.objectStore('videos').getAll();tx.oncomplete=()=>{db.close();resolve(get.result)};tx.onerror=()=>reject(tx.error)};request.onerror=()=>reject(request.error)})})''')
    assert main_before == main_after, 'Lire une vidéo ne doit modifier aucune donnée locale'
    assert not errors, errors
    # Legacy WL data without its metadata row must still render from storage without rewriting it.
    wl_context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    wl_page = wl_context.new_page()
    wl_errors = []
    wl_page.on('pageerror', lambda exc: wl_errors.append(str(exc)))
    wl_page.add_init_script('''(() => {
      localStorage.setItem('ma-videotheque-playlists-v1',JSON.stringify([{id:'PLwl0001',title:'Playlist conservée'}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:WL',JSON.stringify(Array.from({length:185},(_,i)=>({id:String(i+1).padStart(11,'0'),title:'WL vidéo '+(i+1),position:i}))));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLwl0001',JSON.stringify([{id:'other000001',title:'Autre playlist intacte',position:0}]));
    })();''')
    wl_page.goto(url, wait_until='domcontentloaded')
    wl_page.wait_for_selector('#watchLaterPlaylist .playlist-video-item')
    wl_before = wl_page.evaluate('''() => ({lists:localStorage.getItem('ma-videotheque-playlists-v1'),wl:localStorage.getItem('ma-videotheque-playlist-videos-v1:WL'),other:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLwl0001')})''')
    assert wl_page.locator('#watchLaterPlaylist h4').inner_text() == 'À regarder plus tard'
    assert wl_page.locator('#watchLaterPlaylist .playlist-video-item').count() == 185
    assert wl_page.locator('#watchLaterPlaylist').get_by_text('185 vidéos conservées localement').is_visible()
    assert wl_page.locator('#watchLaterPlaylist .playlist-video-item').first.inner_text().startswith('WL vidéo 1')
    assert wl_page.locator('#watchLaterPlaylist .playlist-video-item').last.inner_text().startswith('WL vidéo 185')
    assert not wl_page.locator('#playlistEmpty').is_visible()
    assert wl_page.locator('#bulkPlaylistGrid [data-bulk-playlist-id=WL]').count() == 0
    assert wl_page.locator('#bulkPlaylistGrid [data-bulk-playlist-id=PLwl0001]').count() == 1
    wl_after = wl_page.evaluate('''() => ({lists:localStorage.getItem('ma-videotheque-playlists-v1'),wl:localStorage.getItem('ma-videotheque-playlist-videos-v1:WL'),other:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLwl0001')})''')
    assert wl_before == wl_after, 'Rendering legacy WL data must not modify browser storage'
    assert not wl_errors, wl_errors
    wl_context.close()
    # Confirmed same-playlist case: collapse multiple cards and migrate both legacy and IndexedDB contents.
    merge_context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    merge_page = merge_context.new_page()
    merge_errors = []
    merge_page.on('pageerror', lambda exc: merge_errors.append(str(exc)))
    merge_page.add_init_script('''(() => {
      const lists=[{id:'PLshorts0001',title:'Shorts enregistrés',videoCount:3},{id:'PLshorts0002',title:'SHORTS ENREGISTRÉS',videoCount:3},{id:'YS',title:'Shorts enregistrés',videoCount:3},{id:'PLother0001',title:'Musique'},{id:'WL',title:'À regarder plus tard'}];
      localStorage.setItem('ma-videotheque-playlists-v1',JSON.stringify(lists));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLshorts0001',JSON.stringify([{id:'prevideo001',title:'Déjà présente',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLshorts0002',JSON.stringify([{id:'legacy00002',title:'Short du doublon 2',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:YS',JSON.stringify([{id:'short000001',title:'Short historique',position:0},{id:'short000004',title:'Autre short historique',position:1}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLother0001',JSON.stringify([{id:'other000001',title:'Musique à garder',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:WL',JSON.stringify([{id:'watchvideo1',title:'À voir demain',position:0}]));
    })();''')
    merge_page.goto(url + '#ys-inline=defer', wait_until='domcontentloaded')
    merge_page.wait_for_selector('#pairingImportBtn:not([disabled])')
    merge_page.wait_for_function("document.querySelector('#playlistStatus').textContent.includes('Transfert YS retiré de l’URL mais non importé')")
    merge_page.evaluate('''async () => {
      await new Promise((resolve,reject)=>{const req=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);req.onsuccess=()=>{const db=req.result,tx=db.transaction(['playlists','items'],'readwrite'),meta=tx.objectStore('playlists'),items=tx.objectStore('items');
        for(const id of ['PLshorts0001','PLshorts0002','YS','PLother0001'])meta.put({playlistId:id,title:id==='PLother0001'?'Musique':'Shorts enregistrés',status:'complete',nextPageToken:''});
        const rows=[['PLshorts0001','target0','bulkshort01',0],['PLshorts0002','source0','bulkshort01',0],['PLshorts0002','source1','bulkshort02',1],['YS','ys0','bulkshort02',0],['YS','ys1','bulkshort03',1],['PLother0001','other0','other000002',0]];
        for(const [playlistId,itemKey,videoId,position] of rows)items.put({playlistId,itemKey,videoId,title:videoId,position,sortPosition:position});
        tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)};req.onerror=()=>reject(req.error)});
    }''')
    fragment = merge_page.evaluate('''async () => {
      const payload={version:1,playlistId:'YS',title:'Shorts enregistrés',reportedCount:3,videos:[
        {id:'short000001',title:'Short 1',position:0},{id:'short000002',title:'Short 2',position:1},{id:'short000003',title:'Short 3',position:2}
      ]};
      const keyBytes=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12));
      const key=await crypto.subtle.importKey('raw',keyBytes,{name:'AES-GCM'},false,['encrypt']);
      const zipped=await new Response(new Blob([JSON.stringify(payload)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,zipped);
      const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
      const fragment='ys-inline='+['gz1',b64url(keyBytes),b64url(iv),b64url(ciphertext)].join('.');
      location.hash=fragment;
      return fragment;
    }''')
    merge_page.wait_for_function("document.querySelector('#playlistStatus').textContent.includes('dans la playlist existante')")
    status = merge_page.locator('#playlistStatus').inner_text()
    assert 'dans la playlist existante' in status, status
    merge_page.wait_for_function("document.querySelector('#bulkPlaylistGrid [data-bulk-playlist-id=\\\"PLshorts0001\\\"]') && !document.querySelector('#bulkPlaylistGrid [data-bulk-playlist-id=\\\"PLshorts0002\\\"]') && !document.querySelector('#bulkPlaylistGrid [data-bulk-playlist-id=\\\"YS\\\"]')")
    merged = merge_page.evaluate('''async () => ({
      lists:JSON.parse(localStorage.getItem('ma-videotheque-playlists-v1')),
      target:JSON.parse(localStorage.getItem('ma-videotheque-playlist-videos-v1:PLshorts0001')),
      source2:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLshorts0002'),
      ys:localStorage.getItem('ma-videotheque-playlist-videos-v1:YS'),
      other:JSON.parse(localStorage.getItem('ma-videotheque-playlist-videos-v1:PLother0001')),
      wl:JSON.parse(localStorage.getItem('ma-videotheque-playlist-videos-v1:WL')),
      status:document.querySelector('#playlistStatus').textContent,
      bulk:await new Promise((resolve,reject)=>{const r=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction(['playlists','items'],'readonly'),m=tx.objectStore('playlists').getAll(),i=tx.objectStore('items').getAll();tx.oncomplete=()=>{db.close();resolve({meta:m.result,items:i.result})};tx.onerror=()=>reject(tx.error)}})
    })''')
    assert [row['id'] for row in merged['lists']] == ['PLshorts0001','PLother0001','WL']
    assert merged['target'] is None and merged['source2'] is None
    assert merged['ys'] is None
    assert merged['other'] == [{'id':'other000001','title':'Musique à garder','position':0}]
    assert merged['wl'] == [{'id':'watchvideo1','title':'À voir demain','position':0}]
    assert sorted(row['videoId'] for row in merged['bulk']['items'] if row['playlistId']=='PLshorts0001') == sorted(['bulkshort01','bulkshort02','bulkshort03','prevideo001','legacy00002','short000001','short000004','short000002','short000003'])
    assert len([row for row in merged['bulk']['items'] if row['playlistId']=='PLshorts0001']) == 9
    assert not [row for row in merged['bulk']['items'] if row['playlistId'] in ['PLshorts0002','YS']]
    assert not [row for row in merged['bulk']['meta'] if row['playlistId'] in ['PLshorts0002','YS']]
    assert [row['videoId'] for row in merged['bulk']['items'] if row['playlistId']=='PLother0001'] == ['other000002']
    assert '2 nouvelle(s) ajoutée(s)' in merged['status'] and '1 déjà présente(s)' in merged['status'] and '9 au total' in merged['status']
    assert '2 groupe(s) Shorts confirmé(s) identique(s)' in merged['status']
    assert not merge_errors, merge_errors
    # Startup consolidation runs on ordinary loads but skips any page that arrives with a YS transfer query.
    startup_context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    startup_page = startup_context.new_page()
    startup_errors = []
    startup_page.on('pageerror', lambda exc: startup_errors.append(str(exc)))
    startup_page.add_init_script('''(() => {
      localStorage.setItem('ma-videotheque-playlists-v1',JSON.stringify([
        {id:'PLking0001',title:'The king speech make it England',videoCount:1},{id:'PLauto0001',title:'Shorts enregistrés',videoCount:3},{id:'PLauto0002',title:'Titre local divergent',videoCount:3},
        {id:'YS',title:'Shorts enregistrés',videoCount:3},{id:'PLmusic0001',title:'Musique'},{id:'WL',title:'À regarder plus tard'}
      ]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLking0001',JSON.stringify([{id:'legacyid004',title:'Short à conserver du groupe mal libellé',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLauto0001',JSON.stringify([{id:'legacyid001',title:'Short legacy cible',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLauto0002',JSON.stringify([{id:'legacyid002',title:'Short legacy doublon',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:YS',JSON.stringify([{id:'legacyid003',title:'Short legacy YS',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLmusic0001',JSON.stringify([{id:'musiclegacy1',title:'Musique locale',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:WL',JSON.stringify(Array.from({length:185},(_,i)=>({id:String(i+1).padStart(11,'0'),title:'WL vidéo '+(i+1),position:i}))));
    })();''')
    startup_page.goto(url + '?ys-file=not-a-valid-transfer', wait_until='domcontentloaded')
    startup_page.wait_for_selector('#pairingImportBtn:not([disabled])')
    startup_page.wait_for_function("document.querySelector('#playlistStatus').textContent.includes('Transfert YS retiré de l’URL mais non importé')")
    assert startup_page.locator('#bulkPlaylistGrid [data-bulk-playlist-id]').count() == 5, 'An incoming YS query must skip startup consolidation'
    assert 'Transfert YS retiré de l’URL mais non importé' in startup_page.locator('#bulkStatus').inner_text()
    startup_page.evaluate('''async () => {
      await new Promise((resolve,reject)=>{const req=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);req.onsuccess=()=>{const db=req.result,tx=db.transaction(['playlists','items'],'readwrite'),meta=tx.objectStore('playlists'),items=tx.objectStore('items');
        for(const id of ['PLauto0001','PLauto0002','PLking0001','YS','PLmusic0001'])meta.put({playlistId:id,title:id==='PLmusic0001'?'Musique':id==='PLking0001'?'The king speech make it England':'Shorts enregistrés',status:'complete',nextPageToken:''});
        const rows=[['PLauto0001','target0','bulkauto001',0],['PLauto0002','source0','bulkauto001',0],['PLauto0002','source1','bulkauto002',1],['PLking0001','king0','bulkking001',0],['YS','ys0','bulkauto003',0],['YS','ys1','bulkauto004',1],['PLmusic0001','music0','musicvideo1',0]];
        for(const [playlistId,itemKey,videoId,position] of rows)items.put({playlistId,itemKey,videoId,title:videoId,position,sortPosition:position});
        tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)};req.onerror=()=>reject(req.error)});
    }''')
    wl_startup_before = startup_page.evaluate("localStorage.getItem('ma-videotheque-playlist-videos-v1:WL')")
    music_startup_before = startup_page.evaluate("localStorage.getItem('ma-videotheque-playlist-videos-v1:PLmusic0001')")
    startup_page.reload(wait_until='domcontentloaded')
    startup_page.wait_for_function("document.querySelectorAll('#bulkPlaylistGrid [data-bulk-playlist-id]').length===3 && document.querySelectorAll('#bulkPlaylistGrid h4').length===3 && JSON.parse(localStorage.getItem('ma-videotheque-playlists-v1')).length===4")
    assert startup_page.locator('#playlistCount').inner_text() == '3 playlists'
    assert startup_page.locator('#bulkPlaylistGrid h4').all_text_contents() == ['The King','Shorts enregistrés','Musique']
    assert startup_page.locator('#playlistGrid .playlist-video-item').count() == 185
    assert startup_page.locator('#playlistGrid').get_by_text('185 vidéos conservées localement').is_visible()
    startup_after = startup_page.evaluate('''async () => ({
      lists:JSON.parse(localStorage.getItem('ma-videotheque-playlists-v1')),
      wl:localStorage.getItem('ma-videotheque-playlist-videos-v1:WL'),
      musicSnapshot:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLmusic0001'),
      shortsSnapshots:['PLauto0001','PLauto0002','PLking0001','YS'].map(id=>localStorage.getItem('ma-videotheque-playlist-videos-v1:'+id)),
      bulk:await new Promise((resolve,reject)=>{const r=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction(['playlists','items'],'readonly'),m=tx.objectStore('playlists').getAll(),i=tx.objectStore('items').getAll();tx.oncomplete=()=>{db.close();resolve({meta:m.result,items:i.result})};tx.onerror=()=>reject(tx.error)}})
    })''')
    assert [(row['id'],row['title']) for row in startup_after['lists']] == [('PLking0001','The King'),('PLauto0001','Shorts enregistrés'),('PLmusic0001','Musique'),('WL','À regarder plus tard')]
    assert startup_after['wl'] == wl_startup_before
    assert startup_after['musicSnapshot'] == music_startup_before
    assert startup_after['shortsSnapshots'][0:2] == [None,None]
    assert startup_after['shortsSnapshots'][2] is not None and 'legacyid004' in startup_after['shortsSnapshots'][2]
    assert startup_after['shortsSnapshots'][3] is None
    assert sorted(row['videoId'] for row in startup_after['bulk']['items'] if row['playlistId']=='PLauto0001') == sorted(['bulkauto001','bulkauto002','bulkauto003','bulkauto004','legacyid001','legacyid002','legacyid003'])
    assert len([row for row in startup_after['bulk']['items'] if row['playlistId']=='PLauto0001']) == 7
    assert [row['videoId'] for row in startup_after['bulk']['items'] if row['playlistId']=='PLking0001'] == ['bulkking001']
    assert [row['title'] for row in startup_after['bulk']['meta'] if row['playlistId']=='PLking0001'] == ['The King']
    assert not [row for row in startup_after['bulk']['items'] if row['playlistId'] in ['PLauto0002','YS']]
    assert not [row for row in startup_after['bulk']['meta'] if row['playlistId'] in ['PLauto0002','YS']]
    assert [row['videoId'] for row in startup_after['bulk']['items'] if row['playlistId']=='PLmusic0001'] == ['musicvideo1']
    assert not startup_errors, startup_errors
    startup_context.close()
    # If local list rows disappear, recover The King and Shorts as separate groups from their metadata.
    recovery_context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    recovery_page = recovery_context.new_page()
    recovery_errors = []
    recovery_page.on('pageerror', lambda exc: recovery_errors.append(str(exc)))
    recovery_page.add_init_script('''(() => {
      localStorage.setItem('ma-videotheque-playlists-v1',JSON.stringify([{id:'PLmusic0001',title:'Musique'},{id:'WL',title:'À regarder plus tard'}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLmusic0001',JSON.stringify([{id:'musiclegacy1',title:'Musique locale conservée',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLking0001',JSON.stringify([{id:'legacyid004',title:'Short local conservé',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:YS',JSON.stringify([{id:'legacyid005',title:'Shorts local conservé',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:WL',JSON.stringify(Array.from({length:185},(_,i)=>({id:String(i+1).padStart(11,'0'),title:'WL vidéo '+(i+1),position:i}))));
    })();''')
    recovery_page.goto(url, wait_until='domcontentloaded')
    recovery_page.wait_for_selector('#pairingImportBtn:not([disabled])')
    recovery_page.evaluate('''async () => {
      await new Promise((resolve,reject)=>{const request=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);request.onsuccess=()=>{const db=request.result,tx=db.transaction(['playlists','items'],'readwrite'),meta=tx.objectStore('playlists'),items=tx.objectStore('items');
        meta.put({playlistId:'PLking0001',title:'The king speech make it England',status:'error',receivedLastRun:1,errorMessage:'Lecture interrompue'});
        meta.put({playlistId:'YS',title:'Shorts enregistrés',status:'complete',receivedLastRun:1});
        meta.put({playlistId:'PLmusic0001',title:'Musique',status:'complete',receivedLastRun:1});
        items.put({playlistId:'PLking0001',itemKey:'king0',videoId:'bulkking001',title:'Short vidéo conservé',position:0,sortPosition:0});
        items.put({playlistId:'YS',itemKey:'shorts0',videoId:'shortvid001',title:'Vidéo Shorts conservée',position:0,sortPosition:0});
        items.put({playlistId:'PLmusic0001',itemKey:'music0',videoId:'musicvideo1',title:'Musique vidéo',position:0,sortPosition:0});
        tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)};request.onerror=()=>reject(request.error)});
    }''')
    recovery_before = recovery_page.evaluate('''async () => ({
      lists:JSON.parse(localStorage.getItem('ma-videotheque-playlists-v1')),
      wl:localStorage.getItem('ma-videotheque-playlist-videos-v1:WL'),
      music:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLmusic0001'),
      kingSnapshot:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLking0001'),
      shortsSnapshot:localStorage.getItem('ma-videotheque-playlist-videos-v1:YS')
    })''')
    recovery_page.reload(wait_until='domcontentloaded')
    recovery_page.wait_for_function("document.querySelector('#bulkPlaylistGrid [data-bulk-playlist-id=\\\"PLking0001\\\"] h4')?.textContent==='The King' && document.querySelector('#bulkPlaylistGrid [data-bulk-playlist-id=\\\"YS\\\"] h4')?.textContent==='Shorts enregistrés' && document.querySelectorAll('#bulkPlaylistGrid [data-bulk-playlist-id]').length===3")
    assert recovery_page.locator('#playlistCount').inner_text() == '3 playlists'
    assert recovery_page.locator('#bulkPlaylistGrid [data-bulk-playlist-id=PLking0001] h4').inner_text() == 'The King'
    assert recovery_page.locator('#bulkPlaylistGrid [data-bulk-playlist-id=YS] h4').inner_text() == 'Shorts enregistrés'
    assert set(recovery_page.locator('#bulkPlaylistGrid h4').all_text_contents()) == {'The King','Musique','Shorts enregistrés'}
    assert recovery_page.locator('#watchLaterPlaylist .playlist-video-item').count() == 185
    recovery_page.locator('[data-bulk-playlist-id=PLking0001] [data-bulk-view]').first.click()
    recovery_page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='The King' && Array.from(document.querySelectorAll('#bulkItems a')).some(a=>a.dataset.videoId==='bulkking001'&&a.getAttribute('href')==='#bulkPlayerStage')")
    recovery_page.locator('#playlistBackBtn').click()
    recovery_page.wait_for_function("!document.querySelector('#libraryHomeView').hidden && document.querySelector('#bulkDetail').hidden")
    recovery_page.locator('[data-bulk-playlist-id=YS] [data-bulk-view]').first.click()
    recovery_page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Shorts enregistrés' && Array.from(document.querySelectorAll('#bulkItems a')).some(a=>a.dataset.videoId==='shortvid001'&&a.getAttribute('href')==='#bulkPlayerStage')")
    recovery_after = recovery_page.evaluate('''async () => ({
      lists:JSON.parse(localStorage.getItem('ma-videotheque-playlists-v1')),
      wl:localStorage.getItem('ma-videotheque-playlist-videos-v1:WL'),
      music:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLmusic0001'),
      kingSnapshot:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLking0001'),
      shortsSnapshot:localStorage.getItem('ma-videotheque-playlist-videos-v1:YS'),
      bulk:await new Promise((resolve,reject)=>{const request=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);request.onsuccess=()=>{const db=request.result,tx=db.transaction(['playlists','items'],'readonly'),m=tx.objectStore('playlists').getAll(),i=tx.objectStore('items').getAll();tx.oncomplete=()=>{db.close();resolve({meta:m.result,items:i.result})};tx.onerror=()=>reject(tx.error)}})
    })''')
    assert {(row['id'],row['title']) for row in recovery_after['lists']} == {('PLmusic0001','Musique'),('WL','À regarder plus tard'),('PLking0001','The King'),('YS','Shorts enregistrés')}
    assert recovery_after['wl'] == recovery_before['wl']
    assert recovery_after['music'] == recovery_before['music']
    assert recovery_after['kingSnapshot'] == recovery_before['kingSnapshot']
    assert recovery_after['shortsSnapshot'] == recovery_before['shortsSnapshot']
    assert [row['title'] for row in recovery_after['bulk']['meta'] if row['playlistId']=='PLking0001'] == ['The King']
    assert [row['title'] for row in recovery_after['bulk']['meta'] if row['playlistId']=='YS'] == ['Shorts enregistrés']
    assert [row['videoId'] for row in recovery_after['bulk']['items'] if row['playlistId']=='PLking0001'] == ['bulkking001']
    assert [row['videoId'] for row in recovery_after['bulk']['items'] if row['playlistId']=='YS'] == ['shortvid001']
    assert [row['videoId'] for row in recovery_after['bulk']['items'] if row['playlistId']=='PLmusic0001'] == ['musicvideo1']
    assert not recovery_errors, recovery_errors
    recovery_context.close()
    # Restore The King after a failed Shorts import and move only the verified King speech out of Shorts.
    public_recovery_context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    public_recovery_page = public_recovery_context.new_page()
    public_recovery_errors = []
    public_recovery_page.on('pageerror', lambda exc: public_recovery_errors.append(str(exc)))
    public_recovery_page.add_init_script('''(() => {
      localStorage.setItem('ma-videotheque-playlists-v1',JSON.stringify([{id:'YS',title:'Shorts enregistrés'},{id:'PLmusic0001',title:'Musique'},{id:'WL',title:'À regarder plus tard'}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:YS',JSON.stringify([{id:'shortlegacy1',title:'Short local à conserver',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLmusic0001',JSON.stringify([{id:'musiclegacy1',title:'Musique à garder',position:0}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:WL',JSON.stringify(Array.from({length:185},(_,i)=>({id:String(i+1).padStart(11,'0'),title:'WL vidéo '+(i+1),position:i}))));
    })();''')
    public_recovery_page.goto(url, wait_until='domcontentloaded')
    public_recovery_page.wait_for_selector('#pairingImportBtn:not([disabled])')
    public_recovery_page.evaluate('''async () => {
      await new Promise((resolve,reject)=>{const request=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);request.onsuccess=()=>{const db=request.result,tx=db.transaction(['playlists','items'],'readwrite');
        tx.objectStore('playlists').put({playlistId:'YS',title:'Shorts enregistrés',status:'error',nextPageToken:'',receivedLastRun:0,errorMessage:'Erreur temporaire YouTube API HTTP 500 (backendError).',updatedAt:Date.now()});
        tx.objectStore('items').put({playlistId:'YS',itemKey:'short-error-king',title:'"The King" - The Speech - Make it England',videoId:'jUI6jGHsnBg',position:0,sortPosition:0,addedAt:'',videoPublishedAt:'',receivedAt:Date.now()});
        tx.objectStore('items').put({playlistId:'YS',itemKey:'short-error-other',title:'Short vidéo à conserver',videoId:'shortvid001',position:1,sortPosition:1,addedAt:'',videoPublishedAt:'',receivedAt:Date.now()});
        tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)};request.onerror=()=>reject(request.error)});
    }''')
    public_recovery_page.reload(wait_until='domcontentloaded')
    public_recovery_page.wait_for_selector('#pairingImportBtn:not([disabled])')
    public_recovery_page.wait_for_function("document.querySelector('#bulkPlaylistGrid [data-bulk-playlist-id=\\\"PLEx_gfBRxPGI\\\"] h4')?.textContent==='The King' && document.querySelectorAll('#bulkPlaylistGrid [data-bulk-playlist-id]').length===3")
    assert public_recovery_page.locator('#playlistCount').inner_text() == '3 playlists'
    assert set(public_recovery_page.locator('#bulkPlaylistGrid h4').all_text_contents()) == {'The King','Musique','Shorts enregistrés'}
    assert public_recovery_page.locator('#bulkPlaylistGrid [data-bulk-playlist-id=PLEx_gfBRxPGI]').get_by_text('1 vidéo').count() == 1
    assert public_recovery_page.locator('#watchLaterPlaylist .playlist-video-item').count() == 185
    assert 'Les contenus déjà enregistrés restent disponibles' in public_recovery_page.locator('#bulkStatus').inner_text()
    assert 'Aucun contenu de playlist' not in public_recovery_page.locator('#bulkStatus').inner_text()
    public_recovery_page.locator('[data-bulk-playlist-id=PLEx_gfBRxPGI] [data-bulk-view]').first.click()
    public_recovery_page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='The King' && Array.from(document.querySelectorAll('#bulkItems a')).some(a=>a.dataset.videoId==='jUI6jGHsnBg'&&a.getAttribute('href')==='#bulkPlayerStage')")
    public_recovery_page.locator('#playlistBackBtn').click()
    public_recovery_page.wait_for_function("!document.querySelector('#libraryHomeView').hidden && document.querySelector('#bulkDetail').hidden")
    public_recovery_page.locator('[data-bulk-playlist-id=YS] [data-bulk-view]').first.click()
    public_recovery_page.wait_for_function("document.querySelector('#bulkDetailTitle').textContent==='Shorts enregistrés' && Array.from(document.querySelectorAll('#bulkItems a')).some(a=>a.dataset.videoId==='shortvid001'&&a.getAttribute('href')==='#bulkPlayerStage')")
    public_recovery_after = public_recovery_page.evaluate('''async () => ({
      lists:JSON.parse(localStorage.getItem('ma-videotheque-playlists-v1')),
      shorts:localStorage.getItem('ma-videotheque-playlist-videos-v1:YS'),
      music:localStorage.getItem('ma-videotheque-playlist-videos-v1:PLmusic0001'),
      wl:localStorage.getItem('ma-videotheque-playlist-videos-v1:WL'),
      bulk:await new Promise((resolve,reject)=>{const request=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);request.onsuccess=()=>{const db=request.result,tx=db.transaction(['playlists','items'],'readonly'),m=tx.objectStore('playlists').getAll(),i=tx.objectStore('items').getAll();tx.oncomplete=()=>{db.close();resolve({meta:m.result,items:i.result})};tx.onerror=()=>reject(tx.error)}})
    })''')
    assert ('PLEx_gfBRxPGI','The King') in {(row['id'],row['title']) for row in public_recovery_after['lists']}
    assert json.loads(public_recovery_after['shorts']) == [{'id':'shortlegacy1','title':'Short local à conserver','position':0}]
    assert json.loads(public_recovery_after['music']) == [{'id':'musiclegacy1','title':'Musique à garder','position':0}]
    assert len(json.loads(public_recovery_after['wl'])) == 185
    assert [row['videoId'] for row in public_recovery_after['bulk']['items'] if row['playlistId']=='PLEx_gfBRxPGI'] == ['jUI6jGHsnBg']
    assert [row['title'] for row in public_recovery_after['bulk']['meta'] if row['playlistId']=='PLEx_gfBRxPGI'] == ['The King']
    assert [row['videoId'] for row in public_recovery_after['bulk']['items'] if row['playlistId']=='YS'] == ['shortvid001']
    assert not any(row['playlistId']=='YS' and row['videoId']=='jUI6jGHsnBg' for row in public_recovery_after['bulk']['items'])
    shorts_meta=next(row for row in public_recovery_after['bulk']['meta'] if row['playlistId']=='YS')
    assert shorts_meta['status']=='error' and shorts_meta['receivedLastRun']==0 and 'HTTP 500' in shorts_meta['errorMessage']
    assert not public_recovery_errors, public_recovery_errors
    public_recovery_context.close()
    # A short encrypted link must import 370 titled videos into the existing Shorts group,
    # preserve a preexisting bulk item and other playlists, and persist after a reload.
    file_context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)
    file_page = file_context.new_page()
    file_errors = []
    file_page.on('pageerror', lambda exc: file_errors.append(str(exc)))
    file_page.goto(url, wait_until='domcontentloaded')
    file_page.wait_for_selector('#pairingImportBtn:not([disabled])')
    file_page.evaluate('''async () => {
      localStorage.setItem('ma-videotheque-playlists-v1',JSON.stringify([{id:'YS',title:'Shorts enregistrés'},{id:'PLEx_gfBRxPGI',title:'The King'},{id:'PLmusic0001',title:'Musique'},{id:'WL',title:'À regarder plus tard'}]));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:WL',JSON.stringify(Array.from({length:185},(_,i)=>({id:String(i+1).padStart(11,'0'),title:'WL vidéo '+(i+1),position:i}))));
      localStorage.setItem('ma-videotheque-playlist-videos-v1:PLmusic0001',JSON.stringify([{id:'musiclegacy',title:'Musique à garder',position:0}]));
      await new Promise((resolve,reject)=>{const req=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);req.onsuccess=()=>{const db=req.result,tx=db.transaction(['playlists','items'],'readwrite'),meta=tx.objectStore('playlists'),items=tx.objectStore('items');
        meta.put({playlistId:'YS',title:'Shorts enregistrés',status:'error',receivedLastRun:0,errorMessage:'HTTP 500 backendError'});
        items.put({playlistId:'YS',itemKey:'kept',videoId:'shortkept01',title:'Short conservé',position:0,sortPosition:0});
        items.put({playlistId:'PLEx_gfBRxPGI',itemKey:'king',videoId:'jUI6jGHsnBg',title:'The King Speech',position:0,sortPosition:0});
        tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)};req.onerror=()=>reject(req.error)});
    }''')
    fixture_rows=[{'id':str(i).zfill(11),'title':f'Titre YouTube {i}','position':i} for i in range(370)]
    fixture={'version':1,'playlistId':'YS','title':'Shorts enregistrés','reportedCount':391,'videos':fixture_rows}
    key,iv=os.urandom(32),os.urandom(12)
    cipher=AESGCM(key).encrypt(iv,gzip.compress(json.dumps(fixture,ensure_ascii=False).encode()),None)
    b64=lambda data:base64.urlsafe_b64encode(data).decode().rstrip('=')
    envelope={'format':'gz1','iv':b64(iv),'ciphertext':b64(cipher)}
    file_context.route('**/ys-transfer/11111111-1111-4111-8111-111111111111.json',lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps(envelope)))
    file_page.goto(url+'?file-test&ys-file=11111111-1111-4111-8111-111111111111.'+b64(key),wait_until='domcontentloaded')
    file_page.wait_for_function("document.querySelector('#playlistStatus').textContent.includes('370 vidéo(s) reçue(s)')")
    assert 'partiel' in file_page.locator('#playlistStatus').inner_text()
    assert '370 vidéo(s) reçue(s)' in file_page.locator('#bulkStatus').inner_text() and 'HTTP 500' not in file_page.locator('#bulkStatus').inner_text()
    file_page.wait_for_function("document.querySelector('#bulkPlaylistGrid [data-bulk-playlist-id=YS]')?.textContent.includes('371 vidéos')")
    file_page.reload(wait_until='domcontentloaded')
    file_page.wait_for_function("document.querySelector('#bulkPlaylistGrid [data-bulk-playlist-id=YS]')?.textContent.includes('371 vidéos')")
    saved=file_page.evaluate('''async()=>({lists:JSON.parse(localStorage.getItem('ma-videotheque-playlists-v1')),wl:JSON.parse(localStorage.getItem('ma-videotheque-playlist-videos-v1:WL')),music:JSON.parse(localStorage.getItem('ma-videotheque-playlist-videos-v1:PLmusic0001')),items:await new Promise((resolve,reject)=>{const r=indexedDB.open('ma-videotheque-playlists-bulk-v1',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction('items','readonly'),q=tx.objectStore('items').getAll();tx.oncomplete=()=>{db.close();resolve(q.result)};tx.onerror=()=>reject(tx.error)}})})''')
    assert not file_page.evaluate("new URLSearchParams(location.search).has('ys-file')"), 'Le lien privé doit être retiré de l’adresse après usage'
    shorts=[row for row in saved['items'] if row['playlistId']=='YS']
    assert len(shorts)==371 and any(row['videoId']=='shortkept01' for row in shorts)
    assert all(any(stored['videoId']==row['id'] and stored['title']==row['title'] for stored in shorts) for row in fixture_rows)
    assert [row['videoId'] for row in saved['items'] if row['playlistId']=='PLEx_gfBRxPGI']==['jUI6jGHsnBg']
    assert len(saved['wl'])==185 and saved['music']==[{'id':'musiclegacy','title':'Musique à garder','position':0}]
    assert [row['title'] for row in saved['lists']]==['Shorts enregistrés','The King','Musique','À regarder plus tard']
    assert not file_errors, file_errors
    file_context.close()
    print('PASS: import privé de 370 Shorts avec titres et maintien après rechargement ; The King, autres vidéos/playlists et 185 WL préservées')
    browser.close()
server.shutdown()
