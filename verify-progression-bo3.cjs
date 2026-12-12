'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const Catalog = require('./src/data/catalog.js');
const DeckRules = require('./src/engine/deck-rules.js');
const createProgression = require('./src/engine/progression.js');
const Series = require('./src/engine/series.js');
const { createAccountStore } = require('./account-store.cjs');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
    removeItem: key => map.delete(key)
  };
}

function testProgressionUnit() {
  const storage = makeMemoryStorage();
  const prog = createProgression({ storage });

  const empty = prog.getSummary();
  assert.equal(empty.played, 0);
  assert.equal(empty.winRate, 0);
  assert.equal(empty.currentStreak, 0);

  prog.recordMatch({ result: 'win', deckId: 'humanos', aiDeckId: 'ethari', difficulty: 'hard', format: 'bo3', turns: 16, durationMs: 120000, reason: 'Derrotaste al rival' });
  prog.recordMatch({ result: 'win', deckId: 'humanos', aiDeckId: 'humanos', difficulty: 'normal', format: 'bo1', turns: 12, durationMs: 90000, reason: 'Victoria' });
  prog.recordMatch({ result: 'loss', deckId: 'ethari', aiDeckId: 'humanos', difficulty: 'hard', format: 'bo3', turns: 20, durationMs: 150000, reason: 'Derrota' });
  prog.recordSeries({ result: 'win', deckId: 'humanos', aiDeckId: 'ethari', difficulty: 'hard', score: [2, 1] });

  const s = prog.getSummary();
  assert.equal(s.played, 3);
  assert.equal(s.wins, 2);
  assert.equal(s.losses, 1);
  assert.equal(s.draws, 0);
  assert.equal(s.currentStreak, 0);
  assert.equal(s.bestStreak, 2);
  assert.equal(s.avgTurns, 16);
  assert.equal(s.avgDurationMs, 120000);
  assert.equal(s.byFaction.humanos.wins, 2);
  assert.equal(s.byFaction.ethari.losses, 1);
  assert.equal(s.byDifficulty.hard.played, 2);
  assert.equal(s.series.wins, 1);
  assert.equal(s.history.length, 3);

  // Límite de 20 entradas en historial
  for (let i = 0; i < 22; i++) {
    prog.recordMatch({ result: 'win', deckId: 'humanos', aiDeckId: 'humanos', difficulty: 'easy', turns: 10, durationMs: 30000 });
  }
  const capped = prog.getSummary();
  assert.equal(capped.played, 25);
  assert.equal(capped.history.length, 20);
  assert.equal(capped.currentStreak, 22);
  assert.equal(capped.bestStreak, 22);

  // JSON corrupto no debe romper la lectura
  storage.setItem(prog.STATS_STORAGE_KEY, '{corrupto');
  const recovered = prog.getSummary();
  assert.equal(recovered.played, 0);

  prog.recordMatch({ result: 'draw', deckId: 'ethari', aiDeckId: 'ethari', difficulty: 'normal', turns: 10, durationMs: 10000 });
  assert.equal(prog.getSummary().draws, 1);
  prog.clear();
  assert.equal(prog.getSummary().played, 0);

  console.log('Progresión local verificada: métricas, rachas, límite de historial, resiliencia y reinicio.');
}

function testSeriesUnit() {
  const hDeck = Catalog.DECKS.find(d => d.id === 'humanos');
  const eDeck = Catalog.DECKS.find(d => d.id === 'ethari');
  const hConfig = DeckRules.defaultDeckConfig(hDeck);
  const eConfig = DeckRules.defaultDeckConfig(eDeck);

  assert.equal(Object.values(hConfig.sideDeck).reduce((a, b) => a + b, 0), DeckRules.SIDE_DECK_SIZE);
  assert.equal(Object.values(eConfig.sideDeck).reduce((a, b) => a + b, 0), DeckRules.SIDE_DECK_SIZE);

  const series = Series.createSeries({
    format: 'bo3',
    sides: [
      {
        deckId: 'humanos',
        team: ['astra', 'darek', 'kaira'],
        bench: ['kaeila', 'nyra'],
        banner: 'doctrina',
        banners: ['doctrina'],
        mainCounts: { ...hConfig.counts },
        sideCounts: { ...hConfig.sideDeck }
      },
      {
        deckId: 'ethari',
        team: ['aethyr', 'aethlysiel', 'ilyrion'],
        bench: ['saevelyn', 'vaelthara'],
        banner: 'desfase-temporal',
        banners: ['desfase-temporal'],
        mainCounts: { ...eConfig.counts },
        sideCounts: { ...eConfig.sideDeck }
      }
    ]
  });

  // Juego 1: gana IA (index 1) -> Humanos (index 0) puede ajustar
  Series.recordGameResult(series, 1, { turns: 14, durationMs: 60000 });
  assert.deepEqual(series.scores, [0, 1]);
  assert.equal(series.winner, null);
  assert.equal(series.lastLoser, 0);

  // El ganador (index 1) NO puede realizar ajustes
  const winnerAttempt = Series.applyLoserAdjustments(series, 1, { firstPlayerChoice: 1 });
  assert.equal(winnerAttempt.ok, false);

  // Validaciones de errores Sección 16
  const badResonant = Series.validateSideboardAdjustments({
    currentTeam: series.sides[0].team,
    bench: series.sides[0].bench,
    mainCounts: series.sides[0].mainCounts,
    sideCounts: series.sides[0].sideCounts,
    swapOutResonant: 'astra',
    swapInResonant: null,
    firstPlayerChoice: 0
  });
  assert.equal(badResonant.ok, false);

  const tooManySwaps = Series.validateSideboardAdjustments({
    currentTeam: series.sides[0].team,
    bench: series.sides[0].bench,
    mainCounts: series.sides[0].mainCounts,
    sideCounts: series.sides[0].sideCounts,
    cardsOut: ['sabotaje', 'sabotaje', 'sabotaje', 'visor', 'visor', 'visor'],
    cardsIn: ['cobertura', 'interferencia', 'reparacion', 'restauracion', 'dron', 'fuego'],
    firstPlayerChoice: 0
  });
  assert.equal(tooManySwaps.ok, false);

  // Ajuste legal del perdedor: 1 Resonante de Banca + 1 carta válida del Side Deck + elegir inicio
  const goodApply = Series.applyLoserAdjustments(series, 0, {
    swapOutResonant: 'astra',
    swapInResonant: 'nyra',
    cardsOut: ['sabotaje'],
    cardsIn: ['escudo-cinetico'],
    firstPlayerChoice: 0
  });
  assert.equal(goodApply.ok, true, goodApply.errors?.join(' '));
  assert.equal(series.gameNumber, 2);
  assert.equal(series.nextFirstPlayer, 0);
  assert(series.sides[0].team.includes('nyra') && !series.sides[0].team.includes('astra'));
  assert(series.sides[0].bench.includes('astra') && !series.sides[0].bench.includes('nyra'));
  assert.equal(series.sides[0].mainCounts['escudo-cinetico'], 3);
  assert.equal(series.sides[0].mainCounts.sabotaje, 2);
  assert.equal(Object.values(series.sides[0].mainCounts).reduce((a, b) => a + b, 0), 50);

  // Juego 2: gana jugador (index 0) -> ahora IA es lastLoser y elige ajustes legales
  Series.recordGameResult(series, 0, { turns: 12, durationMs: 55000 });
  assert.deepEqual(series.scores, [1, 1]);
  assert.equal(series.winner, null);
  assert.equal(series.lastLoser, 1);

  const aiPlan = Series.chooseAISideboardAdjustments(series, 'hard');
  const aiApplied = Series.applyLoserAdjustments(series, 1, aiPlan.adjustments);
  assert.equal(aiApplied.ok, true, aiApplied.errors?.join(' '));
  assert(series.sides[1].team.includes('vaelthara'), 'La IA Ethari debe incorporar a Vaelthara desde su Banca al perder.');
  assert.equal(Object.values(series.sides[1].mainCounts).reduce((a, b) => a + b, 0), 50);

  // Juego 3: gana jugador -> serie concluye 2-1
  Series.recordGameResult(series, 0, { turns: 15, durationMs: 70000 });
  assert.deepEqual(series.scores, [2, 1]);
  assert.equal(series.winner, 0);

  console.log('Motor Bo3 y Side Deck verificados: Sección 16, validaciones, marcador 2-1 y ajustes automáticos de IA.');
}

async function testBrowserBo3AndStats() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const accountsFile = path.join(os.tmpdir(), 'aethelgate-bo3-accounts-' + Date.now() + '.json');
  const seedStore = createAccountStore({ filePath: accountsFile });
  const reg = seedStore.register({ email: 'bo3.tester@aethelgate.local', password: 'claveBo399', username: 'Bo3Tester' });
  seedStore.chooseStarterFaction(reg.token, 'humanos');
  const rawDb = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
  rawDb.users[0].inventory.resonants.push('nyra');
  rawDb.users[0].decks.humanos.resonants.push('nyra');
  fs.writeFileSync(accountsFile, JSON.stringify(rawDb, null, 2), 'utf8');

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
      try { available = (await fetch(origin)).ok; if (available) break; } catch {}
      await wait(100);
    }
    assert(available, 'No se pudo conectar al servidor local.');

    const profile = path.join(os.tmpdir(), 'aethelgate-bo3-check-' + Date.now());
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

    await call('Page.enable');
    await call('Page.navigate', { url: origin });
    for (let i = 0; i < 100; i++) {
      await wait(100);
      if (await evaluate('Boolean(document.querySelector("#auth-form"))')) break;
    }
    await evaluate(`(() => {
      document.getElementById('auth-email').value = 'bo3.tester@aethelgate.local';
      document.getElementById('auth-password').value = 'claveBo399';
      document.getElementById('auth-form').requestSubmit();
      return true;
    })()`);
    let ready = false;
    for (let i = 0; i < 100; i++) {
      await wait(100);
      ready = await evaluate('Boolean(document.querySelector("[data-action=choose-deck]"))');
      if (ready) break;
    }
    assert(ready, 'Pantalla inicial cargada con cuenta.');

    // 1. Móvil 390x844 sin overflow con Historial y Reglas en topbar
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Sin overflow horizontal en móvil 390x844');

    // Abrir y cerrar modal de Historial vacío
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate('document.getElementById("stats-toggle").click(); true');
    assert(await evaluate('!document.getElementById("stats-modal").hidden && document.getElementById("stats-modal-body").textContent.includes("Aún no registras partidas")'), 'Modal de Historial abre con estado vacío.');
    await evaluate('document.getElementById("stats-modal-close").click(); true');
    assert(await evaluate('document.getElementById("stats-modal").hidden'), 'Modal de Historial cierra correctamente.');

    // 2. Iniciar serie Bo3 en la aplicación real y verificar persistencia al recargar
    await evaluate(`(async () => {
      document.querySelector('[data-action="choose-deck"][data-id="humanos"]').click();
      document.querySelector('[data-action="play-deck"]').click();
      ['astra','darek','kaira'].forEach(id => document.querySelector('[data-action="toggle-team"][data-id="'+id+'"]').click());
      document.querySelector('[data-action="choose-match-banner"]').click();
      const fmt = document.getElementById('match-format');
      fmt.value = 'bo3';
      fmt.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('[data-action="start-game"]').click();
      const random = Math.random; Math.random = () => 0;
      try { document.querySelector('[data-action="turn-order-move"][data-id="Papel"]').click(); }
      finally { Math.random = random; }
      await new Promise(r => setTimeout(r, 300));
      document.querySelector('[data-action="choose-first-player"][data-id="start"]').click();
      document.querySelector('[data-action="confirm-mulligan"]').click();
      return true;
    })()`);
    await wait(300);

    const seriesPill = await evaluate('document.querySelector(".mat-series-pill")?.textContent');
    assert.equal(seriesPill, 'Bo3 · J1 (0–0)', 'El tablero muestra el marcador Bo3 Juego 1.');
    const savedSnapshot = await evaluate('JSON.parse(localStorage.getItem("aethelgate-match-v1"))');
    assert.equal(savedSnapshot?.matchFormat, 'bo3');
    assert.equal(savedSnapshot?.series?.format, 'bo3');

    await call('Page.reload', { ignoreCache: false });
    for (let i = 0; i < 100; i++) {
      await wait(100);
      if (await evaluate('Boolean(document.querySelector("[data-action=resume-match]"))')) break;
    }
    await evaluate('document.querySelector("[data-action=resume-match]").click(); true');
    assert.equal(await evaluate('document.querySelector(".mat-series-pill")?.textContent'), 'Bo3 · J1 (0–0)', 'La serie Bo3 sobrevive a la recarga.');

    // 3. Flujo completo de derrota en Juego 1 -> Sideboard (Banca + Side Deck) -> Mulligan Juego 2 -> Stats
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    const motion = fs.readFileSync(path.join(__dirname, 'card-motion.js'), 'utf8');
    const modules = [
      'src/data/catalog.js', 'src/engine/deck-rules.js', 'src/engine/progression.js',
      'src/engine/series.js', 'src/engine/persistence.js', 'src/engine/chain.js',
      'src/factions/ethari.js', 'src/engine/combat.js', 'src/ai/ai.js',
      'src/net/account-client.js'
    ].map(f => fs.readFileSync(path.join(__dirname, f), 'utf8'));
    let app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
    const hook = 'globalThis.bo3Test={lose(){finishGame(1,"Derrota de prueba en Juego 1.");},win(){finishGame(0,"Victoria de prueba.");},get state(){return state;}};';
    const insert = app.lastIndexOf('  boot();');
    app = app.slice(0, insert) + hook + app.slice(insert);

    const flow = await evaluate(`(async () => {
      localStorage.removeItem('aethelgate-stats-v1');
      localStorage.removeItem('aethelgate-match-v1');
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;inset:0;width:1280px;height:900px;z-index:9999';
      document.body.appendChild(frame);
      frame.srcdoc = ${JSON.stringify(html)};
      await new Promise(r => frame.onload = r);
      const w = frame.contentWindow;
      w.eval(${JSON.stringify(motion)});
      ${modules.map(m => `w.eval(${JSON.stringify(m)});`).join('')}
      w.eval(${JSON.stringify(app)});

      const d = w.document;
      for (let i = 0; i < 60 && !d.querySelector('[data-action="choose-deck"][data-id="humanos"]'); i++) {
        await new Promise(r => setTimeout(r, 50));
      }
      d.querySelector('[data-action="choose-deck"][data-id="humanos"]').click();
      d.querySelector('[data-action="play-deck"]').click();
      ['astra','darek','kaira'].forEach(id => d.querySelector('[data-action="toggle-team"][data-id="'+id+'"]').click());
      d.querySelector('[data-action="choose-match-banner"]').click();
      const fmt = d.getElementById('match-format');
      fmt.value = 'bo3';
      fmt.dispatchEvent(new w.Event('change', { bubbles: true }));
      d.querySelector('[data-action="start-game"]').click();
      const random = w.Math.random; w.Math.random = () => 0;
      try { d.querySelector('[data-action="turn-order-move"][data-id="Papel"]').click(); }
      finally { w.Math.random = random; }
      await new Promise(r => setTimeout(r, 300));
      d.querySelector('[data-action="choose-first-player"][data-id="start"]').click();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await new Promise(r => setTimeout(r, 100));

      w.bo3Test.lose();
      const afterLossBtn = d.querySelector('[data-action="open-sideboard"]')?.textContent || '';
      d.querySelector('[data-action="open-sideboard"]').click();
      const screenAfterOpen = w.bo3Test.state.screen;
      d.querySelector('[data-action="sideboard-swap-out"][data-id="astra"]').click();
      d.querySelector('[data-action="sideboard-swap-in"][data-id="nyra"]').click();
      d.querySelector('[data-action="sideboard-card-out"][data-id="sabotaje"]').click();
      d.querySelector('[data-action="sideboard-card-in"][data-id="escudo-cinetico"]').click();
      d.querySelector('[data-action="sideboard-first-player"][data-id="0"]').click();
      d.querySelector('[data-action="confirm-sideboard"]').click();

      const screenGame2 = w.bo3Test.state.screen;
      const g2Team = w.bo3Test.state.players[0].team.map(r => r.template.id);
      const g2Scores = w.bo3Test.state.series.scores.slice();
      const g2Number = w.bo3Test.state.series.gameNumber;
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await new Promise(r => setTimeout(r, 100));
      const g2Pill = d.querySelector('.mat-series-pill')?.textContent;

      // Completar la serie con 2 victorias del jugador para registrar serie Bo3 completa
      w.bo3Test.win();
      d.querySelector('[data-action="next-series-game"]').click();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await new Promise(r => setTimeout(r, 100));
      w.bo3Test.win();

      const stats = JSON.parse(localStorage.getItem('aethelgate-stats-v1'));
      d.getElementById('stats-toggle').click();
      const modalText = d.getElementById('stats-modal-body').textContent;
      const modalOpen = !d.getElementById('stats-modal').hidden;
      frame.remove();
      return { afterLossBtn, screenAfterOpen, screenGame2, g2Team, g2Scores, g2Number, g2Pill, stats, modalOpen, modalText };
    })()`);

    assert(flow.afterLossBtn.includes('Banca y Side Deck'), 'Pantalla de derrota Bo3 ofrece ajustar Banca y Side Deck.');
    assert.equal(flow.screenAfterOpen, 'sideboard');
    assert.equal(flow.screenGame2, 'mulligan');
    assert.deepEqual(flow.g2Team, ['nyra', 'darek', 'kaira']);
    assert.deepEqual(flow.g2Scores, [0, 1]);
    assert.equal(flow.g2Number, 2);
    assert.equal(flow.g2Pill, 'Bo3 · J2 (0–1)');
    assert.equal(flow.stats.played, 3);
    assert.equal(flow.stats.wins, 2);
    assert.equal(flow.stats.losses, 1);
    assert.equal(flow.stats.series.played, 1);
    assert.equal(flow.stats.series.wins, 1);
    assert.equal(flow.modalOpen, true);
    assert(flow.modalText.includes('Series Bo3') && flow.modalText.includes('1–0'), 'El modal muestra las series Bo3.');

    console.log('Bo3, Sideboard e Historial en Edge verificados: móvil sin overflow, persistencia de serie, Banca/Side Deck y estadísticas.');
    await cdp('Browser.close');
    socket.close();
  } finally {
    socket?.close();
    browser?.kill();
    server.kill();
    try { fs.unlinkSync(accountsFile); } catch {}
  }
}

(async () => {
  testProgressionUnit();
  testSeriesUnit();
  await testBrowserBo3AndStats();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
