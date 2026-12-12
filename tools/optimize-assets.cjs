'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const assetsRoot = path.join(root, 'assets');
const MAX_HEIGHT = 900;
const QUALITY = 0.82;
const deleteOriginals = process.argv.includes('--delete-originals');

const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

function collectTargets() {
  const targets = [];
  const scanDir = relDir => {
    const fullDir = path.join(assetsRoot, relDir);
    if (!fs.existsSync(fullDir)) return;
    for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
      const relPath = path.posix.join(relDir, entry.name);
      if (entry.isDirectory()) {
        scanDir(relPath);
      } else if (/\.(jpe?g)$/i.test(entry.name)) {
        targets.push(relPath);
      }
    }
  };
  scanDir('cards');
  scanDir('illustrations');
  const cardBack = 'cards/card-back.png';
  if (fs.existsSync(path.join(assetsRoot, cardBack))) {
    targets.push(cardBack);
  }
  return targets.sort();
}

function validateWebp(buffer) {
  return buffer.length > 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
}

async function run() {
  const targets = collectTargets();
  if (!targets.length) {
    console.log('No se encontraron imágenes para convertir.');
    return;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      if (pathname === '/blank.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><meta charset="utf-8"><title>WebP Converter</title>');
        return;
      }
      const rel = pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(assetsRoot, rel);
      const relative = path.relative(assetsRoot, fullPath);
      const ext = path.extname(fullPath).toLowerCase();
      if (relative.startsWith('..') || path.isAbsolute(relative) || !MIME[ext]) {
        res.writeHead(404);
        res.end();
        return;
      }
      const data = await fs.promises.readFile(fullPath);
      res.writeHead(200, { 'Content-Type': MIME[ext], 'Content-Length': data.length });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const profile = path.join(os.tmpdir(), `aethelgate-webp-${Date.now()}`);
  const browserPath = process.env.AETHELGATE_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

  let browser;
  let socket;
  let totalBefore = 0;
  let totalAfter = 0;
  const converted = [];

  try {
    browser = spawn(browserPath, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--disable-extensions',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank'
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });

    const endpoint = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(new Error('El navegador no inició CDP: ' + log.slice(-500))), 20000);
      browser.stderr.on('data', chunk => {
        log += chunk;
        const match = log.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      browser.on('error', err => {
        clearTimeout(timer);
        reject(err);
      });
    });

    socket = new WebSocket(endpoint);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });

    let seq = 0;
    const pending = new Map();
    socket.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (!msg.id) return;
      const op = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) op.reject(new Error(JSON.stringify(msg.error)));
      else op.resolve(msg.result);
    };

    const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params = {}) => cdp(method, params, sessionId);

    await call('Page.enable');
    await call('Page.navigate', { url: `${origin}/blank.html` });
    await new Promise(resolve => setTimeout(resolve, 250));

    for (const relPath of targets) {
      const srcPath = path.join(assetsRoot, relPath);
      const outRelPath = relPath.replace(/\.(jpe?g|png)$/i, '.webp');
      const outPath = path.join(assetsRoot, outRelPath);
      const beforeBytes = fs.statSync(srcPath).size;

      const expression = `
        (async () => {
          const img = new Image();
          img.src = ${JSON.stringify(`${origin}/${relPath}`)};
          await img.decode();
          const scale = img.naturalHeight > ${MAX_HEIGHT} ? ${MAX_HEIGHT} / img.naturalHeight : 1;
          const width = Math.max(1, Math.round(img.naturalWidth * scale));
          const height = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/webp', ${QUALITY});
          return { dataUrl, width, height, origWidth: img.naturalWidth, origHeight: img.naturalHeight };
        })()
      `;

      const evalRes = await call('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
        timeout: 30000
      });

      if (evalRes.exceptionDetails) {
        throw new Error(`Error convirtiendo ${relPath}: ${JSON.stringify(evalRes.exceptionDetails)}`);
      }

      const { dataUrl, width, height } = evalRes.result.value;
      const prefix = 'data:image/webp;base64,';
      if (!dataUrl || !dataUrl.startsWith(prefix)) {
        throw new Error(`Formato WebP no generado para ${relPath}`);
      }

      const buffer = Buffer.from(dataUrl.slice(prefix.length), 'base64');
      if (!validateWebp(buffer)) {
        throw new Error(`Buffer WebP inválido para ${relPath}`);
      }

      fs.writeFileSync(outPath, buffer);
      totalBefore += beforeBytes;
      totalAfter += buffer.length;
      converted.push({ relPath, outRelPath, srcPath, outPath, beforeBytes, afterBytes: buffer.length, width, height });
    }

    if (deleteOriginals) {
      for (const item of converted) {
        if (item.srcPath !== item.outPath && fs.existsSync(item.outPath)) {
          fs.unlinkSync(item.srcPath);
        }
      }
    }

    const mb = bytes => (bytes / (1024 * 1024)).toFixed(2);
    const savedPct = ((1 - totalAfter / totalBefore) * 100).toFixed(1);
    console.log(`Convertidas ${converted.length} imágenes a WebP.`);
    console.log(`Tamaño original: ${mb(totalBefore)} MB`);
    console.log(`Tamaño WebP:     ${mb(totalAfter)} MB`);
    console.log(`Ahorro total:    ${savedPct}%`);
    if (deleteOriginals) {
      console.log('Archivos originales eliminados tras validación WebP.');
    }
  } finally {
    try { socket?.close(); } catch {}
    try { browser?.kill(); } catch {}
    try { server.close(); } catch {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

run().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
