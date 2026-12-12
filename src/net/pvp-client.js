(() => {
  'use strict';

  const API_BASE_KEY = 'aethelgate-api-base';

  function createPvpClient(ctx = {}) {
    const getStorage = () => ctx.storage || globalThis.localStorage;
    const WebSocketCtor = ctx.WebSocket || globalThis.WebSocket;
    let ws = null;
    let connectPromise = null;
    let reconnectTimer = null;
    let manualClose = false;

    const session = {
      status: 'idle',
      code: null,
      seatIndex: null,
      reconnectToken: null,
      error: ''
    };

    const listeners = {
      state: new Set(),
      error: new Set(),
      status: new Set()
    };

    function emit(kind, payload) {
      for (const fn of listeners[kind] || []) {
        try { fn(payload); } catch {}
      }
    }

    function setStatus(status) {
      session.status = status;
      emit('status', { ...session });
    }

    function resolveWsUrl() {
      if (ctx.wsUrl) return ctx.wsUrl;
      let base = '';
      try { base = getStorage()?.getItem(API_BASE_KEY) || ''; } catch {}
      if (!base && globalThis.AETHELGATE_API_BASE) base = String(globalThis.AETHELGATE_API_BASE);
      if (base) {
        return base.replace(/\/+$/, '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:') + '/ws';
      }
      const loc = globalThis.location;
      if (loc && (loc.protocol === 'http:' || loc.protocol === 'https:') && loc.hostname !== 'appassets.androidplatform.net') {
        return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/ws`;
      }
      if (loc && loc.protocol === 'about:' && globalThis.parent && globalThis.parent !== globalThis) {
        try {
          const pLoc = globalThis.parent.location;
          if (pLoc && (pLoc.protocol === 'http:' || pLoc.protocol === 'https:') && pLoc.hostname !== 'appassets.androidplatform.net') {
            return `${pLoc.protocol === 'https:' ? 'wss:' : 'ws:'}//${pLoc.host}/ws`;
          }
        } catch {}
      }
      return 'ws://127.0.0.1:8000/ws';
    }

    function scheduleAutoReconnect() {
      if (manualClose || !session.code || !session.reconnectToken || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!manualClose && session.code && session.reconnectToken) {
          reconnect().catch(() => {});
        }
      }, 900);
    }

    function ensureConnected() {
      if (ws && ws.readyState === 1) return Promise.resolve(ws);
      if (connectPromise) return connectPromise;
      if (typeof WebSocketCtor !== 'function') {
        return Promise.reject(new Error('WebSocket no disponible en este navegador.'));
      }

      manualClose = false;
      setStatus('connecting');
      connectPromise = new Promise((resolve, reject) => {
        const socket = new WebSocketCtor(resolveWsUrl());
        ws = socket;
        let settled = false;
        const timeout = setTimeout(() => {
          if (settled) return;
          settled = true;
          connectPromise = null;
          try { socket.close(); } catch {}
          const err = new Error('No se pudo conectar con el servidor PvP local.');
          setStatus('error');
          reject(err);
        }, 4500);

        socket.onopen = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          connectPromise = null;
          setStatus('connected');
          resolve(socket);
        };

        socket.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            connectPromise = null;
            setStatus('error');
            reject(new Error('Sin conexión con el servidor PvP local.'));
          }
        };

        socket.onclose = () => {
          if (ws === socket) ws = null;
          connectPromise = null;
          if (!manualClose && session.code && session.reconnectToken) {
            setStatus('reconnecting');
            scheduleAutoReconnect();
          } else {
            setStatus('idle');
          }
        };

        socket.onmessage = event => {
          let msg = null;
          try { msg = JSON.parse(event.data); } catch { return; }
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'ROOM_CREATED' || msg.type === 'ROOM_JOINED' || msg.type === 'ROOM_RECONNECTED') {
            session.code = msg.code;
            session.seatIndex = msg.seatIndex;
            session.reconnectToken = msg.reconnectToken || session.reconnectToken;
            session.error = '';
            setStatus('in-room');
          } else if (msg.type === 'ROOM_STATE') {
            session.code = msg.code || session.code;
            session.seatIndex = msg.seatIndex ?? session.seatIndex;
            emit('state', msg);
          } else if (msg.type === 'ROOM_ERROR') {
            session.error = msg.message || 'Error en la sala PvP.';
            emit('error', msg);
          }
        };
      });

      return connectPromise;
    }

    function sendRaw(obj) {
      if (!ws || ws.readyState !== 1) return false;
      ws.send(JSON.stringify(obj));
      return true;
    }

    async function createRoom(payload = {}) {
      await ensureConnected();
      sendRaw({ type: 'CREATE_ROOM', ...payload });
    }

    async function joinRoom(code, payload = {}) {
      await ensureConnected();
      sendRaw({ type: 'JOIN_ROOM', code: String(code || '').trim().toUpperCase(), ...payload });
    }

    async function reconnect() {
      if (!session.code || !session.reconnectToken) return false;
      await ensureConnected();
      return sendRaw({ type: 'RECONNECT_ROOM', code: session.code, reconnectToken: session.reconnectToken });
    }

    function sendAction(action) {
      return sendRaw({ type: 'MATCH_ACTION', action });
    }

    function leaveRoom() {
      manualClose = true;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      sendRaw({ type: 'LEAVE_ROOM' });
      session.code = null;
      session.seatIndex = null;
      session.reconnectToken = null;
      session.error = '';
      if (ws) {
        try { ws.close(1000, 'Abandonar sala'); } catch {}
        ws = null;
      }
      connectPromise = null;
      setStatus('idle');
    }

    function createTransport() {
      return {
        mode: 'pvp',
        dispatch(action) {
          return sendAction(action);
        }
      };
    }

    return {
      getState: () => ({ ...session }),
      createRoom,
      joinRoom,
      reconnect,
      sendAction,
      leaveRoom,
      createTransport,
      onState(fn) { listeners.state.add(fn); return () => listeners.state.delete(fn); },
      onError(fn) { listeners.error.add(fn); return () => listeners.error.delete(fn); },
      onStatus(fn) { listeners.status.add(fn); return () => listeners.status.delete(fn); }
    };
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.createPvpClient = createPvpClient;
  if (typeof module === 'object' && module.exports) module.exports = createPvpClient;
})();
