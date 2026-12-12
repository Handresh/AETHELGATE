'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const Catalog = require('./src/data/catalog.js');
const DeckRules = require('./src/engine/deck-rules.js');
const Series = require('./src/engine/series.js');
const NetProtocol = require('./src/engine/net-protocol.js');

function testNetProtocolAndSeriesUnit() {
  const { ACTION_TYPES, createAction, toVisualSide, toActualSide, getPerspective, sanitizeStateForPlayer, validateAction, createLocalTransport } = NetProtocol;

  // 1. Perspectiva simétrica
  assert.equal(toVisualSide(0, 0), 0);
  assert.equal(toVisualSide(1, 0), 1);
  assert.equal(toVisualSide(0, 1), 1);
  assert.equal(toVisualSide(1, 1), 0);
  assert.equal(toActualSide(toVisualSide(1, 1), 1), 1);

  const mockState = {
    screen: 'game',
    phase: 'inicio',
    turnNumber: 2,
    turn: 2,
    activeIndex: 0,
    firstPlayer: 0,
    busy: false,
    viewerIndex: 0,
    turnOrder: {
      winner: null,
      playerMove: null,
      aiMove: 'Tijeras',
      revealing: false,
      aiDeck: { id: 'ethari', name: 'Ethari' },
      aiDifficulty: 'normal'
    },
    players: [
      {
        name: 'Jugador 0',
        isAI: false,
        deckId: 'humanos',
        placedEther: false,
        banner: { ...Catalog.BANNER },
        deck: [{ uid: 'c1', cardId: 'fuego' }, { uid: 'c2', cardId: 'rifle' }],
        hand: [{ uid: 'c3', cardId: 'cobertura' }],
        discard: [{ uid: 'c4', cardId: 'visor' }],
        removed: [],
        reserve: [{ uid: 'c5', cardId: 'arnes' }, { uid: 'res-astra', cardId: 'res-astra', isResonant: true }],
        exhausted: [{ uid: 'c6', cardId: 'karambit' }],
        team: [
          { template: { ...Catalog.resTemplate('darek') }, int: 11, dead: false, attacked: false, artifacts: [], channel: null },
          { template: { ...Catalog.resTemplate('astra') }, int: 0, dead: true, attacked: false, artifacts: [], channel: null },
          { template: { ...Catalog.resTemplate('kaira') }, int: 9, dead: false, attacked: false, artifacts: [], channel: null }
        ]
      },
      {
        name: 'Jugador 1',
        isAI: false,
        deckId: 'ethari',
        placedEther: false,
        banner: { ...Catalog.ETHARI_BANNER },
        deck: [{ uid: 'c10', cardId: 'sello-desfase' }],
        hand: [{ uid: 'c11', cardId: 'furia-ethari' }, { uid: 'c12', cardId: 'contrafase' }],
        discard: [],
        removed: [],
        reserve: [{ uid: 'c13', cardId: 'absorcion-ether' }],
        exhausted: [{ uid: 'res-ilyrion', cardId: 'res-ilyrion', isResonant: true }],
        team: [
          { template: { ...Catalog.resTemplate('aethyr') }, int: 10, dead: false, attacked: false, artifacts: [], channel: null },
          { template: { ...Catalog.resTemplate('aethlysiel') }, int: 9, dead: false, attacked: false, artifacts: [], channel: null },
          { template: { ...Catalog.resTemplate('vaelthara') }, int: 9, dead: false, attacked: false, artifacts: [], channel: null }
        ]
      }
    ],
    response: null
  };

  // 2. Saneamiento para jugador 0 y jugador 1
  for (const vi of [0, 1]) {
    const oi = 1 - vi;
    const view = sanitizeStateForPlayer(mockState, vi);
    const persp = getPerspective(view, vi);
    assert.equal(view.viewerIndex, vi, `viewerIndex debe ser ${vi}`);
    assert.equal(persp.isLocalTurn, vi === 0, 'isLocalTurn refleja activeIndex');
    assert(view.players[vi].hand.every(c => typeof c.cardId === 'string' && !c.hidden), `Mano propia visible para jugador ${vi}`);
    assert(view.players[oi].hand.every(c => c.hidden === true && c.cardId === undefined), `Mano rival oculta para jugador ${vi}`);
    for (const p of view.players) {
      assert(p.deck.every(c => c.hidden === true && c.cardId === undefined), 'Mazo oculto sin cardId');
      for (const ec of [...p.reserve, ...p.exhausted]) {
        if (ec.isResonant) assert.equal(typeof ec.cardId, 'string', 'Resonante en Ether sigue siendo público');
        else { assert.equal(ec.hidden, true); assert.equal(ec.cardId, undefined, 'Ether normal de mano oculta cardId'); }
      }
    }
    assert.equal(view.turnOrder.rival, null, 'Jugada secreta rival en RPS no se filtra antes de revelar');
  }

  // 3. Validación pura de acciones
  assert.equal(validateAction(mockState, 0, createAction(ACTION_TYPES.PLACE_ETHER, { uid: 'c3' })).ok, true, 'PLACE_ETHER válido en Inicio');
  assert.equal(validateAction(mockState, 1, createAction(ACTION_TYPES.PLACE_ETHER, { uid: 'c11' })).code, 'NOT_YOUR_TURN', 'Rechaza jugada fuera de turno');
  assert.equal(validateAction(mockState, 0, createAction(ACTION_TYPES.PLACE_ETHER, { uid: 'no-existe' })).code, 'INVALID_CARD', 'Rechaza carta inexistente en mano');
  assert.equal(validateAction(mockState, 0, createAction(ACTION_TYPES.DECLARE_ATTACK, { resonantId: 'darek' })).code, 'INVALID_PHASE', 'Rechaza ataque fuera de Batalla');
  assert.equal(validateAction(mockState, 0, createAction(ACTION_TYPES.NEXT_PHASE)).ok, true, 'NEXT_PHASE válido');
  assert.equal(validateAction(mockState, 2, createAction(ACTION_TYPES.NEXT_PHASE)).code, 'INVALID_ACTOR', 'Rechaza suplantación de actor');
  assert.equal(validateAction(mockState, 0, createAction(ACTION_TYPES.PASS_RESPONSE)).code, 'NO_RESPONSE', 'Rechaza pasar sin ventana de respuesta');

  mockState.phase = 'batalla';
  assert.equal(validateAction(mockState, 0, createAction(ACTION_TYPES.DECLARE_ATTACK, { resonantId: 'darek' })).ok, true, 'DECLARE_ATTACK válido en Batalla');
  mockState.response = { type: 'final' };
  assert.equal(validateAction(mockState, 0, createAction(ACTION_TYPES.PASS_RESPONSE)).ok, true, 'PASS_RESPONSE válido con respuesta abierta');

  // 4. Transporte local
  let dispatched = null;
  const transport = createLocalTransport(a => { dispatched = a; return true; });
  assert.equal(transport.mode, 'local');
  assert.equal(transport.dispatch(createAction(ACTION_TYPES.CONCEDE)), true);
  assert.equal(dispatched.type, ACTION_TYPES.CONCEDE);

  // 5. Empate en Bo3 -> Piedra, Papel o Tijeras
  const series = Series.createSeries({
    format: 'bo3',
    sides: [
      { deckId: 'humanos', team: ['darek', 'nyra', 'kaira'], bench: ['astra', 'kaeila'], banner: 'doctrina', banners: ['doctrina'], mainCounts: {}, sideCounts: {} },
      { deckId: 'ethari', team: ['aethyr', 'aethlysiel', 'vaelthara'], bench: ['thaelkora', 'ilyrion'], banner: 'desfase-temporal', banners: ['desfase-temporal'], mainCounts: {}, sideCounts: {} }
    ]
  });
  assert.equal(Series.needsTurnOrderTiebreak(series), false);
  Series.recordGameResult(series, null, { turns: 12, durationMs: 60000, reason: 'Empate de prueba.' });
  assert.deepEqual(series.scores, [0, 0], 'Empate no suma puntos en Bo3');
  assert.equal(Series.needsTurnOrderTiebreak(series), true, 'Empate activa desempate por Piedra, Papel o Tijeras');
  assert.equal(Series.applyDrawTurnOrder(series, 9).ok, false, 'Rechaza primer jugador inválido');
  const tiebreak = Series.applyDrawTurnOrder(series, 1);
  assert.equal(tiebreak.ok, true);
  assert.equal(series.nextFirstPlayer, 1);
  assert.equal(series.gameNumber, 2);
  assert.equal(Series.needsTurnOrderTiebreak(series), false);

  console.log('Pruebas unitarias de protocolo de red y desempate Bo3 superadas.');
}

async function testNetPerspectiveAndTiebreakInEdge() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const accountsFile = path.join(os.tmpdir(), `aethelgate-net-engine-${Date.now()}.json`);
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

    const profile = path.join(os.tmpdir(), `aethelgate-net-edge-${Date.now()}`);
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

    await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: origin });
    await until('Boolean(globalThis.Aethelgate?.NetProtocol)');

    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    const audioScript = fs.readFileSync(path.join(__dirname, 'game-audio.js'), 'utf8');
    const motionScript = fs.readFileSync(path.join(__dirname, 'card-motion.js'), 'utf8');
    const modules = [
      'src/data/catalog.js', 'src/engine/deck-rules.js', 'src/engine/progression.js',
      'src/engine/series.js', 'src/engine/net-protocol.js', 'src/engine/persistence.js',
      'src/engine/chain.js', 'src/factions/ethari.js', 'src/engine/combat.js',
      'src/ai/ai.js', 'src/net/account-client.js'
    ].map(f => fs.readFileSync(path.join(__dirname, f), 'utf8'));
    let app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
    const hook = 'globalThis.netTest={get state(){return state;},setState(next){state=next;render();},finishGame,render};';
    const insert = app.lastIndexOf('  boot();');
    app = app.slice(0, insert) + hook + app.slice(insert);

    await evaluate(`(async () => {
      localStorage.setItem('aethelgate-guest-v1', 'true');
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;inset:0;width:100vw;height:100dvh;z-index:9999;border:0;background:#07101d';
      document.body.appendChild(frame);
      frame.srcdoc = ${JSON.stringify(html)};
      await new Promise(r => frame.onload = r);
      const w = frame.contentWindow;
      w.eval(${JSON.stringify(audioScript)});
      w.eval(${JSON.stringify(motionScript)});
      ${modules.map(m => `w.eval(${JSON.stringify(m)});`).join('')}
      w.eval(${JSON.stringify(app)});
      const d = w.document;
      const waitFrame = async fn => {
        for (let i = 0; i < 120; i++) {
          if (fn()) return;
          await new Promise(r => setTimeout(r, 50));
        }
        throw new Error('Timeout en iframe de net-engine');
      };

      await waitFrame(() => d.querySelector('[data-action="choose-deck"][data-id="humanos"]'));
      d.querySelector('[data-action="choose-deck"][data-id="humanos"]').click();
      d.querySelector('[data-action="play-deck"]').click();
      ['astra','darek','kaira'].forEach(id => d.querySelector('[data-action="toggle-team"][data-id="'+id+'"]').click());
      d.querySelector('#ai-deck').value = 'ethari';
      d.querySelector('#ai-deck').dispatchEvent(new Event('change', { bubbles: true }));
      d.querySelector('#match-format').value = 'bo3';
      d.querySelector('#match-format').dispatchEvent(new Event('change', { bubbles: true }));
      d.querySelector('[data-action="choose-match-banner"]').click();
      d.querySelector('[data-action="start-game"]').click();
      const r = w.Math.random; w.Math.random = () => 0;
      try { d.querySelector('[data-action="turn-order-move"][data-id="Papel"]').click(); }
      finally { w.Math.random = r; }
      await new Promise(r => setTimeout(r, 300));
      d.querySelector('[data-action="choose-first-player"][data-id="start"]').click();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await waitFrame(() => w.netTest.state.screen === 'game' && w.netTest.state.turnNumber === 1);
      return true;
    })()`);

    // 1. Verificar renderizado saneado desde viewerIndex = 1
    const view1Check = await evaluate(`(() => {
      const w = document.querySelector('iframe').contentWindow;
      const d = w.document;
      const liveState = w.netTest.state;
      w.__savedLiveState = liveState;
      const sanitized1 = w.Aethelgate.NetProtocol.sanitizeStateForPlayer(liveState, 1);
      w.netTest.setState(sanitized1);

      const board = d.querySelector('.mat-board');
      const r1 = Array.from(d.querySelectorAll('[data-action="focus-mat"][data-type="resonant"][data-side="1"]'));
      const r0 = Array.from(d.querySelectorAll('[data-action="focus-mat"][data-type="resonant"][data-side="0"]'));
      const r1Top = r1.length ? Math.min(...r1.map(el => el.getBoundingClientRect().top)) : 0;
      const r0Bottom = r0.length ? Math.max(...r0.map(el => el.getBoundingClientRect().bottom)) : 0;
      const bottomRes = r1.length === 3 && r0.length === 3 && r1.every(el => parseFloat(el.closest('.mat-slot').style.top) > 50) && r1Top > r0Bottom;
      const topRes = r0.length === 3 && r0.every(el => parseFloat(el.closest('.mat-slot').style.top) < 50);
      const handButtons = d.querySelectorAll('.mat-player-hand .mat-face').length;
      const oppHandHidden = d.querySelectorAll('.mat-opponent-hand-card').length;
      const deckHiddenClean = sanitized1.players[0].deck.every(c => c.hidden && !c.cardId);

      // Restaurar estado en vivo para prueba de empate Bo3
      w.netTest.setState(w.__savedLiveState);
      return {
        bottomRes,
        topRes,
        handButtons,
        oppHandHidden,
        deckHiddenClean,
        noOverflow: d.documentElement.scrollWidth <= w.innerWidth
      };
    })()`);

    assert.equal(view1Check.bottomRes, true, 'En viewerIndex=1 los Resonantes del jugador 1 se renderizan abajo');
    assert.equal(view1Check.topRes, true, 'En viewerIndex=1 los Resonantes del jugador 0 se renderizan arriba');
    assert(view1Check.handButtons >= 5, 'En viewerIndex=1 la mano del jugador 1 es visible abajo');
    assert(view1Check.oppHandHidden >= 5, 'En viewerIndex=1 la mano oculta del jugador 0 se renderiza arriba');
    assert.equal(view1Check.deckHiddenClean, true, 'Mazo rival permanece oculto tras sanear');
    assert.equal(view1Check.noOverflow, true, 'Vista viewerIndex=1 sin overflow horizontal');

    // 2. Simular empate en Bo3 y verificar desempate por Piedra, Papel o Tijeras
    const drawRes = await evaluate(`(async () => {
      const w = document.querySelector('iframe').contentWindow;
      const d = w.document;
      w.netTest.finishGame(null, 'Empate de prueba en Bo3.');
      const nextBtn = d.querySelector('[data-action="next-series-game"]');
      if (!nextBtn) return { missingBtn: true };
      nextBtn.click();
      const enteredRps = w.netTest.state.screen === 'turn-order' && Boolean(w.netTest.state.turnOrder?.resumeSeries);
      const r = w.Math.random; w.Math.random = () => 0;
      try { d.querySelector('[data-action="turn-order-move"][data-id="Papel"]').click(); }
      finally { w.Math.random = r; }
      await new Promise(res => setTimeout(res, 300));
      d.querySelector('[data-action="choose-first-player"][data-id="start"]').click();
      const inMulligan = w.netTest.state.screen === 'mulligan';
      const gameNumber = w.netTest.state.series.gameNumber;
      const scores = w.netTest.state.series.scores.slice();
      d.querySelector('[data-action="confirm-mulligan"]').click();
      await new Promise(res => setTimeout(res, 200));
      return {
        missingBtn: false,
        enteredRps,
        inMulligan,
        gameNumber,
        scores,
        resumedGameScreen: w.netTest.state.screen
      };
    })()`);

    assert.equal(drawRes.missingBtn, false, 'Debe mostrarse botón para repetir juego tras empate en Bo3');
    assert.equal(drawRes.enteredRps, true, 'Tras empate en Bo3 abre Piedra, Papel o Tijeras');
    assert.equal(drawRes.inMulligan, true, 'Tras resolver RPS pasa a Mulligan');
    assert.equal(drawRes.gameNumber, 2, 'El juego avanza a Juego 2');
    assert.deepEqual(drawRes.scores, [0, 0], 'El marcador Bo3 se mantiene 0-0 tras el empate');
    assert.equal(drawRes.resumedGameScreen, 'game', 'El Juego 2 tras empate arranca en tablero');

    console.log('Perspectiva de red y desempate Bo3 por RPS verificados en Edge headless.');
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
  testNetProtocolAndSeriesUnit();
  await testNetPerspectiveAndTiebreakInEdge();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
