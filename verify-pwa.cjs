'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const origin = 'http://127.0.0.1:18765';
  const server = spawn(process.execPath, ['server.cjs'], { cwd: __dirname, env: { ...process.env, AETHELGATE_PORT: '18765' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser, socket;
  try {
    let available = false;
    for (let i = 0; i < 60; i++) { try { available = (await fetch(origin)).ok; if (available) break; } catch {} await wait(100); }
    assert(available, 'No se pudo conectar al servidor de prueba local.');
    const manifest = await (await fetch(origin + '/manifest.webmanifest')).json();
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.orientation, 'landscape');
    const context = { self: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'precache-manifest.js'), 'utf8'), context);
    for (const file of context.self.AETHELGATE_ASSETS) assert.equal((await fetch(new URL(file, origin))).status, 200, file);
    assert.equal((await fetch(origin + '/server.cjs')).status, 404);
    console.log('Servidor: manifiesto y todos los recursos disponibles.');
    const profile = path.join(os.tmpdir(), 'aethelgate-pwa-check-' + Date.now());
    const edge = process.env.AETHELGATE_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    const endpoint = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(Error('El navegador no inició CDP: ' + log.slice(-500))), 20000);
      browser.stderr.on('data', chunk => { log += chunk; const match = log.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timer); resolve(match[1]); } });
      browser.on('error', error => { clearTimeout(timer); reject(error); });
    });
    socket = new WebSocket(endpoint);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let sequence = 0;
    const pending = new Map();
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const operation = pending.get(message.id); pending.delete(message.id);
      if (message.error) operation.reject(Error(JSON.stringify(message.error))); else operation.resolve(message.result);
    };
    const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++sequence; pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params = {}) => cdp(method, params, sessionId);
    const evaluate = async expression => {
      const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 20000 });
      if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    await call('Page.enable'); await call('Network.enable');
    await call('Page.navigate', { url: origin });
    let ready = false;
    for (let i = 0; i < 100; i++) {
      await wait(100);
      if (await evaluate('Boolean(document.querySelector("[data-action=enter-guest]"))')) {
        await evaluate('document.querySelector("[data-action=enter-guest]").click(); true');
      }
      ready = await evaluate('Boolean(document.querySelector("[data-action=choose-deck]"))');
      if (ready) break;
    }
    assert(ready, 'Pantalla inicial');
    if(process.env.AETHELGATE_SCREENSHOT){
      await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
      await evaluate('Promise.all([...document.images].map(img=>img.decode().catch(()=>{})))');
      const shot=await call('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(process.env.AETHELGATE_SCREENSHOT,Buffer.from(shot.data,'base64'));
    }
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert(await evaluate('document.documentElement.scrollWidth<=innerWidth'), 'Selector adaptable a pantalla estrecha');
    await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await evaluate('(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(r=>navigator.serviceWorker.addEventListener("controllerchange",r,{once:true}));return true})()');
    const cached = await evaluate('(async()=>{const names=await caches.keys();const cache=await caches.open(names.find(n=>n.startsWith("aethelgate-offline-")));return (await cache.keys()).length})()');
    assert.equal(cached, context.self.AETHELGATE_ASSETS.length);
    const audit = await call('Page.getAppManifest'); assert(!audit.errors?.length, JSON.stringify(audit.errors));
    const visible = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.getClientRects().length > 0`);
    const viewport = (width, height, mobile) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await viewport(800, 1000, false);
    assert(await visible('.app-shell'), 'El escritorio puede usar una ventana vertical');
    await viewport(1280, 900, false);
    console.log('Navegador: service worker activo; ' + cached + ' archivos guardados sin conexión.');
    await call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await call('Page.reload'); ready = false;
    for (let i = 0; i < 100; i++) { await wait(100); try { ready = await evaluate('document.readyState==="complete"&&Boolean(document.querySelector("[data-action=choose-deck]"))'); if (ready) break; } catch {} }
    assert(ready, 'Recarga sin conexión');
    await evaluate('document.querySelector("[data-action=choose-deck][data-id=drkonic]").click(); true');
    const drkonicArtifacts = ["grimorio-de-los-secretos","lanza-llameante","gran-martillo-de-guerra","espada-de-drkonia","manto-de-proteccion","hombreras-de-adamantita","dagas-dobles"];
    const availableArtifacts = await evaluate(`Promise.all(${JSON.stringify(drkonicArtifacts)}.map(async id => {
      const image = document.querySelector('[data-catalog-id="' + id + '"] img');
      if (!image) return false;
      await image.decode();
      return image.naturalWidth > 0;
    }))`);
    assert.deepEqual(availableArtifacts, drkonicArtifacts.map(() => true), 'Los Artefactos Drkónics se cargan sin conexión');
    await evaluate('document.querySelector("[data-action=back-deck-list]").click(); true');
    assert(await evaluate('!document.querySelector("[data-action=confirm-deck]")'), 'La selección de deck no muestra el botón redundante');
    await evaluate("document.querySelector('[data-action=\"choose-deck\"][data-id=\"ethari\"]').click();true");
    assert(await evaluate('!!document.querySelector(".deck-manager-detail")&&!document.querySelector("[data-action=play-deck]").disabled'), 'El gestor ofrece jugar con el deck Ethari');
    await evaluate('document.querySelector("[data-action=play-deck]").click();true');
    const ethariCards=await evaluate('[...document.querySelectorAll(".resonant-choice[data-action=toggle-team]")].map(e=>e.dataset.id)');
    assert.deepEqual(ethariCards,['aethyr','aethlysiel','ilyrion','saevelyn','vaelthara']);
    assert.equal(await evaluate('document.querySelectorAll(".resonant-choice[aria-pressed=true]").length'),0);
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".selection-caption .selection-stats")].map(e=>e.textContent)'),['1 ATK · 4 DEF · 10 INT','2 ATK · 4 DEF · 9 INT','1 ATK · 3 DEF · 9 INT','1 ATK · 4 DEF · 10 INT','3 ATK · 3 DEF · 9 INT']);
    await evaluate('Promise.all([...document.querySelectorAll(".setup-card-face")].map(img=>img.decode()))');
    assert.equal(await evaluate('document.querySelectorAll(\'.squad-panel [data-action="preview-card"]\').length'),0,'La selección de escuadra no muestra "Ver carta completa"');
    assert(await evaluate('document.querySelectorAll(".setup-card-face").length===6&&[...document.querySelectorAll(".setup-card-face")].every(img=>img.naturalWidth>0)'), 'Se muestran cinco Resonantes y un Estandarte Ethari cargados');
    for (const [width, height] of [[722, 332], [640, 300], [568, 268], [844, 390], [1280, 900]]) {
      await viewport(width, height, width < 1000);
      const footerFits = await evaluate(`[...document.querySelectorAll('.squad-panel .setup-footer button')].every(button => {
        const r = button.getBoundingClientRect();
        return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
      })`);
      assert(footerFits, `Acciones inferiores de escuadra visibles en ${width}×${height}`);
      const cards = await evaluate(`[...document.querySelectorAll(".squad-panel .resonant-choice")].map(button => {
        const img = button.querySelector("img"), frame = button.getBoundingClientRect();
        const card = img.getBoundingClientRect(), badge = button.querySelector(".selected-ribbon").getBoundingClientRect();
        const fits = getComputedStyle(img).objectFit === "contain" && card.height > 45 &&
          card.top >= frame.top && card.left >= frame.left && card.right <= frame.right &&
          badge.top >= card.bottom && badge.left >= frame.left && badge.right <= frame.right &&
          badge.bottom <= frame.bottom;
        return { fits, cardHeight: card.height, frameHeight: frame.height, badgeOverflow: badge.bottom - frame.bottom };
      })`);
      assert(cards.length === 6 && cards.every(card => card.fits), `Cartas completas con indicadores separados en ${width}×${height}: ${JSON.stringify(cards)}`);
    }
    console.log('Escuadra Ethari sin conexión: cinco Resonantes, Estandarte y estadísticas cargados.');
    if(process.env.AETHELGATE_SCREENSHOT){
      const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
      fs.writeFileSync(process.env.AETHELGATE_SCREENSHOT.replace(/\.png$/, '-ethari.png'),Buffer.from(shot.data,'base64'));
    }
    await evaluate('["aethlysiel","ilyrion","saevelyn","vaelthara"].forEach(id=>document.querySelector(`[data-action="toggle-team"][data-id="${id}"]`).click());true');
    assert.equal(await evaluate('document.querySelectorAll("[data-action=toggle-team][aria-pressed=true]").length'),3);
    assert(await evaluate('document.querySelector("[data-action=start-game]").disabled'), 'Debe elegirse el Estandarte disponible');
    await evaluate('document.querySelector("[data-action=choose-match-banner]").click();true');
    assert(await evaluate('!document.querySelector("[data-action=start-game]").disabled'), 'La escuadra y su Estandarte permiten iniciar');
    await evaluate('(async()=>{document.querySelector("[data-action=start-game]").click();const random=Math.random;Math.random=()=>0;try{document.querySelector("[data-action=turn-order-move][data-id=Papel]").click();}finally{Math.random=random;}await new Promise(resolve=>setTimeout(resolve,300));document.querySelector("[data-action=choose-first-player][data-id=start]").click();document.querySelector("[data-action=confirm-mulligan]").click();return true})()');
    assert(await evaluate('!!document.querySelector(".mat-board")'));
    console.log('Ethari inicia una partida con el Estandarte elegido.');
    await call('Page.reload');
    ready = false;
    for (let i = 0; i < 100; i++) {
      await wait(100);
      try { ready = await evaluate('Boolean(document.querySelector("[data-action=choose-deck]"))'); if (ready) break; } catch {}
    }
    assert(ready, 'Selector disponible al recargar el duelo sin conexión');
    await evaluate(`document.querySelector('[data-action="choose-deck"][data-id="ethari"]').click();document.querySelector("[data-action=play-deck]").click();true`);
    await evaluate('document.querySelector("[data-action=back-to-decks]").click();document.querySelector("[data-action=back-deck-list]").click();true');
    console.log('Ethari sin conexión: cinco Resonantes y Estandarte cargados; estadísticas correctas; selección limitada a tres; partida pendiente.');
    await evaluate("document.querySelector('[data-action=\"choose-deck\"][data-id=\"humanos\"]').click();document.querySelector(\"[data-action=play-deck]\").click();true");
    assert.equal(await evaluate("document.querySelectorAll(\".resonant-choice[aria-pressed=true]\").length"),0);
    assert(await evaluate("document.querySelector(\"[data-action=start-game]\").disabled"));
    await evaluate("document.querySelector('[data-action=\"toggle-team\"][data-id=\"astra\"]').click();document.querySelector(\"[data-action=back-to-decks]\").click();document.querySelector(\"[data-action=back-deck-list]\").click();document.querySelector('[data-action=\"choose-deck\"][data-id=\"ethari\"]').click();document.querySelector(\"[data-action=back-deck-list]\").click();document.querySelector('[data-action=\"choose-deck\"][data-id=\"humanos\"]').click();document.querySelector(\"[data-action=play-deck]\").click();true");
    assert.equal(await evaluate('document.querySelectorAll(".resonant-choice[aria-pressed=true]").length'),0, 'Cambiar de deck limpia la escuadra');
    console.log('Selector: sin deck inicial; Ethari pendiente; Humanos jugable; volver limpia la escuadra.');
    await evaluate('(async()=>{["astra","darek","kaira"].forEach(id=>document.querySelector(`[data-action="toggle-team"][data-id="${id}"]`).click());document.querySelector("[data-action=choose-match-banner]").click();document.querySelector("[data-action=start-game]").click();const random=Math.random;Math.random=()=>0;try{document.querySelector("[data-action=turn-order-move][data-id=Papel]").click();}finally{Math.random=random;}await new Promise(resolve=>setTimeout(resolve,300));document.querySelector("[data-action=choose-first-player][data-id=start]").click();document.querySelector("[data-action=confirm-mulligan]").click();return true})()');
    await wait(600);
    const game = await evaluate('({board:!!document.querySelector(".mat-board"),images:[...document.querySelectorAll(".mat-background,.mat-face img")].every(img=>img.complete&&img.naturalWidth>0)})');
    assert(game.board); assert(game.images);
    const counters=await evaluate('[...document.querySelectorAll(".mat-zone-count")].map(e=>{const r=e.getBoundingClientRect();return {visible:r.width>0&&r.height>0,labeled:Boolean(e.getAttribute("aria-label"))};})');
    assert.equal(counters.length,8);
    assert(counters.every(c=>c.visible&&c.labeled),'Los ocho contadores de zona están visibles y etiquetados');
    console.log('SIN CONEXIÓN: recarga, inicio de partida, tablero y cartas visibles.');
    await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await viewport(390, 844, true);
    await call('Page.reload');
    const inside = source => evaluate(`(() => {
      const frame = document.querySelector('.landscape-game');
      if (!frame?.contentDocument) return false;
      const w = frame.contentWindow, d = frame.contentDocument;
      return (${source});
    })()`);
    ready = false;
    for (let i = 0; i < 100; i++) {
      await wait(100);
      try {
        ready = await inside('Boolean(d.querySelector("[data-action=resume-match]"))');
        if (ready) break;
      } catch {}
    }
    assert(ready, 'El móvil en vertical abre directamente el juego sin conexión');
    assert.equal(await visible('.app-shell'), false);
    assert(await inside('w.innerWidth > w.innerHeight && getComputedStyle(frame).transform !== "none"'));
    assert(await inside('!(d.querySelector(".rotate-device")) && !document.querySelector(".rotate-device")'));
    for (const [width, height] of [[722,340],[640,300],[568,268],[844,390],[390,844]]) {
      await viewport(width,height,true);
      await wait(120);
      const covers = await inside(`[...d.querySelectorAll('.deck-choice')].map(card => {
        const img = card.querySelector('.deck-art img');
        const box = card.getBoundingClientRect(), art = img.getBoundingClientRect();
        const lore = card.querySelector('.deck-choice-lore').getBoundingClientRect();
        return w.getComputedStyle(img).objectFit === 'contain' && img.naturalWidth > 0 &&
          art.height >= 55 && art.left >= box.left && art.right <= box.right &&
          art.bottom <= card.querySelector('.deck-choice-heading').getBoundingClientRect().top &&
          lore.bottom <= box.bottom && box.bottom <= w.innerHeight;
      })`);
      assert.deepEqual(covers,[true,true,true],`Facciones completas en ${width}×${height}`);
    }
    const tap = await inside(`(() => {
      const button = d.querySelector('[data-action=resume-match]').getBoundingClientRect();
      const rotated = frame.getBoundingClientRect();
      return {
        x: rotated.right - button.top - button.height / 2,
        y: rotated.top + button.left + button.width / 2
      };
    })()`);
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tap] });
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert(await inside('d.querySelector(".mat-board")?.getBoundingClientRect().width > 0'));
    await inside('(window.gameDocumentBeforeRotation = d, true)');
    await viewport(844, 390, true);
    assert(await inside('w.innerWidth > w.innerHeight && getComputedStyle(frame).transform === "none"'));
    assert(await inside('window.gameDocumentBeforeRotation === d && Boolean(d.querySelector(".mat-board"))'), 'Girar durante un duelo conserva la partida sin recarga');
    for (const [width, height] of [[722, 332], [640, 300], [844, 390], [1280, 800]]) {
      await viewport(width, height, true);
      const ether = await inside(`[...d.querySelectorAll('.mat-ether-summary > div')].map(box=>{
        const gem=w.getComputedStyle(box,'::before'), label=w.getComputedStyle(box.querySelector('dt'));
        return label.clipPath==='inset(50%)' && gem.position==='static' && gem.backgroundImage.includes('conic-gradient')
          && box.scrollWidth<=box.clientWidth && /^\\d+$/.test(box.querySelector('dd').textContent);
      })`);
      assert.deepEqual(ether,[true,true],`Cristales y cantidades de Ether en ${width}×${height}`);
      const geometry = await inside(`(() => {
        const rect = selector => d.querySelector(selector).getBoundingClientRect();
        const phase = rect(".mat-phase-bar"), board = d.querySelector(".mat-board");
        const cards = [...board.querySelectorAll('[data-type="resonant"] img')].map(img => img.getBoundingClientRect());
        const counters = [...board.querySelectorAll(".mat-integrity-orb, .mat-res-stats")].map(el => el.getBoundingClientRect());
        const onScreen = r => r.left >= 0 && r.right <= w.innerWidth && r.top >= 0 && r.bottom <= w.innerHeight;
        const separated = r => r.bottom <= phase.top || r.top >= phase.bottom || r.right <= phase.left || r.left >= phase.right;
        const visibleCards = cards.length === 6 && cards.every(r => onScreen(r) && r.height >= 39);
        const advance = rect('[data-action="next-phase"]');
        const boardBounds = board.getBoundingClientRect();
        const centered = Math.abs((phase.left + phase.right - boardBounds.left - boardBounds.right) / 2) < 3;
        return { width: board.offsetWidth, centered, visibleCards, phaseTop:phase.top, phaseBottom:phase.bottom,
          blocked: [...cards,...counters].filter(r => !separated(r)).map(r => [r.top,r.bottom]),
          visibleAdvance: onScreen(advance) && advance.height >= 36 };
      })()`);
      assert(geometry.visibleCards && geometry.centered && !geometry.blocked.length && geometry.visibleAdvance,
        `Fases centradas sin tapar cartas ni estadísticas en ${width}×${height}: ${JSON.stringify(geometry)}`);
      if (height <= 390) assert(geometry.width >= (height - 12) * 1.2, 'Tablero ampliado en horizontal');
      if (height <= 390) {
        const longest = Object.values(require('./src/data/catalog.js').ALL_CARDS).sort((a,b)=>b.text.length-a.text.length)[0];
        const panel = await inside(`(() => {
          const measure = () => {
            const pane=d.querySelector('.mat-console'), img=pane.querySelector('.mat-sidebar-card');
            const rect=img.getBoundingClientRect(), log=pane.querySelector('summary'), box=log.getBoundingClientRect();
            return {overflow:pane.scrollHeight-pane.clientHeight, horizontal:pane.scrollWidth-pane.clientWidth,
              height:rect.height, fit:w.getComputedStyle(img).objectFit,
              accessible:log.contains(d.elementFromPoint(box.left+box.width/2,box.top+box.height/2))};
          };
          d.querySelector('.mat-hand-slot .mat-face').click();
          const hand=measure();
          // Medir también el texto más largo sin depender de la mano aleatoria.
          d.querySelector('.mat-detail h3').textContent=${JSON.stringify(longest.name)};
          d.querySelector('.mat-effect').textContent=${JSON.stringify(longest.text)};
          const long=measure();
          d.querySelector('[data-type=resonant]').click();
          return [hand,long,measure()];
        })()`);
        assert(panel.every(p=>p.overflow<=1 && p.horizontal<=1 && p.height>=59 && p.fit==='contain' && p.accessible),
          `Panel sin desplazamiento en ${width}×${height}: ${JSON.stringify(panel)}`);
        const preview = await inside(`(async () => {
          d.querySelector('.mat-sidebar-card-button').click();
          const overlay=d.querySelector('#card-preview');
          const dialog=overlay.querySelector('[role=dialog]');
          const image=dialog.querySelector('img'), close=dialog.querySelector('button');
          await image.decode();
          const card=image.getBoundingClientRect(), button=close.getBoundingClientRect();
          const visible=card.top>=0 && card.bottom<=w.innerHeight && card.left>=0 && card.right<=w.innerWidth;
          const fullImage=Math.abs(card.width/card.height-image.naturalWidth/image.naturalHeight)<0.01;
          const onlyCard=dialog.children.length===2 && dialog.textContent.trim()==='×' && Boolean(image.alt);
          const unobstructed=card.right<=button.left;
          close.click();
          return {visible,fullImage,onlyCard,unobstructed,closed:overlay.hidden};
        })()`);
        assert.deepEqual(preview,{visible:true,fullImage:true,onlyCard:true,unobstructed:true,closed:true},
          `Vista ampliada completa en ${width}×${height}`);
      }
    }
    await viewport(844, 390, true);
    const frames = await inside(`(async () => {
      const frames = [];
      const observer = new w.MutationObserver(() => {
        const label = d.querySelector('.lifo-name')?.textContent;
        if (label && !frames.includes(label)) frames.push(label);
      });
      observer.observe(d.body, { childList: true, subtree: true });
      await w.Aethelgate.playChain([{cardId:'contrafase'}, {cardId:'interferencia',cancelled:true}, {cardId:'sello-desfase'}]);
      observer.disconnect();
      return {frames, cleared: !d.querySelector('.lifo-scene'), reduced: w.matchMedia('(prefers-reduced-motion: reduce)').matches};
    })()`);
    assert(frames.cleared && frames.frames.at(-1)?.includes('2 ×'), 'Cierre y cancelación visibles sin conexión');
    if (!frames.reduced) assert.deepEqual(frames.frames.slice(0,2), ['Contrafase','Interferencia Direccional']);
    const phaseTap = await inside(`(() => {
      const button = d.querySelector('[data-action="next-phase"]').getBoundingClientRect();
      return { x: button.left + button.width / 2, y: button.top + button.height / 2 };
    })()`);
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [phaseTap] });
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert(await inside('d.querySelector("#modal-title").textContent.includes("Ether")'), 'El botón central recibe toques reales');
    console.log('Tablero ampliado con seis cartas visibles y barra de fases centrada sin superposición.');
    console.log('El móvil abre en horizontal sin pedir que gires el teléfono. Partida sin conexión conservada al rotar.');
    const installability = await call('Page.getInstallabilityErrors');
    assert.equal(installability.installabilityErrors.length, 0, JSON.stringify(installability));
    console.log('Instalabilidad: sin errores detectados por Edge.');
    await cdp('Browser.close'); socket.close();
  } finally { socket?.close(); browser?.kill(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
