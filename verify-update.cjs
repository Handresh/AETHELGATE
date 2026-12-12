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
    if(file==='styles.css')data=Buffer.concat([data,Buffer.from('\n/* TEST-CSS-' + revision + ' */\n')]);
    const cacheControl=file==='sw.js'||file==='precache-manifest.js'?'no-store':'public, max-age=600';
    res.writeHead(200,{'Content-Type':(types[path.extname(file)]||'application/octet-stream')+'; charset=utf-8','Cache-Control':cacheControl});res.end(data);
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
    await until('navigator.serviceWorker.controller&&document.querySelector("#pwa-status").textContent.includes("El juego está actualizado")');
    assert.equal(await evaluate('document.body.dataset.updateTest'),'1');
    await evaluate('document.body.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true}));true');
    revision=2;
    await evaluate('navigator.serviceWorker.getRegistration().then(registration=>registration.update()).then(()=>true)');
    await until('!document.querySelector("#pwa-update").hidden&&!!document.querySelector("#pwa-status").textContent.includes("Nueva versión lista")');
    assert.equal(await evaluate('document.body.dataset.updateTest'),'1','No debe recargar antes de la acción del jugador');
    console.log('Actualización: nueva versión descargada; botón Aplicar aparece sin recarga automática durante el uso.');
    await evaluate('document.querySelector("#pwa-update").click();true');
    await until('document.body.dataset.updateTest==="2"&&!!navigator.serviceWorker.controller');
    assert(await evaluate('fetch("styles.css").then(r=>r.text()).then(css=>css.includes("TEST-CSS-2"))'), 'La actualización trae el CSS nuevo aunque la versión anterior aún esté en la caché HTTP');
    console.log('Aplicación: tras pulsar Aplicar, cambia el controlador y se carga la versión nueva.');
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    await call('Page.reload');
    await until('document.body.dataset.updateTest==="2"&&document.querySelector("#pwa-status").textContent.includes("Modo sin conexión")');
    assert(await evaluate('fetch("styles.css").then(r=>r.text()).then(css=>css.includes("TEST-CSS-2"))'));
    console.log('Sin servidor: conserva el juego actualizado sin conexión y explica cómo iniciar el servidor para buscar cambios.');
    await cdp('Browser.close');socket.close();
  }finally{socket?.close();browser?.kill();if(server.listening)server.close();server.closeAllConnections();}
})().catch(e=>{console.error(e);process.exitCode=1;});
