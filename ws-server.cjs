'use strict';

const crypto = require('node:crypto');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 128 * 1024;
const HEARTBEAT_MS = 25000;

function encodeFrame(opcode, payload = Buffer.alloc(0)) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = buf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, buf]);
}

function attachWebSocketServer(httpServer, { path = '/ws', onConnection } = {}) {
  const clients = new Set();
  let idCounter = 0;

  function createClient(socket) {
    const id = `ws_${++idCounter}`;
    const listeners = new Map();
    let closed = false;
    let closeSent = false;
    let buffer = Buffer.alloc(0);
    let fragments = null;
    let fragmentBytes = 0;
    let alive = true;

    function emit(event, ...args) {
      const set = listeners.get(event);
      if (!set) return;
      for (const fn of set) {
        try { fn(...args); } catch {}
      }
    }

    function sendRaw(frame) {
      if (closed || socket.destroyed || !socket.writable) return false;
      try {
        socket.write(frame);
        return true;
      } catch {
        return false;
      }
    }

    function sendText(text) {
      return sendRaw(encodeFrame(0x1, Buffer.from(String(text), 'utf8')));
    }

    function sendJson(obj) {
      return sendText(JSON.stringify(obj));
    }

    function close(code = 1000, reason = '') {
      if (!closeSent && !socket.destroyed && socket.writable) {
        closeSent = true;
        const reasonBuf = Buffer.from(String(reason), 'utf8').subarray(0, 123);
        const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
        payload.writeUInt16BE(code, 0);
        reasonBuf.copy(payload, 2);
        try { socket.end(encodeFrame(0x8, payload)); } catch { try { socket.destroy(); } catch {} }
      } else if (!socket.destroyed) {
        try { socket.destroy(); } catch {}
      }
      if (!closed) {
        closed = true;
        clients.delete(client);
        emit('close', code, reason);
      }
    }

    function processBuffer() {
      while (buffer.length >= 2 && !closed) {
        const b0 = buffer[0];
        const b1 = buffer[1];
        const fin = Boolean(b0 & 0x80);
        const opcode = b0 & 0x0f;
        const masked = Boolean(b1 & 0x80);
        let len = b1 & 0x7f;
        let offset = 2;

        if (!masked) {
          close(1002, 'Se requiere máscara en tramas de cliente.');
          return;
        }

        if (len === 126) {
          if (buffer.length < offset + 2) return;
          len = buffer.readUInt16BE(offset);
          offset += 2;
        } else if (len === 127) {
          if (buffer.length < offset + 8) return;
          const hi = buffer.readUInt32BE(offset);
          const lo = buffer.readUInt32BE(offset + 4);
          offset += 8;
          if (hi !== 0) {
            close(1009, 'Mensaje demasiado grande.');
            return;
          }
          len = lo;
        }

        if (len > MAX_PAYLOAD_BYTES) {
          close(1009, 'Mensaje supera el límite permitido.');
          return;
        }

        if (buffer.length < offset + 4 + len) return;

        const maskKey = buffer.subarray(offset, offset + 4);
        const rawPayload = buffer.subarray(offset + 4, offset + 4 + len);
        const payload = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) {
          payload[i] = rawPayload[i] ^ maskKey[i & 3];
        }
        buffer = buffer.subarray(offset + 4 + len);

        if (opcode === 0x8) {
          const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
          const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
          close(code, reason);
          return;
        }
        if (opcode === 0x9) {
          alive = true;
          sendRaw(encodeFrame(0xA, payload));
          continue;
        }
        if (opcode === 0xA) {
          alive = true;
          continue;
        }
        if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
          if (opcode !== 0x0) {
            if (fragments) {
              close(1002, 'Trama fragmentada inválida.');
              return;
            }
            if (fin) {
              emit('message', payload.toString('utf8'));
            } else {
              fragments = [payload];
              fragmentBytes = payload.length;
            }
          } else {
            if (!fragments) {
              close(1002, 'Continuación inesperada.');
              return;
            }
            fragmentBytes += payload.length;
            if (fragmentBytes > MAX_PAYLOAD_BYTES) {
              close(1009, 'Mensaje fragmentado demasiado grande.');
              return;
            }
            fragments.push(payload);
            if (fin) {
              const full = Buffer.concat(fragments);
              fragments = null;
              fragmentBytes = 0;
              emit('message', full.toString('utf8'));
            }
          }
          continue;
        }

        close(1003, 'Opcode no soportado.');
        return;
      }
    }

    const client = {
      id,
      sendText,
      sendJson,
      close,
      isOpen: () => !closed && !socket.destroyed && socket.writable,
      ping: () => sendRaw(encodeFrame(0x9)),
      markPingAlive: () => alive,
      resetAlive: () => { alive = false; },
      on(event, handler) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(handler);
        return () => listeners.get(event)?.delete(handler);
      }
    };

    socket.on('data', chunk => {
      if (closed) return;
      alive = true;
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      processBuffer();
    });
    socket.on('error', err => emit('error', err));
    socket.on('close', () => {
      if (!closed) {
        closed = true;
        clients.delete(client);
        emit('close', 1006, '');
      }
    });

    clients.add(client);
    return { client, pushInitial: head => { if (head?.length) { buffer = Buffer.from(head); processBuffer(); } } };
  }

  const heartbeatTimer = setInterval(() => {
    for (const c of clients) {
      if (!c.isOpen()) { clients.delete(c); continue; }
      if (!c.markPingAlive()) { c.close(1001, 'Tiempo de espera de latido.'); continue; }
      c.resetAlive();
      c.ping();
    }
  }, HEARTBEAT_MS);
  if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();

  httpServer.on('close', () => {
    clearInterval(heartbeatTimer);
    for (const c of clients) c.close(1001, 'Servidor detenido.');
    clients.clear();
  });

  httpServer.on('upgrade', (request, socket, head) => {
    let pathname = '';
    try {
      pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== path) {
      socket.destroy();
      return;
    }
    const upgradeHeader = String(request.headers.upgrade || '').toLowerCase();
    const key = request.headers['sec-websocket-key'];
    if (upgradeHeader !== 'websocket' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(String(key).trim() + WS_GUID).digest('base64');
    socket.setNoDelay(true);
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    const { client, pushInitial } = createClient(socket);
    if (typeof onConnection === 'function') onConnection(client, request);
    if (head && head.length) pushInitial(head);
  });

  return {
    clients,
    closeAll() {
      clearInterval(heartbeatTimer);
      for (const c of clients) c.close(1001, 'Cierre del servidor.');
      clients.clear();
    }
  };
}

module.exports = { attachWebSocketServer, encodeFrame };
