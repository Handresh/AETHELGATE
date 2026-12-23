'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),vm=require('node:vm'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const origin='http://127.0.0.1:18766';let revision=1;
  const context={self:{}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'precache-manifest.js'),'utf8'),context);
  const allowed=new Set(context.self.AETHELGATE_ASSETS.map(p=>p==='./'?'index.html':p.slice(2)).concat('sw.js','precache-manifest.js'));
  const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};
  const server=http.createServer((req,res)=>{
    const file=new URL(req.url,origin).pathname.slice(1)||'index.html';
    if(!allowed.has(file)){res.writeHead(404);res.end();return;}
    let data=fs.readFileSync(path.join(__dirname,file));
    if(file==='precache-manifest.js')data=Buffer.from('self.AETHELGATE_VERSION="test-'+revision+'";self.AETHELGATE_ASSETS='+JSON.stringify(context.self.AETHELGATE_ASSETS)+';');
    if(file==='index.html')data=Buffer.from(data.toString().replace('<body>','<body data-update-test="'+revision+'">'));
    res.writeHead(200,{'Content-Type':(types[path.extname(file)]||'application/octet-stream')+'; charset=utf-8','Cache-Control':'no-store'});res.end(data);
  });
  await new Promise(r=>server.listen(18766,'127.0.0.1',r));
  let browser,socket;
  try{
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
    const until=async(expression)=>{for(let i=0;i<150;i++){try{if(await evaluate(expression))return;}catch{}await wait(100);}throw Error('Tiempo agotado: '+expression);};
    await call('Page.navigate',{url:origin});
    await until('!!document.querySelector("[data-action=choose-deck]") || !!document.querySelector("[data-action=enter-guest]")');
    await evaluate('document.querySelector("[data-action=enter-guest]")?.click(); true');
    await until('!!document.querySelector("[data-action=choose-deck]")');
    await call('Emulation.setDeviceMetricsOverride',{width:1424,height:874,deviceScaleFactor:1,mobile:false});
    for(const deckId of ['humanos','ethari']){
      await evaluate(`document.querySelector('[data-action="choose-deck"][data-id="${deckId}"]').click()`);
      assert(await evaluate('!!document.querySelector(".deck-manager-detail") && !!document.querySelector(".deck-manager-detail img")'),'Tu deck muestra la barra lateral de detalle');
      assert(await evaluate(`(() => {
        const sections=document.querySelector('.deck-manager-sections');
        const protocols=sections.querySelectorAll('.deck-catalog')[2].querySelector('.deck-manager-grid');
        return sections.scrollHeight>sections.clientHeight && getComputedStyle(protocols).gridTemplateColumns.split(' ').length===6;
      })()`),'Seis cartas por fila y deslizamiento vertical');
      await evaluate('document.querySelector("[data-action=back-deck-list]").click()');
    }
    await evaluate(`document.querySelector('[data-action="choose-deck"][data-id="humanos"]').click();true`);
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".deck-catalog > h3")].map(e=>e.textContent)'),['Estandartes','Resonantes','Protocolos','Artefactos']);
    await call('Emulation.setDeviceMetricsOverride',{width:1366,height:768,deviceScaleFactor:1,mobile:false});
    assert(await evaluate('document.documentElement.scrollHeight<=innerHeight'), 'Sin scroll vertical');
    await evaluate(`document.querySelector('[data-action="inspect-deck-card"][data-card-id="arnes"]').click();true`);
    assert(await evaluate('document.querySelector(".deck-manager-detail img").src.endsWith("/arnes.webp")'), 'Vista en barra lateral desde Tu deck');
    await evaluate(`document.querySelector('[data-action="edit-deck"]').click();document.querySelector('[data-action="deck-quantity"][data-id="arnes"][data-change="-1"]').click();document.querySelector('[data-action="save-deck"]').click();true`);
    assert(await evaluate('!document.querySelector("[data-action=save-deck]").disabled'),'Rechaza guardar 49 cartas');
    await evaluate(`document.querySelector('[data-action="deck-quantity"][data-id="escudo-cinetico"][data-change="1"]').click();document.querySelector('[data-action="save-deck"]').click();true`);
    assert(await evaluate('document.querySelector("[data-action=save-deck]").disabled'),'Guarda el deck válido');
    await call('Page.reload');await until('!!document.querySelector("[data-action=choose-deck]")');
    await evaluate(`document.querySelector('[data-action="choose-deck"][data-id="humanos"]').click();true`);
    const saved=await evaluate('JSON.parse(localStorage.getItem("aethelgate-decks-v1")).humanos');assert.equal(saved.counts.arnes,2);assert.equal(saved.counts['escudo-cinetico'],3);
    await evaluate('document.querySelector("[data-action=play-deck]").click();true');
    assert.equal(await evaluate('document.querySelectorAll(".resonant-choice[aria-pressed=true]").length'),0);
    assert.equal(await evaluate('document.querySelectorAll("[data-catalog-kind]").length'),0,'Sin Protocolos ni Artefactos en selección');
    await evaluate('document.querySelector("[data-action=choose-match-banner]").click();true');
    await evaluate(`(async()=>{['astra','darek','kaira'].forEach(id=>document.querySelector('[data-action="toggle-team"][data-id="'+id+'"]').click());document.querySelector('[data-action="start-game"]').click();const random=Math.random;Math.random=()=>0;try{document.querySelector("[data-action=turn-order-move][data-id=Papel]").click();}finally{Math.random=random;}await new Promise(resolve=>setTimeout(resolve,300));document.querySelector("[data-action=choose-first-player][data-id=start]").click();return true})()`);
    assert(await evaluate('!!document.querySelector("[data-action=confirm-mulligan]")'));
    await call('Page.reload');
    await until('!!document.querySelector("[data-action=choose-deck]")');
    await evaluate('document.querySelector("[data-action=choose-deck][data-id=drkonic]").click();true');
    assert(await evaluate('document.querySelector(".deck-totals").textContent.includes("50/50")'));
    await evaluate(`(async()=>{
      document.querySelector('[data-action=edit-deck]').click();
      document.querySelector('[data-action=deck-quantity][data-id=rhazak][data-change="-1"]').click();
      document.querySelector('[data-action=deck-quantity][data-id=vaechara][data-change="1"]').click();
      document.querySelector('[data-action=save-deck]').click();
      const copy = name => {
        document.querySelector('[data-action=name-deck-copy]').click();
        document.querySelector('#deck-profile-name').value=name;
        document.querySelector('#deck-name-form').requestSubmit();
      };
      document.querySelector('[data-action=edit-deck]').click();
      document.querySelector('[data-action=deck-quantity][data-id=ashira][data-change="-1"]').click();
      document.querySelector('[data-action=deck-quantity][data-id=rhazak][data-change="1"]').click();
      copy('Furia de Rhazak');
      document.querySelector('[data-action=edit-deck]').click();
      document.querySelector('[data-action=deck-quantity][data-id=rhazak][data-change="-1"]').click();
      document.querySelector('[data-action=deck-quantity][data-id=ashira][data-change="1"]').click();
      copy('Llamas de Ashira');
      return true;
    })()`);
    await call('Page.reload');
    await until('!!document.querySelector("[data-action=choose-deck]")');
    await evaluate('document.querySelector("[data-action=choose-deck][data-id=drkonic]").click();true');
    assert.deepEqual(await evaluate('[...document.querySelector("#deck-profile").options].map(option=>option.textContent)'), ['Deck principal','Furia de Rhazak','Llamas de Ashira']);
    assert.equal(await evaluate('document.querySelector("#deck-profile").selectedOptions[0].textContent'),'Llamas de Ashira');
    const selectProfile = name => evaluate('(() => {'+
      'const select=document.querySelector("#deck-profile");'+
      'select.value=[...select.options].find(option=>option.textContent==='+JSON.stringify(name)+').value;'+
      'select.dispatchEvent(new Event("change",{bubbles:true}));return true;})()');
    await selectProfile('Deck principal');
    assert.equal(await evaluate('JSON.parse(localStorage.getItem("aethelgate-decks-v1")).drkonic.resonants.includes("ashira")'),true);
    await selectProfile('Furia de Rhazak');
    await evaluate(`(async()=>{
      document.querySelector('[data-action=play-deck]').click();
      if(document.querySelector('[data-action=choose-match-banner]'))throw Error('Los Drkónics juegan sin Estandarte');
      if(document.querySelector('[data-action=toggle-team][data-id=ashira]'))throw Error('Se cargó otro mazo');
      for(const id of ['rhazak','nyrak','vaechara']) document.querySelector('[data-action=toggle-team][data-id='+id+']').click();
      document.querySelector('[data-action=start-game]').click();
      const random=Math.random;
      Math.random=()=>0;
      try{document.querySelector('[data-action=turn-order-move][data-id=Papel]').click();}finally{Math.random=random;}
      await new Promise(resolve=>setTimeout(resolve,350));
      document.querySelector('[data-action=choose-first-player][data-id=start]').click();
      document.querySelector('[data-action=confirm-mulligan]').click();
      return true;
    })()`);
    await until('!!document.querySelector(".mat-board[data-player-faction=drkonic]")');
    assert(await evaluate('Boolean(document.querySelector(".mat-board [data-type=resonant][data-id=vaechara]"))'));
    console.log('Drkónics: mazo de 50 cartas y partida sin Estandarte verificados.');
    console.log('Gestor verificado en Edge: cuatro tipos, edición de cantidades, validación de 50 cartas, persistencia tras recarga e inicio de partida.');
    await cdp('Browser.close');socket.close();
  }finally{socket?.close();browser?.kill();if(server.listening)server.close();server.closeAllConnections();}
})().catch(e=>{console.error(e);process.exitCode=1;});
