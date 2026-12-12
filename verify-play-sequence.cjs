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
    await evaluate('(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(r=>navigator.serviceWorker.addEventListener("controllerchange",r,{once:true}));return true})()');
    const cached = await evaluate('(async()=>{const names=await caches.keys();const cache=await caches.open(names.find(n=>n.startsWith("aethelgate-offline-")));return (await cache.keys()).length})()');
    assert.equal(cached, context.self.AETHELGATE_ASSETS.length);
    const audit = await call('Page.getAppManifest'); assert(!audit.errors?.length, JSON.stringify(audit.errors));
    console.log('Navegador: service worker activo; ' + cached + ' archivos guardados sin conexión.');
    const html = fs.readFileSync(path.join(__dirname,'index.html'),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
    const motion = fs.readFileSync(path.join(__dirname,'card-motion.js'),'utf8');
    const modules = ['src/data/catalog.js','src/engine/deck-rules.js','src/engine/progression.js','src/engine/series.js','src/engine/persistence.js','src/engine/chain.js','src/factions/ethari.js','src/engine/combat.js','src/ai/ai.js','src/net/account-client.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8'));
    let app = fs.readFileSync(path.join(__dirname,'app.js'),'utf8');
    const hook = `globalThis.motionTest={setup(id){state={screen:'game',selected:['astra','darek','kaira'],logs:[],busy:false,response:null,activeIndex:0,phase:'preparacion',turnNumber:2,players:[makePlayer('Tú',['astra','darek','kaira']),makePlayer('IA',['darek','nyra','kaira'],true)]};const p=state.players[0];p.hand=[{uid:uid(),cardId:id}];p.reserve=Array.from({length:4},()=>({uid:uid(),cardId:'visor'}));AethelgateCardMotion.reset();render();},play(){playCard(state.players[0],state.players[0].hand[0]);},get state(){return state;}};`;
    const insert=app.lastIndexOf('  boot();');app=app.slice(0,insert)+hook+app.slice(insert);
    const results=await evaluate(`(async()=>{
      const frame=document.createElement('iframe');frame.style.cssText='position:fixed;inset:0;width:1400px;height:900px;z-index:9999';document.body.appendChild(frame);frame.srcdoc=${JSON.stringify(html)};await new Promise(r=>frame.onload=r);
      const w=frame.contentWindow;w.eval(${JSON.stringify(motion)});${modules.map(m=>`w.eval(${JSON.stringify(m)});`).join('')}w.eval(${JSON.stringify(app)});
      await new Promise(r=>setTimeout(r,50));
      const records=[];const native=w.Element.prototype.animate;
      w.Element.prototype.animate=function(frames,options){const a=native.call(this,frames,options);if(this.classList.contains('card-transfer')){const entry={fromZone:this.dataset.fromZone,toZone:this.dataset.toZone,start:performance.now(),hand:w.motionTest.state.players[0].hand.length};records.push(entry);a.finished.then(()=>entry.end=performance.now(),()=>{});}return a;};
      const results=[];
      for(const id of ['dron','rifle','actualizacion']){
        records.length=0;w.motionTest.setup(id);w.motionTest.play();w.document.querySelector('[data-action=choose-resonant][data-id=astra]').click();
        let hiddenDuringFlight=false;
        while(w.motionTest.state.cardSequence){if([...w.document.querySelectorAll('[data-motion-key]')].some(e=>e.style.visibility==='hidden'))hiddenDuringFlight=true;await new Promise(r=>setTimeout(r,20));}
        const payments=records.filter(e=>e.fromZone==='0:reserve'&&e.toZone==='0:exhausted');
        const deploy=records.find(e=>e.fromZone==='0:hand');
        results.push({id,payments:payments.length,keptInHand:payments.every(e=>e.hand===1),ordered:payments.every((e,i)=>i===0||e.start>=payments[i-1].end),afterPayment:!!deploy&&deploy.start>=payments.at(-1).end,hiddenDuringFlight});
      }
      frame.remove();return results;
    })()`);
    for(const result of results){assert.equal(result.payments,result.id==='rifle'?3:2,JSON.stringify(result));assert(result.keptInHand&&result.ordered&&result.afterPayment&&result.hiddenDuringFlight,JSON.stringify(result));}
    console.log('Juego real en Edge: Dron (2), Rifle (3) y Actualización (2): cada pago termina antes del siguiente; carta en mano hasta el último pago; destino oculto durante vuelo.');
    const installability = await call('Page.getInstallabilityErrors');
    assert.equal(installability.installabilityErrors.length, 0, JSON.stringify(installability));
    console.log('Instalabilidad: sin errores detectados por Edge.');
    await cdp('Browser.close'); socket.close();
  } finally { socket?.close(); browser?.kill(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
