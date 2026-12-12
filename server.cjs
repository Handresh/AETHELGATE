'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createAccountStore, StoreError } = require('./account-store.cjs');
const { attachWebSocketServer } = require('./ws-server.cjs');
const { createPvpRoomManager } = require('./pvp-rooms.cjs');
require('./prepare-pwa.cjs')();
const root = fs.realpathSync(__dirname);
const port = Number(process.env.AETHELGATE_PORT || 8000);
const accountStore = createAccountStore();
const pvpRooms = createPvpRoomManager({ accountStore });
const MAX_JSON_BYTES = 65536;
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.webmanifest':'application/manifest+json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.svg':'image/svg+xml', '.webp':'image/webp', '.ico':'image/x-icon' };

function sendJson(response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(body);
}

function bearerToken(request) {
  const header = request.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_JSON_BYTES) {
        reject(new StoreError(413, 'PAYLOAD_TOO_LARGE', 'Solicitud demasiado grande.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!chunks.length) { resolve({}); return; }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new StoreError(400, 'INVALID_JSON', 'JSON inválido.'));
      }
    });
    request.on('error', reject);
  });
}

async function handleApi(request, response, pathname) {
  try {
    const method = request.method;
    if (method === 'GET' && pathname === '/api/health') {
      sendJson(response, 200, { ok: true, ws: true });
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/register') {
      const body = await readJsonBody(request);
      sendJson(response, 201, accountStore.register(body));
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(request);
      sendJson(response, 200, accountStore.login(body));
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/google') {
      const body = await readJsonBody(request);
      sendJson(response, 200, accountStore.loginGoogle(body));
      return;
    }
    if (method === 'GET' && pathname === '/api/auth/me') {
      sendJson(response, 200, { account: accountStore.getSessionAccount(bearerToken(request)) });
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/logout') {
      sendJson(response, 200, accountStore.logout(bearerToken(request)));
      return;
    }
    if (method === 'DELETE' && pathname === '/api/account') {
      sendJson(response, 200, accountStore.deleteAccount(bearerToken(request)));
      return;
    }
    if (method === 'POST' && pathname === '/api/account/starter') {
      const body = await readJsonBody(request);
      sendJson(response, 200, { account: accountStore.chooseStarterFaction(bearerToken(request), body.factionId) });
      return;
    }
    if (method === 'POST' && pathname === '/api/account/packs/open') {
      const body = await readJsonBody(request);
      sendJson(response, 200, accountStore.openPack(bearerToken(request), body.packId));
      return;
    }
    if (method === 'PUT' && pathname.startsWith('/api/account/decks/')) {
      const deckId = decodeURIComponent(pathname.slice('/api/account/decks/'.length));
      const body = await readJsonBody(request);
      sendJson(response, 200, { account: accountStore.saveDeck(bearerToken(request), deckId, body) });
      return;
    }
    if (method === 'GET' && pathname === '/api/shop/catalog') {
      sendJson(response, 200, accountStore.getShopCatalog());
      return;
    }
    if (method === 'POST' && pathname === '/api/shop/buy-pack') {
      const body = await readJsonBody(request);
      sendJson(response, 200, accountStore.buyPack(bearerToken(request), body.factionId));
      return;
    }
    if (method === 'POST' && pathname === '/api/shop/buy-card') {
      const body = await readJsonBody(request);
      sendJson(response, 200, accountStore.buyCard(bearerToken(request), body.cardId));
      return;
    }
    if (method === 'POST' && pathname === '/api/account/rewards/match') {
      const body = await readJsonBody(request);
      sendJson(response, 200, accountStore.claimMatchReward(bearerToken(request), body));
      return;
    }
    sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Ruta de API no encontrada.' } });
  } catch (err) {
    const status = err instanceof StoreError ? err.status : 500;
    const code = err instanceof StoreError ? err.code : 'INTERNAL_ERROR';
    const message = err instanceof StoreError ? err.message : 'Error interno del servidor.';
    sendJson(response, status, { error: { code, message } });
  }
}

const server = http.createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname.startsWith('/api/')) {
      await handleApi(request, response, pathname);
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
    const file = await fs.promises.realpath(path.join(root, pathname === '/' ? 'index.html' : pathname));
    const relative = path.relative(root, file), type = types[path.extname(file).toLowerCase()];
    if (relative.startsWith('..') || path.isAbsolute(relative) || !type || !(await fs.promises.stat(file)).isFile()) { response.writeHead(404); response.end(); return; }
    const data = await fs.promises.readFile(file);
    response.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch { response.writeHead(404); response.end('No encontrado'); }
});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `El puerto ${port} ya está ocupado. Si AETHELGATE ya está abierto, visita http://localhost:${port}.` : error.message);
  process.exitCode = 1;
});
const wsServer = attachWebSocketServer(server, {
  path: '/ws',
  onConnection: pvpRooms.handleConnection
});
server.on('close', () => {
  wsServer.closeAll();
  pvpRooms.dispose();
});
server.listen(port, '127.0.0.1', () => {
  const url = `http://localhost:${port}`;
  console.log(`AETHELGATE: ${url}\nMantén esta ventana abierta mientras instalas o actualizas el juego.\nDespués de la primera carga completa, la PWA puede abrirse sin servidor.`);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const browser = spawn('explorer.exe', [url], { windowsHide: true, detached: true, stdio: 'ignore' });
    browser.on('error', () => {}); browser.unref();
  }
});
