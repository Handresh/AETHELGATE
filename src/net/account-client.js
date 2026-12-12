(() => {
  'use strict';

  const SESSION_KEY = 'aethelgate-session-v1';
  const GUEST_KEY = 'aethelgate-guest-v1';
  const API_BASE_KEY = 'aethelgate-api-base';

  function createAccountClient(ctx = {}) {
    const getStorage = () => ctx.storage || globalThis.localStorage;
    const fetchFn = ctx.fetch || globalThis.fetch?.bind(globalThis);
    const state = {
      mode: 'auth',
      offline: false,
      token: null,
      account: null
    };

    function readStorage(key) {
      try { return getStorage()?.getItem(key) || null; } catch { return null; }
    }
    function writeStorage(key, value) {
      try { getStorage()?.setItem(key, value); } catch {}
    }
    function removeStorage(key) {
      try { getStorage()?.removeItem(key); } catch {}
    }

    function resolveApiBase() {
      if (ctx.apiBase !== undefined) return String(ctx.apiBase).replace(/\/+$/, '');
      const saved = readStorage(API_BASE_KEY);
      if (saved) return saved.replace(/\/+$/, '');
      if (globalThis.AETHELGATE_API_BASE) return String(globalThis.AETHELGATE_API_BASE).replace(/\/+$/, '');
      const loc = globalThis.location;
      if (loc && (loc.protocol === 'http:' || loc.protocol === 'https:') && loc.hostname !== 'appassets.androidplatform.net') {
        return '';
      }
      if (loc && loc.protocol === 'about:' && globalThis.parent && globalThis.parent !== globalThis) {
        try {
          const pLoc = globalThis.parent.location;
          if (pLoc && (pLoc.protocol === 'http:' || pLoc.protocol === 'https:') && pLoc.hostname !== 'appassets.androidplatform.net') {
            return pLoc.origin;
          }
        } catch {}
      }
      return 'http://127.0.0.1:8000';
    }

    async function request(path, { method = 'GET', body, token = state.token, timeoutMs = 4500 } = {}) {
      if (!fetchFn) {
        const err = new Error('Conexión no disponible en este entorno.');
        err.isNetwork = true;
        throw err;
      }
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const headers = {};
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (token) headers.Authorization = `Bearer ${token}`;
        const response = await fetchFn(`${resolveApiBase()}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          ...(controller ? { signal: controller.signal } : {})
        });
        let data = null;
        try { data = await response.json(); } catch {}
        if (!response.ok) {
          const err = new Error(data?.error?.message || `Error ${response.status}`);
          err.status = response.status;
          err.code = data?.error?.code || 'REQUEST_FAILED';
          throw err;
        }
        return data;
      } catch (error) {
        if (error && !error.status) {
          error.isNetwork = true;
          error.message = 'Sin conexión con el servidor local. Puedes jugar en Modo Invitado vs IA.';
        }
        throw error;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    function setAuthenticated(token, account) {
      state.token = token;
      state.account = account;
      state.mode = 'account';
      state.offline = false;
      writeStorage(SESSION_KEY, token);
      removeStorage(GUEST_KEY);
    }

    async function bootstrap() {
      const savedToken = readStorage(SESSION_KEY);
      const savedGuest = readStorage(GUEST_KEY) === 'true';
      if (!savedToken) {
        state.token = null;
        state.account = null;
        state.offline = false;
        state.mode = savedGuest ? 'guest' : 'auth';
        return getState();
      }
      try {
        const data = await request('/api/auth/me', { token: savedToken, timeoutMs: 2500 });
        setAuthenticated(savedToken, data.account);
      } catch (error) {
        if (error?.status === 401) {
          removeStorage(SESSION_KEY);
          state.token = null;
          state.account = null;
          state.offline = false;
          state.mode = savedGuest ? 'guest' : 'auth';
        } else {
          state.token = savedToken;
          state.account = null;
          state.offline = true;
          state.mode = savedGuest ? 'guest' : 'auth';
        }
      }
      return getState();
    }

    async function register({ email, password, username }) {
      const data = await request('/api/auth/register', { method: 'POST', body: { email, password, username }, token: null });
      setAuthenticated(data.token, data.account);
      return getState();
    }

    async function login({ email, password }) {
      const data = await request('/api/auth/login', { method: 'POST', body: { email, password }, token: null });
      setAuthenticated(data.token, data.account);
      return getState();
    }

    async function loginGoogle({ email, username }) {
      const data = await request('/api/auth/google', { method: 'POST', body: { email, username }, token: null });
      if (data.needsUsername) return { needsUsername: true, email: data.email };
      setAuthenticated(data.token, data.account);
      return { needsUsername: false, ...getState() };
    }

    function enterGuest() {
      state.account = null;
      state.mode = 'guest';
      writeStorage(GUEST_KEY, 'true');
      return getState();
    }

    async function logout() {
      const tok = state.token;
      if (tok) {
        try { await request('/api/auth/logout', { method: 'POST', token: tok, timeoutMs: 1800 }); } catch {}
      }
      removeStorage(SESSION_KEY);
      removeStorage(GUEST_KEY);
      state.token = null;
      state.account = null;
      state.mode = 'auth';
      state.offline = false;
      return getState();
    }

    async function deleteAccount() {
      await request('/api/account', { method: 'DELETE' });
      removeStorage(SESSION_KEY);
      removeStorage(GUEST_KEY);
      state.token = null;
      state.account = null;
      state.mode = 'auth';
      state.offline = false;
      return getState();
    }

    async function chooseStarter(factionId) {
      const data = await request('/api/account/starter', { method: 'POST', body: { factionId } });
      state.account = data.account;
      state.offline = false;
      return state.account;
    }

    async function openPack(packId) {
      const data = await request('/api/account/packs/open', { method: 'POST', body: { packId } });
      state.account = data.account;
      state.offline = false;
      return data;
    }

    async function saveDeck(deckId, deckConfig) {
      const data = await request(`/api/account/decks/${encodeURIComponent(deckId)}`, { method: 'PUT', body: deckConfig });
      state.account = data.account;
      state.offline = false;
      return state.account;
    }

    async function getShopCatalog() {
      return request('/api/shop/catalog', { method: 'GET', token: null });
    }

    async function buyPack(factionId) {
      const data = await request('/api/shop/buy-pack', { method: 'POST', body: { factionId } });
      state.account = data.account;
      state.offline = false;
      return data;
    }

    async function buyCard(cardId) {
      const data = await request('/api/shop/buy-card', { method: 'POST', body: { cardId } });
      state.account = data.account;
      state.offline = false;
      return data;
    }

    async function claimMatchReward(payload) {
      const data = await request('/api/account/rewards/match', { method: 'POST', body: payload });
      state.account = data.account;
      state.offline = false;
      return data;
    }

    function getState() {
      return {
        mode: state.mode,
        offline: state.offline,
        token: state.token,
        account: state.account
      };
    }

    const isGuest = () => state.mode === 'guest';
    const isAuthenticated = () => state.mode === 'account' && Boolean(state.account);

    return {
      bootstrap,
      register,
      login,
      loginGoogle,
      enterGuest,
      logout,
      deleteAccount,
      chooseStarter,
      openPack,
      saveDeck,
      getShopCatalog,
      buyPack,
      buyCard,
      claimMatchReward,
      getState,
      isGuest,
      isAuthenticated
    };
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.createAccountClient = createAccountClient;
  if (typeof module === 'object' && module.exports) module.exports = createAccountClient;
})();
