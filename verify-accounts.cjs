'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { createAccountStore, INITIAL_ETHERUM, WELCOME_PACK_COUNT, WELCOME_PACK_SIZE } = require('./account-store.cjs');

async function testAccountStoreUnit() {
  const filePath = path.join(os.tmpdir(), `aethelgate-accounts-unit-${Date.now()}.json`);
  try {
    let store = createAccountStore({ filePath });

    // 1. Registro y login por correo
    const reg = store.register({ email: 'Kai@Example.com', password: 'secret123', username: 'KaiVanguard' });
    assert.ok(reg.token, 'Registro emite token de sesión');
    assert.equal(reg.account.email, 'kai@example.com');
    assert.equal(reg.account.username, 'KaiVanguard');
    assert.equal(reg.account.starterFaction, null);

    assert.throws(() => store.register({ email: 'kai@example.com', password: 'secret123', username: 'OtroNombre' }), { code: 'EMAIL_EXISTS' });
    assert.throws(() => store.register({ email: 'otro@example.com', password: 'secret123', username: 'kaivanguard' }), { code: 'USERNAME_EXISTS' });
    assert.throws(() => store.login({ email: 'kai@example.com', password: 'mal' }), { code: 'INVALID_CREDENTIALS' });

    const loginRes = store.login({ email: 'kai@example.com', password: 'secret123' });
    assert.ok(loginRes.token);

    // 2. Onboarding de facción inicial (Humanos)
    assert.throws(() => store.chooseStarterFaction(loginRes.token, 'drkonic'), { code: 'INVALID_FACTION' });
    const afterStarter = store.chooseStarterFaction(loginRes.token, 'humanos');
    assert.equal(afterStarter.starterFaction, 'humanos');
    assert.equal(afterStarter.wallet.etherum, INITIAL_ETHERUM);
    assert.equal(afterStarter.packs.length, WELCOME_PACK_COUNT);
    assert.deepEqual(afterStarter.inventory.resonants, ['astra', 'darek', 'kaira']);
    assert.deepEqual(afterStarter.inventory.banners, ['doctrina']);
    const totalStarterCards = Object.values(afterStarter.inventory.cards).reduce((a, b) => a + b, 0);
    assert.equal(totalStarterCards, 50, 'Deck básico debe contener exactamente 50 cartas');
    assert.throws(() => store.chooseStarterFaction(loginRes.token, 'ethari'), { code: 'STARTER_ALREADY_CHOSEN' });
    const principal = afterStarter.decks.humanos;
    const rush = { id: 'rush-deck', name: 'Ofensiva' };
    const defense = { id: 'defense-deck', name: 'Defensa' };
    store.saveDeck(loginRes.token, 'humanos', { ...principal, profile: rush });
    store.saveDeck(loginRes.token, 'humanos', { ...principal, resonants: [...principal.resonants].reverse(), profile: defense });
    assert.throws(() => store.saveDeck(loginRes.token, 'humanos', {
      ...principal, profile: { id: 'another-deck', name: 'ofensiva' }
    }), { code: 'DUPLICATE_DECK_NAME' });
    const updated = store.saveDeck(loginRes.token, 'humanos', { ...principal, banners: [], profile: rush });
    assert.deepEqual(updated.decks.humanos, principal);
    assert.equal(updated.deckProfiles.humanos.length, 2);
    assert.deepEqual(updated.deckProfiles.humanos[0].config.banners, []);
    assert.deepEqual(updated.deckProfiles.humanos[1].config.resonants, [...principal.resonants].reverse());

    // 3. Apertura de los 5 sobres de bienvenida
    for (let i = 0; i < WELCOME_PACK_COUNT; i++) {
      const packId = store.getSessionAccount(loginRes.token).packs[0].id;
      const opened = store.openPack(loginRes.token, packId);
      assert.equal(opened.pulledCards.length, WELCOME_PACK_SIZE, 'Cada sobre entrega 5 cartas');
      assert.equal(opened.account.packs.length, WELCOME_PACK_COUNT - i - 1);
    }

    // 4. Recarga desde disco (simula reinicio/reinstalación)
    store = createAccountStore({ filePath });
    const reloaded = store.getSessionAccount(loginRes.token);
    assert.equal(reloaded.wallet.etherum, 500);
    assert.equal(reloaded.packs.length, 0);
    assert.deepEqual(reloaded.deckProfiles.humanos.map(entry => entry.name), ['Ofensiva', 'Defensa']);
    const totalOwnedAfterPacks = Object.values(reloaded.inventory.cards).reduce((a, b) => a + b, 0) + reloaded.inventory.resonants.length;
    assert.equal(totalOwnedAfterPacks, 53 + WELCOME_PACK_COUNT * WELCOME_PACK_SIZE);

    // 5. Validación de propiedad en saveDeck
    const badDeck = JSON.parse(JSON.stringify(reloaded.decks.humanos));
    badDeck.banners = ['desfase-temporal'];
    assert.throws(() => store.saveDeck(loginRes.token, 'humanos', badDeck), { code: 'INVALID_DECK' });

    const badResDeck = JSON.parse(JSON.stringify(reloaded.decks.humanos));
    badResDeck.resonants.push('nyra');
    if (!reloaded.inventory.resonants.includes('nyra')) {
      assert.throws(() => store.saveDeck(loginRes.token, 'humanos', badResDeck), { code: 'CARD_NOT_OWNED' });
    }

    // 6. Acceso con Google (flujo local) y eliminación de cuenta
    const googleStep1 = store.loginGoogle({ email: 'duelistagoogle@gmail.com' });
    assert.equal(googleStep1.needsUsername, true);
    const googleStep2 = store.loginGoogle({ email: 'duelistagoogle@gmail.com', username: 'GoogleDuelist' });
    assert.ok(googleStep2.token);
    assert.equal(googleStep2.account.provider, 'google');
    const googleReturning = store.loginGoogle({ email: 'duelistagoogle@gmail.com' });
    assert.equal(googleReturning.account.username, 'GoogleDuelist');

    store.deleteAccount(googleReturning.token);
    assert.throws(() => store.getSessionAccount(googleReturning.token), { status: 401 });

    console.log('Pruebas unitarias de cuentas, onboarding, Etherum, 5 sobres y recuperación superadas.');
  } finally {
    try { fs.unlinkSync(filePath); } catch {}
  }
}

async function testAccountsInEdge() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const accountsFile = path.join(os.tmpdir(), `aethelgate-accounts-e2e-${Date.now()}.json`);
  const origin = 'http://127.0.0.1:18765';
  const server = spawn(process.execPath, ['server.cjs'], {
    cwd: __dirname,
    env: { ...process.env, AETHELGATE_PORT: '18765', AETHELGATE_ACCOUNTS_FILE: accountsFile },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let browser, socket;
  try {
    let available = false;
    for (let i = 0; i < 60; i++) {
      try { available = (await fetch(`${origin}/api/health`)).ok; if (available) break; } catch {}
      await wait(100);
    }
    assert(available, 'Servidor con /api/health disponible.');

    const profile = path.join(os.tmpdir(), `aethelgate-accounts-edge-${Date.now()}`);
    const edge = process.env.AETHELGATE_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    browser = spawn(edge, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });

    const endpoint = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(Error('El navegador no inició CDP: ' + log.slice(-500))), 20000);
      browser.stderr.on('data', chunk => {
        log += chunk;
        const match = log.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      browser.on('error', error => { clearTimeout(timer); reject(error); });
    });

    socket = new WebSocket(endpoint);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let sequence = 0;
    const pending = new Map();
    socket.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (!msg.id) return;
      const op = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) op.reject(Error(JSON.stringify(msg.error)));
      else op.resolve(msg.result);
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
    const until = async expression => {
      for (let i = 0; i < 120; i++) {
        try { if (await evaluate(expression)) return; } catch {}
        await wait(100);
      }
      throw Error('Tiempo agotado esperando: ' + expression);
    };
    const artifactDir = path.join(__dirname, 'previews');
    const snap = async name => {
      if (!fs.existsSync(artifactDir)) return;
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(artifactDir, name), Buffer.from(data, 'base64'));
    };

    await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: origin });
    await until('Boolean(document.querySelector("#auth-form") && document.querySelector("[data-action=enter-guest]"))');
    assert(await evaluate('document.querySelectorAll(".auth-fan-card").length === 3'), 'Auth muestra el abanico de 3 facciones');
    await snap('auth-login-1280x800.png');

    // Comprobar Auth sin overflow en 390x844 y 844x390
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await wait(120);
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Auth sin overflow horizontal en 390x844');
    await snap('auth-mobile-390x844.png');
    await call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    await wait(120);
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Auth sin overflow horizontal en 844x390');
    await snap('auth-landscape-844x390.png');
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

    // Registro con correo + contraseña + nombre de duelista
    await evaluate('document.querySelector(\'[data-action="auth-tab"][data-tab="register"]\').click(); true');
    await until('Boolean(document.getElementById("auth-username"))');
    await snap('auth-register-1280x800.png');
    await evaluate(`(() => {
      document.getElementById('auth-email').value = 'ethari.player@aethelgate.local';
      document.getElementById('auth-username').value = 'AethyrTester';
      document.getElementById('auth-password').value = 'claveSegura99';
      document.getElementById('auth-form').requestSubmit();
      return true;
    })()`);
    await until('Boolean(document.querySelector("[data-action=confirm-starter]"))');

    // Onboarding sin overflow en móvil
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Onboarding sin overflow horizontal en 390x844');
    await call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Onboarding sin overflow horizontal en 844x390');
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    // Elegir Ethari como facción inicial
    await evaluate('document.querySelector(\'[data-action="pick-starter"][data-id="ethari"]\').click(); true');
    await evaluate('document.querySelector(\'[data-action="confirm-starter"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=choose-deck]"))');
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(120);
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Selección de facción sin overflow horizontal en 1280x800');
    await snap('topbar-factions-1280x800.png');
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await wait(120);
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Selección de facción sin overflow horizontal en 390x844');
    await snap('topbar-factions-390x844.png');
    await call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    await wait(120);
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Selección de facción sin overflow horizontal en 844x390');
    await snap('topbar-factions-844x390.png');
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    const accountSummary = await evaluate(`({
      barText: document.getElementById('account-bar').textContent,
      ethariBadge: document.querySelector('[data-id="ethari"] .deck-status-badge')?.textContent,
      humanosBadge: document.querySelector('[data-id="humanos"] .deck-status-badge')?.textContent
    })`);
    assert(accountSummary.barText.includes('@AethyrTester'), 'Topbar muestra nombre de duelista');
    assert(accountSummary.barText.includes('500 Etherum'), 'Topbar muestra 500 Etherum');
    assert(accountSummary.barText.includes('Sobres (5)'), 'Topbar muestra 5 sobres de bienvenida');
    assert.equal(accountSummary.ethariBadge, 'DISPONIBLE');
    assert.equal(accountSummary.humanosBadge, 'SIN DECK');

    await evaluate(`(() => {
      document.querySelector('[data-action="choose-deck"][data-id="ethari"]').click();
      document.querySelector('[data-action="name-deck-copy"]').click();
      document.querySelector('#deck-profile-name').value='Ethari de prueba';
      document.querySelector('#deck-name-form').requestSubmit();
      return true;
    })()`);
    await until('document.querySelector(".deck-manager-status")?.textContent.includes("guardado en tu cuenta")');
    await evaluate('document.querySelector("[data-action=back-deck-list]").click();true');

    // Abrir 1 sobre de bienvenida con animación, cartas boca abajo, giro individual y "Dar vuelta todas"
    await evaluate('document.querySelector(\'[data-action="open-packs-modal"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=open-welcome-pack].pack-envelope"))');
    await evaluate('document.querySelector(\'[data-action="open-welcome-pack"]\').click(); true');
    await until('document.querySelectorAll(".pack-flip-card").length === 5');
    assert.equal(await evaluate('document.querySelectorAll(".pack-flip-card:not(.is-flipped)").length'), 5, 'Las 5 cartas salen boca abajo primero');
    assert.equal(await evaluate('document.getElementById("flip-all-pack-btn")?.hidden'), false, 'Botón Dar vuelta todas visible');
    await evaluate('document.querySelector(\'[data-action="flip-pack-card"][data-index="0"]\').click(); true');
    assert.equal(await evaluate('document.querySelectorAll(".pack-flip-card.is-flipped").length'), 1, 'Al tocar una carta se da vuelta');
    assert(await evaluate('document.querySelector(\'[data-index="0"]\').classList.contains("is-new") && document.querySelector(\'[data-index="0"] .pack-badge.is-new\').textContent.includes("NUEVA")'), 'Carta nueva muestra brillo dorado y etiqueta NUEVA');
    await evaluate('document.querySelector(\'[data-action="flip-all-pack-cards"]\').click(); true');
    await until('document.querySelectorAll(".pack-flip-card.is-flipped").length === 5');
    assert.equal(await evaluate('document.getElementById("flip-all-pack-btn")?.hidden'), true, 'Botón Dar vuelta todas se oculta al revelar las 5');
    assert(await evaluate('document.getElementById("account-bar").textContent.includes("Sobres (4)")'), 'Quedan 4 sobres tras abrir uno');
    await evaluate('document.getElementById("packs-modal-close").click(); true');

    // Verificar que el deck inicial Ethari (50 cartas, 3 Resonantes) permite abrir la escuadra y jugar
    await evaluate('document.querySelector(\'[data-action="choose-deck"][data-id="ethari"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=play-deck]"))');
    assert.equal(await evaluate('document.querySelector("[data-action=play-deck]").disabled'), false, 'Deck inicial con 3 Resonantes está listo para jugar');
    await evaluate('document.querySelector("[data-action=play-deck]").click(); true');
    await until('document.querySelectorAll("[data-action=toggle-team]").length === 3 || document.querySelectorAll("[data-action=toggle-team]").length === 4');

    // Simular desinstalación/reinstalación limpiando todo localStorage y recargando
    await evaluate('localStorage.clear(); true');
    await call('Page.reload', { ignoreCache: true });
    await until('Boolean(document.querySelector("#auth-form"))');
    await evaluate(`(() => {
      document.getElementById('auth-email').value = 'ethari.player@aethelgate.local';
      document.getElementById('auth-password').value = 'claveSegura99';
      document.getElementById('auth-form').requestSubmit();
      return true;
    })()`);
    await until('Boolean(document.querySelector("[data-action=choose-deck]"))');
    assert(await evaluate('document.getElementById("account-bar").textContent.includes("500 Etherum") && document.getElementById("account-bar").textContent.includes("Sobres (4)")'), 'Tras limpiar localStorage, el login recupera Etherum, sobres e inventario');
    await evaluate('document.querySelector("[data-action=choose-deck][data-id=ethari]").click();true');
    assert(await evaluate('[...document.querySelector("#deck-profile").options].some(option=>option.textContent==="Ethari de prueba")'),
      'El login recupera el mazo con nombre desde la cuenta');
    await evaluate('document.querySelector("[data-action=back-deck-list]").click();true');

    // Probar Modo Invitado
    await evaluate('document.querySelector(\'[data-action="open-packs-modal"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=account-logout]"))');
    await evaluate('document.querySelector(\'[data-action="account-logout"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=enter-guest]"))');
    await evaluate('document.querySelector(\'[data-action="enter-guest"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=choose-deck]"))');
    assert(await evaluate('document.getElementById("account-bar").textContent.includes("Invitado")'), 'Modo invitado activo y limpio');

    console.log('Cuentas, onboarding, apertura de sobres, recuperación post-limpieza y Modo Invitado verificados en Edge.');
    await cdp('Browser.close');
    socket.close();
  } finally {
    try { socket?.close(); } catch {}
    try { browser?.kill('SIGKILL'); } catch {}
    try { server.kill('SIGKILL'); } catch {}
    try { fs.unlinkSync(accountsFile); } catch {}
  }
}

(async () => {
  await testAccountStoreUnit();
  await testAccountsInEdge();
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
