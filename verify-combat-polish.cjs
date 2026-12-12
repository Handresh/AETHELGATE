'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const Catalog = require('./src/data/catalog.js');
const createChain = require('./src/engine/chain.js');
const createEthari = require('./src/factions/ethari.js');
const createCombat = require('./src/engine/combat.js');

const ARTIFACT_DIR = path.join(__dirname, 'previews');

async function testCombatAudioAndFXUnit() {
  const { BANNER, cardTemplate, resTemplate } = Catalog;
  let seq = 0;
  const uid = () => `fx${++seq}`;
  const mkRes = id => ({
    template: { ...resTemplate(id) },
    int: resTemplate(id).maxInt,
    artifacts: [],
    dead: false,
    attacked: false,
    defendedCount: 0,
    atkTurn: 0,
    atkCombat: 0,
    defTurn: 0,
    defCombat: 0,
    abilityUsed: false,
    damageThisTurn: 0,
    channel: null
  });

  const fxEvents = [];
  const cuesPlayed = [];
  const heals = [];

  const state = {
    screen: 'game',
    turnNumber: 2,
    activeIndex: 0,
    phase: 'batalla',
    busy: false,
    response: null,
    cardSequence: false,
    effectSequence: 0,
    logs: [],
    players: [
      { name: 'P0', isAI: false, deckId: 'ethari', team: ['vaelthara', 'aethlysiel', 'aethyr'].map(mkRes), deck: [], hand: [], discard: [], removed: [], reserve: [], exhausted: [], banner: null },
      { name: 'P1', isAI: true, difficulty: 'normal', deckId: 'humanos', team: ['astra', 'kaira', 'darek'].map(mkRes), deck: [], hand: [], discard: [], removed: [], reserve: [], exhausted: [], banner: null }
    ]
  };

  const alive = p => p.team.filter(r => !r.dead);
  const availableEther = p => p.reserve.length;
  const addCombatFX = (kind, data, duration) => fxEvents.push({ kind, data, duration });
  const playAudio = cue => cuesPlayed.push(cue);
  const atkNow = r => Math.max(0, r.template.atk + r.atkTurn + r.atkCombat);
  const defNow = r => Math.max(0, r.template.def + r.defTurn + r.defCombat);

  const chain = createChain({ state: () => state, checkVictory: () => false, render: () => {}, scheduleResponsePass: () => {}, addLog: () => {} });
  const ethari = createEthari({
    state: () => state,
    chain,
    cardTemplate,
    resTemplate,
    alive,
    atkNow,
    defNow,
    pay: (p, n) => { if (p.reserve.length < n) return false; p.exhausted.push(...p.reserve.splice(0, n)); return true; },
    addLog: () => {},
    ask: (_t, _o, cb) => cb(0),
    chooseResonant: (_t, o, cb) => cb(o[0] || null),
    chooseDeckBottomOrder: async (_p, c) => c,
    render: () => {},
    removeFromHand: (p, c) => { const i = p.hand.indexOf(c); if (i >= 0) p.hand.splice(i, 1); },
    shuffleDeck: () => {},
    drawOrLose: () => true,
    payThenPlay: async (_p, _c, deploy, resolve) => { await deploy?.(); resolve?.(); return true; },
    scheduleResponsePass: () => {},
    playAudio,
    onHeal: (r, amount) => { heals.push({ id: r.template.id, amount }); r.int += amount; }
  });
  const combat = createCombat({
    state: () => state,
    BANNER,
    cardTemplate,
    ethari,
    alive,
    atkNow,
    defNow,
    availableEther,
    addCombatFX,
    playAudio,
    render: () => {},
    addLog: () => {},
    applyDamage: (t, amt) => { t.int = Math.max(0, t.int - amt); }
  });

  const [attacker] = state.players[0].team; // vaelthara atk 3
  const [astra, , darek] = state.players[1].team; // astra def 3, darek def 4

  // 1. Quemadura y Escarcha disparan cues de estado
  combat.addBurnCounter(astra);
  combat.addFrostCounter(astra);
  assert(cuesPlayed.includes('burn'), 'Quemadura debe disparar cue burn');
  assert(cuesPlayed.includes('frost'), 'Escarcha debe disparar cue frost');

  // 2. Desfase dispara phaseShift y Desfase Temporal usa onHeal
  state.phase = 'preparacion';
  state.players[0].reserve = [{ uid: uid(), cardId: 'sello-desfase' }, { uid: uid(), cardId: 'sello-desfase' }];
  attacker.int -= 3;
  const protoCard = { uid: uid(), cardId: 'desfase-temporal-protocolo' };
  state.players[0].hand.push(protoCard);
  await ethari.play(state.players[0], protoCard, state.players[0].team[1]);
  state.phase = 'batalla';
  assert(cuesPlayed.includes('phaseShift'), 'Desfase debe disparar cue phaseShift');
  assert.deepEqual(heals, [{ id: 'vaelthara', amount: 2 }], 'Desfase Temporal debe invocar onHeal con +2 INT');

  // 3. Empate (ATK 3 === DEF 3) dispara block 0 DAÑO + shield
  state.response = { type: 'attack', attacker: { owner: state.players[0], resonant: attacker }, defender: { owner: state.players[1], resonant: astra } };
  await combat.resolveCombat(attacker, astra);
  assert(fxEvents.some(e => e.kind === 'block' && e.data.label === '0 DAÑO'), 'Empate debe añadir FX block 0 DAÑO');
  assert(cuesPlayed.includes('shield'), 'Empate debe disparar cue shield');

  // 4. Ataque cancelado dispara block CANCELADO
  fxEvents.length = 0;
  state.response = { type: 'attack', cancelled: true, attacker: { owner: state.players[0], resonant: attacker }, defender: { owner: state.players[1], resonant: darek } };
  await combat.resolveCombat(attacker, darek);
  assert(fxEvents.some(e => e.kind === 'block' && e.data.label === 'CANCELADO'), 'Ataque cancelado debe añadir FX block CANCELADO');

  // 5. Daño prevenido a 0 dispara block BLOQUEADO
  fxEvents.length = 0;
  attacker.atkTurn = 3; // ATK 6 vs Astra DEF 3 => 3 daño prevenido con preventRemaining 4
  state.response = { type: 'attack', preventRemaining: 4, attacker: { owner: state.players[0], resonant: attacker }, defender: { owner: state.players[1], resonant: astra } };
  await combat.resolveCombat(attacker, astra);
  assert(fxEvents.some(e => e.kind === 'block' && e.data.label === 'BLOQUEADO'), 'Daño prevenido a 0 debe añadir FX block BLOQUEADO');

  console.log('Pruebas unitarias de pulido visual y sonoro de combate superadas.');
}

async function testCombatPolishInEdge() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const accountsFile = path.join(os.tmpdir(), `aethelgate-combat-polish-${Date.now()}.json`);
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

    const profile = path.join(os.tmpdir(), `aethelgate-combat-polish-edge-${Date.now()}`);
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
    await until('Boolean(globalThis.AethelgateAudio && Array.isArray(globalThis.AethelgateAudio.cues))');

    const cues = await evaluate('globalThis.AethelgateAudio.cues');
    for (const reqCue of ['select','windup','turn','move', 'ether', 'payment', 'phase', 'ability', 'hit', 'equip', 'heal', 'shield', 'defeat', 'burn', 'frost', 'phaseShift', 'victory', 'loss', 'strike']) {
      assert(cues.includes(reqCue), `Falta el cue de audio: ${reqCue}`);
    }

    // Probar juego real en iframe para verificar overlays visuales + cues sonoros sin tocar el código en disco
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    const audioScript = fs.readFileSync(path.join(__dirname, 'game-audio.js'), 'utf8');
    // Renderizar muestras reales de Web Audio sin depender de la salida física.
    const sound = await evaluate(`(async () => {
      const f = document.createElement('iframe');
      document.body.appendChild(f);
      const w = f.contentWindow;
      const rate = 44100;
      const ctx = new w.OfflineAudioContext(2, rate * 4, rate);
      // El contexto offline se programa completo antes de avanzar su reloj.
      // Solo simulamos el estado desbloqueado de un AudioContext interactivo.
      w.AudioContext = function(){
        return new Proxy(ctx,{get(target,key){
          if(key==='state')return 'running';
          const value=target[key];
          return typeof value==='function'?value.bind(target):value;
        }});
      };
      w.eval(${JSON.stringify(audioScript)});
      const audio = w.AethelgateAudio;
      w.document.dispatchEvent(new w.Event('pointerdown'));
      audio.setVolume('effects', 100);
      audio.play('windup');
      audio.play('strike', 430);
      audio.play('shield', 1000);
      audio.play('heal', 1600);
      audio.play('ability', 2300);
      audio.play('defeat', 2300);
      audio.play('strike', 2300);
      const buffer = await ctx.startRendering();
      const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
      const peak = (start, end) => {
        let max = 0;
        for (let i = Math.floor(start * rate); i < end * rate; i++) max = Math.max(max, Math.abs(l[i]),Math.abs(r[i]));
        return max;
      };
      localStorage.removeItem('aethelgate-volume-effects');
      f.remove();
      return { peaks: [[.03,.41],[.44,.76],[1.01,1.35],[1.61,2.05],[2.31,3.05]].map(p=>peak(...p)),
        max: peak(0,4), stereo: l.some((v,i)=>Math.abs(v-r[i])>.0001), tail: peak(3.8,4) };
    })()`);
    assert(sound.peaks.every(p=>p>.001) && sound.max<1 && sound.stereo && sound.tail<.001, JSON.stringify(sound));
    console.log('Señal estéreo de combate en Edge, picos por evento:', sound.peaks);
    const motionScript = fs.readFileSync(path.join(__dirname, 'card-motion.js'), 'utf8');
    const modules = [
      'src/data/catalog.js', 'src/engine/deck-rules.js', 'src/engine/progression.js',
      'src/engine/series.js', 'src/engine/persistence.js', 'src/engine/chain.js',
      'src/factions/ethari.js', 'src/engine/combat.js', 'src/ai/ai.js',
      'src/net/account-client.js'
    ].map(f => fs.readFileSync(path.join(__dirname, f), 'utf8'));
    let app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
    const hook = 'globalThis.polishTest={get state(){return state;},restoreIntegrity,applyDamage,addCombatFX,render,beginTurn,finishGame,combat};';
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
      w.__playedCues = [];
      const origPlay = w.AethelgateAudio.play;
      w.AethelgateAudio.play = function(c, d){ w.__playedCues.push(c); return origPlay.call(this, c, d); };
      w.eval(${JSON.stringify(app)});
      const d = w.document;
      const waitFrame = async fn => {
        for (let i = 0; i < 120; i++) {
          if (fn()) return;
          await new Promise(r => setTimeout(r, 50));
        }
        throw new Error('Timeout en iframe de polish');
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
      await waitFrame(() => w.polishTest.state.screen === 'game' && w.polishTest.state.turnNumber === 1);

      const st = w.polishTest.state;
      // 1. Disparar Turno 2 (toast), Curación, Bloqueo (0 DAÑO), y Daño fuerte + Derrota
      st.turnNumber = 2;
      w.polishTest.addCombatFX('turn', { side: 0, turn: 2 }, 2500);
      const ally0 = st.players[0].team[0]; // astra
      ally0.int = Math.max(1, ally0.template.maxInt - 3);
      w.polishTest.restoreIntegrity(ally0, 2);
      const ally1 = st.players[0].team[1]; // darek
      w.polishTest.addCombatFX('block', { target: { side: 0, id: ally1.template.id }, label: '0 DAÑO' }, 2500);
      const enemy0 = st.players[1].team[0];
      w.polishTest.applyDamage(enemy0, enemy0.int, st.players[1], true); // letal -> triggerBoardShake + defeat + defeatFX
      w.polishTest.render();
      return true;
    })()`);

    const checkDesktop = await evaluate(`(() => {
      const d = document.querySelector('iframe').contentWindow.document;
      const w = document.querySelector('iframe').contentWindow;
      const st = w.polishTest.state;
      return {
        toast: d.querySelector('.mat-turn-toast')?.textContent || '',
        heal: d.querySelector('.mat-heal-effect')?.textContent || '',
        block: d.querySelector('.mat-block-effect')?.textContent || '',
        defeatBurst: Boolean(d.querySelector('.mat-defeat-burst')),
        particles: d.querySelectorAll('.mat-sparks i').length,
        ward: Boolean(d.querySelector('.mat-ward')),
        pilesVisible: [...d.querySelectorAll('.mat-zone')].every(el => {
          const rect = el.getBoundingClientRect();
          return rect.left >= 0 && rect.right < d.querySelector('.mat-console').getBoundingClientRect().left;
        }),
        shaking: Boolean(d.querySelector('.mat-stage.is-shaking')),
        noOverflow: d.documentElement.scrollWidth <= w.innerWidth,
        cues: w.__playedCues.slice(),
        turnScreen: st.screen
      };
    })()`);

    assert(checkDesktop.toast.includes('TURNO 2') && checkDesktop.toast.includes('TU TURNO'), 'Debe mostrar .mat-turn-toast en Turno 2');
    assert(checkDesktop.heal.includes('+2') && checkDesktop.heal.includes('INT'), 'Debe mostrar .mat-heal-effect con +2 INT');
    assert(checkDesktop.block.includes('0 DAÑO'), 'Debe mostrar .mat-block-effect con 0 DAÑO');
    assert.equal(checkDesktop.defeatBurst, true, 'Debe marcar .mat-defeat-burst al derrotar Resonante');
    assert.equal(checkDesktop.particles,20);
    assert(checkDesktop.ward && checkDesktop.pilesVisible);
    assert.equal(checkDesktop.shaking, true, 'Golpe letal debe activar .mat-stage.is-shaking');
    assert.equal(checkDesktop.noOverflow, true, 'Sin overflow horizontal en 1280x800');
    assert(checkDesktop.cues.includes('heal'), 'Debe reproducirse cue heal');
    assert(checkDesktop.cues.includes('defeat'), 'Debe reproducirse cue defeat');

    await snap('combat-polish-1280x800.png');

    await call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    await wait(150);
    const checkLandscape = await evaluate(`(() => {
      const f = document.querySelector('iframe');
      const d = f.contentWindow.document;
      return {
        noOverflow: d.documentElement.scrollWidth <= f.contentWindow.innerWidth,
        toastVisible: Boolean(d.querySelector('.mat-turn-toast'))
      };
    })()`);
    assert.equal(checkLandscape.noOverflow, true, 'Sin overflow horizontal en 844x390');
    await snap('combat-polish-844x390.png');
    await call('Emulation.setEmulatedMedia',{ features:[{name:'prefers-reduced-motion',value:'reduce'}] });
    const mixer = await evaluate(`(() => {
      const w = document.querySelector('iframe').contentWindow, d = w.document;
      const click = action => d.querySelector('[data-action="'+action+'"]').click();
      const ally = w.polishTest.state.players[0].team[0];
      w.polishTest.addCombatFX('heal', {
        target: { side: 0, id: ally.template.id }, amount: 1, before: ally.int - 1, after: ally.int
      }, 700);
      w.polishTest.render();
      const reduced = w.getComputedStyle(d.querySelector('.mat-sparks')).display === 'none';
      click('audio-levels');
      const slider=d.querySelector('[data-volume="effects"]');
      slider.value='35';
      slider.dispatchEvent(new w.Event('input',{bubbles:true}));
      click('toggle-sound');
      const muted = w.AethelgateAudio.muted && !w.AethelgateAudio.musicMuted;
      click('toggle-sound');
      click('toggle-music');
      const musicMuted = !w.AethelgateAudio.muted && w.AethelgateAudio.musicMuted;
      click('toggle-music');
      w.polishTest.render();
      return reduced && muted && musicMuted && !d.querySelector('#mat-mixer').hidden &&
        d.querySelectorAll('.mat-audio-controls svg').length===4 &&
        d.querySelector('[data-volume="effects"]').value==='35' &&
        localStorage.getItem('aethelgate-volume-effects')==='35' && w.AethelgateAudio.levels.music===60;
    })()`);
    assert(mixer, 'Movimiento reducido, mezcla independiente e iconos al silenciar');
    await call('Emulation.setEmulatedMedia',{ features:[] });

    // Esperar a que expiren las animaciones FX y probar transición limpia de finalImpact a Victoria
    await wait(2700);
    const duringFinalImpact = await evaluate(`(() => {
      const w = document.querySelector('iframe').contentWindow;
      const d = w.document;
      const st = w.polishTest.state;
      const expired = {
        toastGone: !d.querySelector('.mat-turn-toast'),
        healGone: !d.querySelector('.mat-heal-effect'),
        blockGone: !d.querySelector('.mat-block-effect')
      };
      st.players[1].team[1].dead = true;
      st.players[1].team[1].int = 0;
      const enemy2 = st.players[1].team[2];
      w.polishTest.applyDamage(enemy2, enemy2.int, st.players[1], true);
      return {
        ...expired,
        screen: st.screen,
        hasInMatch: d.body.classList.contains('in-match'),
        hasInVictory: d.body.classList.contains('in-victory'),
        hasInDefeat: d.body.classList.contains('in-defeat'),
        hasMatBoard: Boolean(d.querySelector('.mat-board')),
        hasVictoryScreen: Boolean(d.querySelector('.victory-screen')),
        hasVictoryCue: w.__playedCues.includes('victory')
      };
    })()`);
    assert.equal(duringFinalImpact.toastGone, true, 'El toast de turno desaparece tras expirar');
    assert.equal(duringFinalImpact.healGone, true, 'El overlay de curación desaparece tras expirar');
    assert.equal(duringFinalImpact.blockGone, true, 'El overlay de bloqueo desaparece tras expirar');
    assert.equal(duringFinalImpact.screen, 'finished', 'Golpe letal al 3er Resonante marca screen=finished');
    assert.equal(duringFinalImpact.hasInMatch, true, 'Durante finalImpact body mantiene in-match');
    assert.equal(duringFinalImpact.hasInVictory, false, 'Durante finalImpact body no activa in-victory');
    assert.equal(duringFinalImpact.hasInDefeat, false, 'Durante finalImpact body no activa in-defeat');
    assert.equal(duringFinalImpact.hasMatBoard, true, 'Durante finalImpact sigue visible .mat-board');
    assert.equal(duringFinalImpact.hasVictoryScreen, false, 'Durante finalImpact aún no aparece .victory-screen');
    assert.equal(duringFinalImpact.hasVictoryCue, true, 'Golpe letal final reproduce cue victory');

    await wait(1850);
    const afterFinalImpact = await evaluate(`(() => {
      const w = document.querySelector('iframe').contentWindow;
      const d = w.document;
      return {
        hasInMatch: d.body.classList.contains('in-match'),
        hasInVictory: d.body.classList.contains('in-victory'),
        hasVictoryScreen: Boolean(d.querySelector('.victory-screen'))
      };
    })()`);
    assert.equal(afterFinalImpact.hasInMatch, false, 'Tras expirar finalImpact se retira in-match');
    assert.equal(afterFinalImpact.hasInVictory, true, 'Tras expirar finalImpact body activa in-victory');
    assert.equal(afterFinalImpact.hasVictoryScreen, true, 'Tras expirar finalImpact aparece .victory-screen');

    // Inyectar píldora de recompensa de Etherum para probar la altura máxima de Victoria en todos los viewports
    await evaluate(`(() => {
      const w = document.querySelector('iframe').contentWindow;
      w.polishTest.state.matchReward = { pending: false, awarded: 60, balance: 430 };
      w.polishTest.render();
      return Boolean(w.document.querySelector('.victory-reward-pill'));
    })()`);

    const checkViewportFit = async (label, width, height, mobile, shotName) => {
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      await wait(160);
      const m = await evaluate(`(() => {
        const w = document.querySelector('iframe').contentWindow;
        const d = w.document;
        const content = d.querySelector('.defeat-content');
        const toggle = d.querySelector('.defeat-stats-toggle')?.getBoundingClientRect();
        const emblem = d.querySelector('.finished-emblem-img')?.getBoundingClientRect();
        const btns = Array.from(d.querySelectorAll('.defeat-actions .btn'));
        const maxBtnBottom = btns.length ? Math.max(...btns.map(b => b.getBoundingClientRect().bottom)) : 0;
        const toggleOverlapEmblem = Boolean(toggle && emblem && toggle.left < emblem.right && toggle.right > emblem.left && toggle.top < emblem.bottom && toggle.bottom > emblem.top);
        return {
          innerW: w.innerWidth,
          innerH: w.innerHeight,
          scrollW: d.documentElement.scrollWidth,
          scrollH: d.documentElement.scrollHeight,
          contentScrollH: content ? content.scrollHeight : 0,
          contentClientH: content ? content.clientHeight : 0,
          maxBtnBottom: Math.round(maxBtnBottom),
          toggleOverlapEmblem
        };
      })()`);
      assert(m.scrollH <= m.innerH, `${label}: scrollHeight (${m.scrollH}) <= innerHeight (${m.innerH})`);
      assert(m.scrollW <= m.innerW, `${label}: scrollWidth (${m.scrollW}) <= innerWidth (${m.innerW})`);
      assert(m.contentScrollH <= m.contentClientH + 1, `${label}: .defeat-content scrollHeight (${m.contentScrollH}) <= clientHeight (${m.contentClientH})`);
      assert(m.maxBtnBottom <= m.innerH + 1, `${label}: botones dentro del viewport (${m.maxBtnBottom} <= ${m.innerH})`);
      assert.equal(m.toggleOverlapEmblem, false, `${label}: botón de estadísticas no se superpone al emblema`);
      if (shotName) await snap(shotName);
    };

    await checkViewportFit('Victoria 1280x800', 1280, 800, false, 'finished-victory-1280x800.png');
    await checkViewportFit('Victoria 1280x650', 1280, 650, false);
    await checkViewportFit('Victoria 844x390', 844, 390, true, 'finished-victory-844x390.png');
    await checkViewportFit('Victoria 390x844', 390, 844, true, 'finished-victory-390x844.png');

    const defeatReady = await evaluate(`(() => {
      const w = document.querySelector('iframe').contentWindow;
      w.polishTest.state.screen = 'game';
      w.polishTest.state.matchReward = null;
      w.polishTest.finishGame(1, 'Derrota de prueba visual.');
      return {
        inDefeat: w.document.body.classList.contains('in-defeat'),
        title: w.document.querySelector('#defeat-title')?.textContent || ''
      };
    })()`);
    assert.equal(defeatReady.inDefeat, true, 'La prueba de derrota debe activar body.in-defeat');
    assert.equal(defeatReady.title, 'DERROTA', 'La prueba de derrota debe renderizar #defeat-title');
    await checkViewportFit('Derrota 1280x800', 1280, 800, false, 'finished-defeat-1280x800.png');
    await checkViewportFit('Derrota 844x390', 844, 390, true);
    await checkViewportFit('Derrota 390x844', 390, 844, true);

    console.log('Pulido visual y sonoro de combate verificado en Edge headless (1280x800 y 844x390).');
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
  await testCombatAudioAndFXUnit();
  await testCombatPolishInEdge();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
