'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {
  createAccountStore,
  INITIAL_ETHERUM,
  SHOP_PRICES,
  MATCH_REWARDS
} = require('./account-store.cjs');

const ARTIFACT_DIR = path.join(__dirname, 'previews');

function testShopAndRewardsUnit() {
  const filePath = path.join(os.tmpdir(), `aethelgate-shop-unit-${Date.now()}.json`);
  try {
    let store = createAccountStore({ filePath, rng: () => 0 });
    const reg = store.register({ email: 'shopunit@example.com', password: 'secret123', username: 'ShopUnitTester' });
    store.chooseStarterFaction(reg.token, 'humanos');

    const catalog = store.getShopCatalog();
    assert.deepEqual(catalog.prices, { pack: 100, normal: 40, unique: 120, resonant: 150, banner: 150 });
    assert.deepEqual(catalog.rewards, { easy: 40, normal: 60, hard: 100 });
    assert.equal(catalog.packs.length, 2, 'Catálogo incluye sobres de Humanos y Ethari');

    const normalCard = catalog.cards.find(c => c.id === 'escudo-cinetico');
    const uniqueCard = catalog.cards.find(c => c.id === 'nexo-primer-ether');
    const resonantCard = catalog.cards.find(c => c.id === 'nyra');
    const bannerCard = catalog.cards.find(c => c.id === 'desfase-temporal');
    assert.equal(normalCard.price, SHOP_PRICES.normal);
    assert.equal(uniqueCard.price, SHOP_PRICES.unique);
    assert.equal(resonantCard.price, SHOP_PRICES.resonant);
    assert.equal(bannerCard.price, SHOP_PRICES.banner);

    // 1. Comprar sobre de Ethari (-100 => 400) y abrirlo
    const boughtPack = store.buyPack(reg.token, 'ethari');
    assert.equal(boughtPack.cost, 100);
    assert.equal(boughtPack.account.wallet.etherum, INITIAL_ETHERUM - 100);
    assert.equal(boughtPack.account.packs[0].id, boughtPack.pack.id);
    const opened = store.openPack(reg.token, boughtPack.pack.id);
    assert.equal(opened.pulledCards.length, 5);

    // 2. Comprar 1 copia faltante de Escudo Cinético (Humanos trae 2 iniciales -> 3/3) (-40 => 360)
    const boughtNormal = store.buyCard(reg.token, 'escudo-cinetico');
    assert.equal(boughtNormal.cost, 40);
    assert.equal(boughtNormal.ownedCount, 3);
    assert.equal(boughtNormal.account.wallet.etherum, 360);
    assert.throws(() => store.buyCard(reg.token, 'escudo-cinetico'), { code: 'MAX_OWNED' });

    // 3. Comprar carta Única de Ethari (-120 => 240)
    const boughtUnique = store.buyCard(reg.token, 'ecos-legado');
    assert.equal(boughtUnique.cost, 120);
    assert.equal(boughtUnique.ownedCount, 1);
    assert.equal(boughtUnique.account.wallet.etherum, 240);
    assert.throws(() => store.buyCard(reg.token, 'ecos-legado'), { code: 'MAX_OWNED' });

    // 4. Comprar Resonante no poseído (-150 => 90)
    const boughtRes = store.buyCard(reg.token, 'nyra');
    assert.equal(boughtRes.cost, 150);
    assert.equal(boughtRes.account.wallet.etherum, 90);
    assert(boughtRes.account.inventory.resonants.includes('nyra'));
    assert.throws(() => store.buyCard(reg.token, 'nyra'), { code: 'ALREADY_OWNED' });

    // 5. Sin saldo suficiente para otro Resonante (90 < 150) o sobre (90 < 100)
    assert.throws(() => store.buyPack(reg.token, 'humanos'), { code: 'INSUFFICIENT_ETHERUM' });
    assert.throws(() => store.buyCard(reg.token, 'desfase-temporal'), { code: 'INSUFFICIENT_ETHERUM' });

    // 6. Recompensas por partida (solo al ganar: fácil 40, normal 60, difícil 100; derrota/empate 0)
    assert.equal(store.claimMatchReward(reg.token, { result: 'loss', difficulty: 'hard', format: 'bo1' }).awarded, 0);
    assert.equal(store.claimMatchReward(reg.token, { result: 'draw', difficulty: 'normal', format: 'bo1' }).awarded, 0);
    assert.equal(store.getSessionAccount(reg.token).wallet.etherum, 90);

    const winEasy = store.claimMatchReward(reg.token, { result: 'win', difficulty: 'easy', format: 'bo1' });
    assert.equal(winEasy.awarded, MATCH_REWARDS.easy);
    assert.equal(winEasy.account.wallet.etherum, 130);

    const winNormal = store.claimMatchReward(reg.token, { result: 'win', difficulty: 'normal', format: 'bo3' });
    assert.equal(winNormal.awarded, MATCH_REWARDS.normal);
    assert.equal(winNormal.account.wallet.etherum, 190);

    const winHard = store.claimMatchReward(reg.token, { result: 'win', difficulty: 'hard', format: 'bo1' });
    assert.equal(winHard.awarded, MATCH_REWARDS.hard);
    assert.equal(winHard.account.wallet.etherum, 290);

    // 7. Ahora sí alcanza para Estandarte (-150 => 140) y límite único
    const boughtBanner = store.buyCard(reg.token, 'desfase-temporal');
    assert.equal(boughtBanner.cost, 150);
    assert.equal(boughtBanner.account.wallet.etherum, 140);
    assert.throws(() => store.buyCard(reg.token, 'desfase-temporal'), { code: 'ALREADY_OWNED' });

    assert.throws(() => store.claimMatchReward(reg.token, { result: 'win', difficulty: 'imposible' }), { code: 'INVALID_DIFFICULTY' });

    // 8. Recarga desde disco
    store = createAccountStore({ filePath });
    const reloaded = store.getSessionAccount(reg.token);
    assert.equal(reloaded.wallet.etherum, 140);
    assert(reloaded.inventory.banners.includes('desfase-temporal'));
    assert(reloaded.inventory.resonants.includes('nyra'));
    assert.equal(reloaded.inventory.cards['escudo-cinetico'], 3);
    assert.equal(reloaded.inventory.cards['ecos-legado'], 1);
    assert(reloaded.ledger.some(e => e.type === 'shop_buy_pack'));
    assert(reloaded.ledger.some(e => e.type === 'shop_buy_card'));
    assert(reloaded.ledger.some(e => e.type === 'match_reward' && e.deltaEtherum === 100));

    console.log('Pruebas unitarias de tienda local y recompensas de Etherum superadas.');
  } finally {
    try { fs.unlinkSync(filePath); } catch {}
  }
}

async function testShopAndRewardsInEdge() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const accountsFile = path.join(os.tmpdir(), `aethelgate-shop-e2e-${Date.now()}.json`);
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

    const profile = path.join(os.tmpdir(), `aethelgate-shop-edge-${Date.now()}`);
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
      const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 25000 });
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
    const snap = async name => {
      if (!fs.existsSync(ARTIFACT_DIR)) return;
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(ARTIFACT_DIR, name), Buffer.from(data, 'base64'));
    };

    await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: origin });
    await until('Boolean(document.querySelector("#auth-form"))');

    // 1. Registrar cuenta y elegir Humanos (500 Etherum, 5 sobres)
    await evaluate('document.querySelector(\'[data-action="auth-tab"][data-tab="register"]\').click(); true');
    await until('Boolean(document.getElementById("auth-username"))');
    await evaluate(`(() => {
      document.getElementById('auth-email').value = 'tienda@aethelgate.local';
      document.getElementById('auth-username').value = 'MercaderKai';
      document.getElementById('auth-password').value = 'claveTienda1';
      document.getElementById('auth-form').requestSubmit();
      return true;
    })()`);
    await until('Boolean(document.querySelector("[data-action=confirm-starter]"))');
    await evaluate('document.querySelector(\'[data-action="confirm-starter"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=open-shop-modal]"))');

    // 2. Abrir Tienda -> Comprar sobre de Ethari (500 -> 400)
    await evaluate('document.querySelector(\'[data-action="open-shop-modal"]\').click(); true');
    await until('document.querySelectorAll("[data-action=shop-buy-pack]").length === 2');
    await evaluate('document.querySelector(\'[data-action="shop-buy-pack"][data-faction="ethari"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=shop-open-bought-pack]"))');
    assert(await evaluate('document.getElementById("account-bar").textContent.includes("400 Etherum") && document.getElementById("account-bar").textContent.includes("Sobres (6)")'), 'Compra de sobre descuenta 100 Etherum y suma 1 sobre');
    await snap('shop-packs-1280x800.png');

    // 3. Abrir el sobre recién comprado desde el puente de la tienda
    await evaluate('document.querySelector(\'[data-action="shop-open-bought-pack"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=open-welcome-pack].pack-envelope"))');
    assert(await evaluate('document.querySelector(".pack-envelope").classList.contains("faction-ethari")'), 'El sobre comprado de Ethari aparece primero listo para abrir');
    await evaluate('document.querySelector(\'[data-action="open-welcome-pack"]\').click(); true');
    await until('document.querySelectorAll(".pack-flip-card").length === 5');
    await evaluate('document.querySelector(\'[data-action="flip-all-pack-cards"]\').click(); true');
    await until('document.querySelectorAll(".pack-flip-card.is-flipped").length === 5');
    await evaluate('document.getElementById("packs-modal-close").click(); true');

    // 4. Volver a la tienda, cambiar a Cartas individuales y comprar normal (-40 => 360) + Resonante (-150 => 210)
    await evaluate('document.querySelector(\'[data-action="open-shop-modal"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=shop-tab][data-tab=cards]"))');
    await evaluate('document.querySelector(\'[data-action="shop-tab"][data-tab="cards"]\').click(); true');
    await until('document.querySelectorAll("[data-action=shop-buy-card]").length > 10');

    // Comprar Escudo Cinético (normal 40 -> 360)
    await evaluate('document.querySelector(\'[data-action="shop-buy-card"][data-id="escudo-cinetico"]\').click(); true');
    await until('document.getElementById("account-bar").textContent.includes("360 Etherum")');

    // Filtrar Ethari + Resonantes y comprar un Resonante disponible (-150 -> 210)
    await evaluate('document.querySelector(\'[data-action="shop-filter-faction"][data-value="ethari"]\').click(); true');
    await evaluate('document.querySelector(\'[data-action="shop-filter-category"][data-value="resonant"]\').click(); true');
    const boughtResId = await evaluate(`(() => {
      const btn = [...document.querySelectorAll('[data-action="shop-buy-card"]')].find(b => !b.disabled);
      if (!btn) return null;
      btn.click();
      return btn.dataset.id;
    })()`);
    assert(boughtResId, 'Existe al menos un Resonante Ethari comprable en la tienda');
    await until('document.getElementById("account-bar").textContent.includes("210 Etherum")');

    // Volver al filtro de todas las cartas de Humanos para capturar vista rica
    await evaluate('document.querySelector(\'[data-action="shop-filter-faction"][data-value="humanos"]\').click(); true');
    await evaluate('document.querySelector(\'[data-action="shop-filter-category"][data-value="all"]\').click(); true');
    await snap('shop-cards-1280x800.png');

    // 5. Verificar responsividad y sin overflow en 844x390 y 390x844
    await call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Tienda sin overflow horizontal en 844x390');
    await snap('shop-cards-844x390.png');
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Tienda sin overflow horizontal en 390x844');
    await snap('shop-cards-390x844.png');
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await evaluate('document.getElementById("shop-modal-close").click(); true');

    // Recargar para validar persistencia real
    await call('Page.reload', { ignoreCache: true });
    await until('document.getElementById("account-bar").textContent.includes("210 Etherum")');

    // 6. Verificar recompensa de Etherum en pantalla de Victoria (Bo1 Difícil +100 y Bo3 Normal +60 x juego ganado) + Modo Invitado (0)
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    const motion = fs.readFileSync(path.join(__dirname, 'card-motion.js'), 'utf8');
    const modules = [
      'src/data/catalog.js', 'src/engine/deck-rules.js', 'src/engine/progression.js',
      'src/engine/series.js', 'src/engine/persistence.js', 'src/engine/chain.js',
      'src/factions/ethari.js', 'src/engine/combat.js', 'src/ai/ai.js',
      'src/net/account-client.js'
    ].map(f => fs.readFileSync(path.join(__dirname, f), 'utf8'));
    let app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
    const hook = 'globalThis.shopTest={win(){finishGame(0,"Victoria verificada.");},lose(){finishGame(1,"Derrota verificada.");},get state(){return state;}};';
    const insert = app.lastIndexOf('  boot();');
    app = app.slice(0, insert) + hook + app.slice(insert);

    const frameCheck = await evaluate(`(async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;inset:0;width:1280px;height:800px;z-index:9999;border:0;background:#07101d';
      document.body.appendChild(frame);
      frame.srcdoc = ${JSON.stringify(html)};
      await new Promise(r => frame.onload = r);
      const w = frame.contentWindow;
      w.eval(${JSON.stringify(motion)});
      ${modules.map(m => `w.eval(${JSON.stringify(m)});`).join('')}
      w.eval(${JSON.stringify(app)});
      const d = w.document;
      const waitFrame = async fn => {
        for (let i = 0; i < 120; i++) {
          if (fn()) return;
          await new Promise(r => setTimeout(r, 50));
        }
        throw new Error('Timeout en iframe de prueba');
      };

      await waitFrame(() => d.querySelector('[data-action="choose-deck"][data-id="humanos"]'));
      d.querySelector('[data-action="choose-deck"][data-id="humanos"]').click();
      d.querySelector('[data-action="play-deck"]').click();
      ['astra','darek','kaira'].forEach(id => d.querySelector('[data-action="toggle-team"][data-id="'+id+'"]').click());
      d.querySelector('[data-action="choose-match-banner"]').click();
      const diff = d.getElementById('ai-difficulty');
      diff.value = 'hard';
      diff.dispatchEvent(new w.Event('change', { bubbles: true }));
      d.querySelector('[data-action="start-game"]').click();
      const random = w.Math.random; w.Math.random = () => 0;
      try { d.querySelector('[data-action="turn-order-move"][data-id="Papel"]').click(); }
      finally { w.Math.random = random; }
      await new Promise(r => setTimeout(r, 300));
      d.querySelector('[data-action="choose-first-player"][data-id="start"]').click();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await waitFrame(() => w.shopTest.state.screen === 'game');

      w.shopTest.win();
      await waitFrame(() => {
        const pill = d.querySelector('.victory-reward-pill:not(.is-pending)');
        return pill && pill.textContent.includes('+100 Etherum');
      });
      const bo1RewardText = d.querySelector('.victory-reward-pill').textContent;
      const barAfterBo1 = d.getElementById('account-bar').textContent;

      // Probar también Bo3 Normal: Juego 1 ganado (+60), Juego 2 perdido (+0), Juego 3 ganado (+60)
      d.querySelector('[data-action="back-to-squad"]').click();
      await waitFrame(() => d.getElementById('ai-difficulty'));
      const diff2 = d.getElementById('ai-difficulty');
      diff2.value = 'normal';
      diff2.dispatchEvent(new w.Event('change', { bubbles: true }));
      const fmt2 = d.getElementById('match-format');
      fmt2.value = 'bo3';
      fmt2.dispatchEvent(new w.Event('change', { bubbles: true }));
      d.querySelector('[data-action="start-game"]').click();
      const r2 = w.Math.random; w.Math.random = () => 0;
      try { d.querySelector('[data-action="turn-order-move"][data-id="Papel"]').click(); }
      finally { w.Math.random = r2; }
      await new Promise(r => setTimeout(r, 300));
      d.querySelector('[data-action="choose-first-player"][data-id="start"]').click();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await waitFrame(() => w.shopTest.state.screen === 'game');

      w.shopTest.win(); // +60 => 370
      await waitFrame(() => {
        const pill = d.querySelector('.victory-reward-pill:not(.is-pending)');
        return pill && pill.textContent.includes('+60 Etherum');
      });
      d.querySelector('[data-action="next-series-game"]').click();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await waitFrame(() => w.shopTest.state.screen === 'game');

      w.shopTest.lose(); // +0 => 370
      await waitFrame(() => d.querySelector('[data-action="open-sideboard"]'));
      d.querySelector('[data-action="open-sideboard"]').click();
      d.querySelector('[data-action="confirm-sideboard"]').click();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await waitFrame(() => w.shopTest.state.screen === 'game');

      w.shopTest.win(); // +60 => 430
      await waitFrame(() => {
        const pill = d.querySelector('.victory-reward-pill:not(.is-pending)');
        return pill && pill.textContent.includes('430 Etherum');
      });
      const finalBar = d.getElementById('account-bar').textContent;
      const rewardBannerVisible = Boolean(d.querySelector('.victory-reward-pill'));
      return { bo1RewardText, barAfterBo1, finalBar, rewardBannerVisible };
    })()`);

    assert(frameCheck.bo1RewardText.includes('+100 Etherum'), 'Victoria en Difícil muestra +100 Etherum');
    assert(frameCheck.barAfterBo1.includes('310 Etherum'), 'Barra de cuenta actualiza a 310 Etherum');
    assert(frameCheck.finalBar.includes('430 Etherum'), 'Bo3 acredita +60 por cada victoria individual (210 + 100 + 60 + 60 = 430)');
    await snap('victory-reward-1280x800.png');
    await evaluate('document.querySelector("iframe")?.remove(); true');

    // 7. Verificar que Modo Invitado NO otorga Etherum al ganar
    await evaluate('document.querySelector(\'[data-action="open-packs-modal"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=account-logout]"))');
    await evaluate('document.querySelector(\'[data-action="account-logout"]\').click(); true');
    await until('Boolean(document.querySelector("[data-action=enter-guest]"))');
    await evaluate('document.querySelector(\'[data-action="enter-guest"]\').click(); true');
    await until('document.getElementById("account-bar").textContent.includes("Invitado")');

    const guestVictory = await evaluate(`(async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;inset:0;width:1280px;height:800px;z-index:9999;border:0;background:#07101d';
      document.body.appendChild(frame);
      frame.srcdoc = ${JSON.stringify(html)};
      await new Promise(r => frame.onload = r);
      const w = frame.contentWindow;
      w.eval(${JSON.stringify(motion)});
      ${modules.map(m => `w.eval(${JSON.stringify(m)});`).join('')}
      w.eval(${JSON.stringify(app)});
      const d = w.document;
      const waitFrame = async fn => {
        for (let i = 0; i < 120; i++) {
          if (fn()) return;
          await new Promise(r => setTimeout(r, 50));
        }
        throw new Error('Timeout en iframe invitado');
      };
      await waitFrame(() => d.querySelector('[data-action="choose-deck"][data-id="humanos"]'));
      d.querySelector('[data-action="choose-deck"][data-id="humanos"]').click();
      d.querySelector('[data-action="play-deck"]').click();
      ['astra','darek','kaira'].forEach(id => d.querySelector('[data-action="toggle-team"][data-id="'+id+'"]').click());
      d.querySelector('[data-action="choose-match-banner"]').click();
      d.querySelector('[data-action="start-game"]').click();
      const r = w.Math.random; w.Math.random = () => 0;
      try { d.querySelector('[data-action="turn-order-move"][data-id="Papel"]').click(); }
      finally { w.Math.random = r; }
      await new Promise(r => setTimeout(r, 300));
      d.querySelector('[data-action="choose-first-player"][data-id="start"]').click();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await waitFrame(() => w.shopTest.state.screen === 'game');
      w.shopTest.win();
      await new Promise(r => setTimeout(r, 250));
      const hasRewardPill = Boolean(d.querySelector('.victory-reward-pill'));
      const guestMsg = d.querySelector('.defeat-reason')?.textContent || '';
      frame.remove();
      return { hasRewardPill, guestMsg };
    })()`);
    assert.equal(guestVictory.hasRewardPill, false, 'Modo invitado no muestra ni otorga recompensa de Etherum');
    assert(guestVictory.guestMsg.includes('no se registra') && guestVictory.guestMsg.includes('Etherum'), 'Mensaje de victoria aclara límite de modo invitado');

    console.log('Tienda local, compra de sobres/cartas y recompensas por victoria verificadas en Edge headless.');
    await cdp('Browser.close');
    socket.close();
  } finally {
    try { socket?.close(); } catch {}
    browser?.kill();
    server.kill();
    try { fs.unlinkSync(accountsFile); } catch {}
  }
}

(async () => {
  testShopAndRewardsUnit();
  await testShopAndRewardsInEdge();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
