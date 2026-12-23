'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const createCombat = require('./src/engine/combat.js');

function testCombatPreviewUnit() {
  const combat = createCombat({
    state: { players: [{ team: [] }, { team: [] }] },
    atkNow: r => r.atk,
    defNow: r => r.def
  });

  const attacker = { template: { id: 'astra' }, atk: 4, def: 3, int: 9, artifacts: [] };
  const defender = { template: { id: 'darek' }, atk: 2, def: 3, int: 6, artifacts: [] };

  assert.deepEqual(combat.previewCombat(attacker, defender), {
    attack: 4, defense: 3, target: 'defender', damage: 1, lethal: false
  });

  // Penalización de Nyra (-1 DEF) + Martillo de Guerra Ethari (+1 daño)
  attacker.artifacts = [{ cardId: 'martillo-ethari', used: false }];
  defender.int = 3;
  assert.deepEqual(combat.previewCombat(attacker, defender, { nyraPenalty: true }), {
    attack: 4, defense: 2, target: 'defender', damage: 3, lethal: true
  });

  // Rebote cuando DEF > ATK
  attacker.artifacts = [];
  attacker.atk = 1;
  attacker.int = 2;
  defender.def = 4;
  assert.deepEqual(combat.previewCombat(attacker, defender), {
    attack: 1, defense: 4, target: 'attacker', damage: 3, lethal: true
  });

  // Empate 0 daño
  attacker.atk = 4;
  assert.deepEqual(combat.previewCombat(attacker, defender), {
    attack: 4, defense: 4, target: 'none', damage: 0, lethal: false
  });
  console.log('Preview de combate verificado: daño directo, golpe letal, rebote, empate, Nyra y Martillo.');
}

async function testUxInBrowser() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const origin = 'http://127.0.0.1:18765';
  const server = spawn(process.execPath, ['server.cjs'], {
    cwd: __dirname,
    env: { ...process.env, AETHELGATE_PORT: '18765' },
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
    const context = { self: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'precache-manifest.js'), 'utf8'), context);

    const profile = path.join(os.tmpdir(), 'aethelgate-ux-check-' + Date.now());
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
    let ready = false;
    for (let i = 0; i < 100; i++) {
      await wait(100);
      if (await evaluate('Boolean(document.querySelector("[data-action=enter-guest]"))')) {
        await evaluate('document.querySelector("[data-action=enter-guest]").click(); true');
      }
      ready = await evaluate('Boolean(document.querySelector("[data-action=choose-deck]"))');
      if (ready) break;
    }
    assert(ready, 'Pantalla inicial');

    // Comprobar móvil 390x844 sin scroll horizontal con el botón Reglas
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Sin overflow horizontal en móvil 390x844');

    // Abrir y cerrar modal de Reglas rápidas
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate('document.getElementById("rules-toggle").click(); true');
    assert(await evaluate('!document.getElementById("rules-modal").hidden && document.querySelectorAll(".rules-block").length === 6'), 'Modal de reglas rápidas visible con 6 secciones');
    await evaluate('document.getElementById("rules-modal-close").click(); true');
    assert(await evaluate('document.getElementById("rules-modal").hidden'), 'Modal de reglas rápidas se cierra');

    // Iniciar partida Humana y probar aviso suave de Ether en fase Inicio
    await evaluate(`(async () => {
      document.querySelector('[data-action="choose-deck"][data-id="humanos"]').click();
      document.querySelector('[data-action="play-deck"]').click();
      ['astra','darek','kaira'].forEach(id => document.querySelector('[data-action="toggle-team"][data-id="'+id+'"]').click());
      document.querySelector('[data-action="choose-match-banner"]').click();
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

    assert(await evaluate('document.querySelector(".mat-phase-step.current")?.dataset.phase === "inicio"'), 'Inicia en fase Inicio');
    assert(await evaluate('document.querySelector("[data-action=next-phase]").classList.contains("mat-phase-ether-reminder")'), 'Resaltado de recordatorio de Ether activo');
    await evaluate('document.querySelector("[data-action=next-phase]").click(); true');
    assert.equal(await evaluate('document.getElementById("modal-title").textContent'), 'Aún no colocaste Ether este turno');
    await evaluate('document.querySelector("[data-option=\'0\']").click(); true');
    assert.equal(await evaluate('document.querySelector(".mat-phase-step.current")?.dataset.phase'), 'inicio', 'Elegir colocar Ether primero mantiene fase Inicio');
    await evaluate('document.querySelector("[data-action=next-phase]").click(); true');
    await evaluate('document.querySelector("[data-option=\'1\']").click(); true');
    assert.equal(await evaluate('document.querySelector(".mat-phase-step.current")?.dataset.phase'), 'preparacion', 'Confirmar avanzar pasa a Preparación');

    const savedMatchKey = 'aethelgate-match-v1';
    const original = await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(savedMatchKey)}))`);
    const resumeButton = 'document.querySelector("[data-action=resume-match]")';
    const waitFor = async (expression, label) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        if (await evaluate(expression)) return;
        await wait(100);
      }
      assert.fail(label);
    };
    const loadSavedMatch = async snapshot => {
      await evaluate(`localStorage.setItem(${JSON.stringify(savedMatchKey)}, ${JSON.stringify(JSON.stringify(snapshot))}); true`);
      await call('Page.reload');
      await waitFor(`Boolean(${resumeButton})`, 'El guardado aparece en el selector tras recargar.');
    };
    const makeAISnapshot = (phase, response = null) => ({
      ...structuredClone(original), activeIndex: 1, turn: 4, turnNumber: 4, phase, response
    });

    await loadSavedMatch(makeAISnapshot('recuperacion'));
    await evaluate(`(() => {
      window.resumedPhases = [];
      new MutationObserver(() => {
        const phase = document.querySelector('.mat-phase-step.current')?.dataset.phase;
        if (phase && window.resumedPhases.at(-1) !== phase) window.resumedPhases.push(phase);
      }).observe(document.getElementById('app'), { childList: true, subtree: true });
      ${resumeButton}.click();
      return true;
    })()`);
    await waitFor('Boolean(document.querySelector("[data-action=next-phase]")) && document.querySelector(".mat-phase-owner")?.textContent.includes("Turno 5")', 'La IA acaba Recuperación y da paso al turno siguiente.');
    assert.deepEqual(await evaluate('window.resumedPhases'), ['recuperacion', 'final', 'inicio']);

    await loadSavedMatch(makeAISnapshot('recuperacion'));
    await evaluate(`${resumeButton}.click(); document.getElementById('leave-match').click(); true`);
    await waitFor('document.querySelector(".mat-phase-step.current")?.dataset.phase === "final"', 'La IA llega a Final con el diálogo de salida abierto');
    await evaluate('document.querySelector("[data-option=\'0\']").click(); true');
    await waitFor('Boolean(document.querySelector("[data-action=next-phase]")) && document.querySelector(".mat-phase-owner")?.textContent.includes("Turno 5")', 'Continuar duelo reactiva el avance desde Final');

    const battle = makeAISnapshot('batalla');
    const [human, ai] = battle.players;
    const [attacker] = ai.team;
    const [defender] = human.team;
    ai.difficulty = 'easy';
    ai.attacksDeclared = 1;
    attacker.attackCount = 1;
    attacker.attacked = true;
    defender.defendedCount = 1;
    human.hand = [{ uid: 'resume-cover', cardId: 'cobertura' }];
    human.reserve = [{ uid: 'resume-ether', cardId: 'dron' }];
    battle.response = {
      type: 'attack', attackerSide: 1, attackerId: attacker.id,
      defenderSide: 0, defenderId: defender.id, phasedDefense: []
    };
    const nurenBattle = structuredClone(battle);
    nurenBattle.response = null;
    nurenBattle.players[0].deckId = 'drkonic';
    Object.assign(nurenBattle.players[0].team[0], {id:'nuren', int:8});
    for (const resonant of nurenBattle.players[1].team) {
      Object.assign(resonant, {attackCount:0, attacked:false});
    }
    nurenBattle.players[1].attacksDeclared = 0;
    await loadSavedMatch(nurenBattle);
    await evaluate(`${resumeButton}.click(); true`);
    await waitFor('Boolean(document.querySelector("[data-option=\'1\']")) && document.body.innerText.includes("Nuren: ¿aplicar Escarcha al atacante?")', 'La IA espera la decisión de Nuren');
    await wait(4100);
    assert.equal(await evaluate('document.querySelector(".mat-phase-step.current")?.dataset.phase'), 'batalla');
    await evaluate('document.querySelector("[data-option=\'0\']").click(); true');
    await waitFor('Boolean(document.querySelector("[data-action=resolve-response]"))', 'Tras decidir sobre Nuren, aparece la respuesta al ataque');

    await loadSavedMatch(battle);
    const passResponse = 'document.querySelector("[data-action=resolve-response]")';
    await evaluate(`${resumeButton}.click(); true`);
    await waitFor(`Boolean(${passResponse})`, 'El ataque guardado conserva la oportunidad de responder.');
    await evaluate(`(() => {
      window.originalAnimate = Element.prototype.animate;
      window.pausedStrike = false;
      Element.prototype.animate = function(...args) {
        const animation = window.originalAnimate.apply(this,args);
        if(this.classList.contains('resonant-strike-card')){
          animation.pause();
          window.pausedStrike = true;
        }
        return animation;
      };
      return true;
    })()`);
    await evaluate(`${passResponse}.click(); true`);
    await waitFor(`(() => {
      const saved = JSON.parse(localStorage.getItem(${JSON.stringify(savedMatchKey)}));
      return saved.phase === 'batalla' && saved.players[1].attacksDeclared === 2
        && saved.response?.attackerId !== ${JSON.stringify(attacker.id)} && Boolean(saved.response?.attackerId);
    })()`, 'Tras resolver el ataque guardado, la IA continúa con otro atacante en la misma Batalla.');
    assert(await evaluate('Element.prototype.animate = window.originalAnimate; window.pausedStrike'),
      'El turno avanzó aunque el navegador dejó la animación del ataque en pausa');
    console.log('Reanudación en Edge verificada: Recuperación avanza a Final y un combate pendiente continúa la misma Batalla.');

    await loadSavedMatch(battle);
    await evaluate(`${resumeButton}.click(); true`);
    const coverage = 'document.querySelector(".mat-response-card [data-id=resume-cover]")';
    await waitFor(`Boolean(${coverage})`, 'Cobertura disponible al reanudar');
    await evaluate(`${coverage}.click(); true`);
    const channel = 'document.querySelector("[data-action=choose-resonant]")';
    await waitFor(`Boolean(${channel})`, 'Canalizador para Cobertura');
    await evaluate(`(() => {
      window.originalAnimate = Element.prototype.animate;
      window.pausedTransfer = false;
      Element.prototype.animate = function(...args) {
        const animation = window.originalAnimate.apply(this,args);
        if(this.classList.contains('card-transfer')){
          animation.pause();
          window.pausedTransfer = true;
        }
        return animation;
      };
      return true;
    })()`);
    await evaluate(`${channel}.click(); true`);
    await waitFor('document.querySelectorAll(".lifo-link").length === 2', 'La respuesta genera dos eslabones');
    assert(await evaluate('Element.prototype.animate = window.originalAnimate; window.pausedTransfer'),
      'La carta se canalizó y abrió la cadena aunque su animación quedó en pausa');
    assert.equal(await evaluate('document.querySelector(".lifo-art").alt'), 'Cobertura Reactiva');
    await evaluate('document.querySelector(".lifo-scene").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true})); true');
    await waitFor('!document.querySelector(".lifo-scene")', 'Un toque omite la animación');

    const saved = 'JSON.parse(localStorage.getItem("aethelgate-match-v1"))';
    const setupArtifact = async (cardId, phase, configure) => {
      const snapshot = { ...structuredClone(original), activeIndex: 0, turn: 4, turnNumber: 4, phase, response: null };
      snapshot.players[0].team[0].artifacts = [{ uid: 'test-artifact', cardId }];
      configure?.(...snapshot.players);
      await loadSavedMatch(snapshot);
      await evaluate(`${resumeButton}.click(); true`);
      await waitFor('Boolean(document.querySelector(".mat-board"))', 'Tablero reanudado para probar Artefactos');
      return snapshot;
    };
    const tapCenter = async selector => {
      const point = await evaluate(`(() => {
        const button=document.querySelector('${selector}');
        const rect=button.getBoundingClientRect();
        const x=rect.left+rect.width/2, y=rect.top+rect.height/2;
        const hit=document.elementFromPoint(x,y);
        return {x,y,ok:button.contains(hit),blockedBy:hit?.outerHTML.slice(0,150)};
      })()`);
      assert(point.ok, selector+' tapado por '+point.blockedBy);
      await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point.x,y:point.y}]});
      await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    // El contenedor móvil rota la pantalla vertical a un tablero horizontal.
    for(const [width,height] of [[844,390],[640,360],[740,320]]){
      await setupArtifact('nucleo-de-sobrecarga','recuperacion',p=>{
        p.team[1].artifacts=p.team[0].artifacts;
        p.team[0].artifacts=[];
        p.hand.push(...p.deck.splice(0,7-p.hand.length));
      });
      await call('Emulation.setTouchEmulationEnabled',{enabled:true});
      await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      await wait(300);
      await tapCenter('.mat-artifacts [data-artifact-uid=test-artifact]');
      await waitFor('Boolean(document.querySelector("[data-action=artifact-ability]"))','Menú táctil de Artefacto');
      await tapCenter('[data-action=artifact-ability]');
      await waitFor(`${saved}.players[0].team[1].artifacts[0].used`,'Activación táctil '+width+'x'+height);
      await call('Emulation.setTouchEmulationEnabled',{enabled:false});
      await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
      await wait(250);
    }
    const overload = await setupArtifact('nucleo-de-sobrecarga','recuperacion');
    await evaluate('document.querySelector("[data-artifact-uid=test-artifact]").click(); true');
    const activateOverload = 'document.querySelector("[data-action=artifact-ability][data-kind=nucleo-de-sobrecarga]")';
    assert(await evaluate(`Boolean(${activateOverload})`), 'Núcleo se puede activar en Recuperación');
    await evaluate(`${activateOverload}.click(); true`);
    await waitFor(`${saved}.players[0].team[0].artifacts[0].used`, 'Núcleo se resuelve en Recuperación');
    assert.equal(await evaluate(`${saved}.players[0].team[0].int`), overload.players[0].team[0].int - 1);
    assert.equal(await evaluate(`${saved}.players[0].team[0].atkTurn`), 2);

    const defense = await setupArtifact('manto-de-proteccion','final',(p, opponent)=>{
      p.hand=[];
      Object.assign(p.team[0],{int:1,burnCounters:3,frostCounters:3,frostExpiresOn:[5,5,5],bleedCounters:1,stunnedUntil:5});
      Object.assign(p.team[0], { attackCount: 1, doubleAttack: true, attacked: true });
      Object.assign(p.team[1], { attackCount: 1, burnCounters: 1 });
      Object.assign(p.team[2], { attackCount: 0, archivoLegacyAttackLockTurn: 4 });
      Object.assign(opponent.team[0], { attackCount: 2, doubleAttack: true, archivoLegacyAttackLockTurn: 3 });
      p.team[2].burnCounters=2;
      p.team[2].frostCounters=1;
      opponent.hand=[{uid:'test-repair',cardId:'reparacion'}];
      opponent.reserve=[{uid:'test-ether1',cardId:'dron'},{uid:'test-ether2',cardId:'dron'}];
      opponent.team[0].bleedCounters=1;
      Object.assign(opponent.team[1],{int:4,damageThisTurn:1,frostCounters:2,frostExpiresOn:[4,5]});
    });
    const exhausted = await evaluate(`(async () => {
      const icons = [...document.querySelectorAll('.mat-exhausted-icon')];
      const image = new Image();
      image.src = getComputedStyle(icons[0]).backgroundImage.slice(5, -2);
      await image.decode();
      return icons.map(icon => [
        icon.parentElement.classList.contains('mat-opponent-field'),
        getComputedStyle(icon).pointerEvents,
        getComputedStyle(icon.parentElement.querySelector('.mat-face img')).filter.includes('grayscale')
      ]).sort();
    })()`);
    assert.deepEqual(exhausted, [[false, 'none', true]], 'Solo Archivo del Legado vigente muestra Agotado');
    const exhaustedId = await evaluate('document.querySelector(".mat-exhausted-icon").parentElement.firstElementChild.dataset.id');
    assert.equal(exhaustedId, defense.players[0].team[2].id);
    const frostLayers = await evaluate(`(async () => {
      const layers = [...document.querySelectorAll('.mat-field-card > .mat-frost-fx')];
      const resources = layers.map(layer => getComputedStyle(layer).backgroundImage);
      layers.forEach((layer,i) => {
        if (!resources[i].endsWith('/frost-'+layer.dataset.frost+'.webp")')) throw Error('Nivel incorrecto de Escarcha');
      });
      if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
        resources.push(getComputedStyle(layers[0], '::after').backgroundImage);
      }
      await Promise.all(resources.map(async cssUrl => {
        const image = new Image();
        image.src = cssUrl.slice(5, -2);
        await image.decode();
      }));
      return layers.map(layer => [
        layer.dataset.frost,
        layer.parentElement.classList.contains('mat-opponent-field'),
        getComputedStyle(layer).pointerEvents
      ]).sort();
    })()`);
    assert.deepEqual(frostLayers, [['1',false,'none'],['2',true,'none'],['3',false,'none']]);
    assert.equal(await evaluate('document.querySelectorAll(".mat-field-card > .mat-burn-fx").length'),3);
    assert.equal(await evaluate('document.querySelectorAll(".mat-field-card > .mat-stun-fx").length'),1);
    const burns = await evaluate(`Promise.all([...document.querySelectorAll('.mat-field-card > .mat-burn-fx')].map(async fx => {
      const image = new Image();
      image.src = getComputedStyle(fx).backgroundImage.slice(5,-2);
      await image.decode();
      return [fx.dataset.burn, image.src.split('/').pop()];
    }))`);
    assert.deepEqual(burns.sort(), [['1','burn.webp'],['2','burn-2.webp'],['3','burn-3.webp']]);
    assert(await evaluate(`[...document.querySelectorAll('.mat-burn-fx')].every(fx =>
      getComputedStyle(fx).pointerEvents === 'none' &&
      Number(getComputedStyle(fx).zIndex) < Number(getComputedStyle(fx.parentNode.querySelector('.mat-res-stats')).zIndex)
    )`), 'El fuego deja libres las acciones y estadísticas');
    await evaluate('document.querySelector("[data-action=next-phase]").click(); true');
    await waitFor(`${saved}.turnNumber===5`, 'Reparación y efectos de fin de turno resueltos');
    const after = await evaluate(saved);
    assert.equal(await evaluate('document.querySelectorAll(".mat-exhausted-icon").length'), 0, 'Agotado caduca al cambiar de turno');
    const [protectedResonant,unprotected] = after.players[0].team;
    assert.equal(await evaluate('document.querySelectorAll(".mat-field-card > .mat-burn-fx").length'),0, 'Las llamas desaparecen al disiparse la Quemadura con y sin Manto');
    assert.deepEqual(after.players[0].team.map(r => r.frostCounters), [0, 0, 0]);
    assert.equal(after.players[1].team[1].frostCounters, 1, 'El contador más nuevo sobrevive al cambio de turno');
    assert.deepEqual(after.players[1].team[1].frostExpiresOn, [5]);
    assert.equal(await evaluate('document.querySelectorAll(".mat-field-card > .mat-frost-fx").length'), 1);
    assert.equal(await evaluate('document.querySelectorAll(".mat-field-card > .mat-stun-fx").length'),0, 'El Manto disipa Aturdimiento y retira la animación');
    assert.deepEqual([protectedResonant.int,protectedResonant.burnCounters,protectedResonant.bleedCounters,protectedResonant.stunnedUntil],[1,0,0,0]);
    assert.equal(unprotected.int, defense.players[0].team[1].int-1, 'Quemadura daña a los Resonantes sin Manto');
    assert.equal(after.players[1].team[0].int, defense.players[1].team[0].int-1, 'La IA recibe Sangrado al canalizar Reparación de Campo');
    assert.equal(after.players[1].team[0].bleedCounters,0);
    assert(after.logs.some(log=>/La IA juega Reparación de Campo/.test(log.message)), 'La IA completó la canalización');
    console.log('Artefactos Drkónics verificados en Edge: Núcleo en Recuperación, Manto antes de Quemadura y Sangrado al canalizar la IA.');

    for (const [rivalId, faction, expectedAtk, expectedDamage] of [
      ['darek','humanos',7,3],
      ['aethyr','ethari',7,3],
      ['ashira','drkonic',5,2]
    ]) {
      const snapshot = { ...structuredClone(original), phase: 'batalla', activeIndex: 0, turn: 4, turnNumber: 4 };
      const [player, rival] = snapshot.players;
      player.deckId = 'drkonic';
      rival.deckId = faction;
      const [attacker] = player.team;
      const [defender] = rival.team;
      Object.assign(attacker, { id:'rhazak', int:8, artifacts:[{uid:'test-sword',cardId:'espada-de-drkonia'}] });
      Object.assign(defender, { id:rivalId, int:9, artifacts:[] });
      rival.hand = [];
      rival.reserve = [];
      snapshot.response = { type:'attack', attackerSide:0, attackerId:attacker.id, defenderSide:1, defenderId:defender.id };
      await loadSavedMatch(snapshot);
      await evaluate(`${resumeButton}.click(); true`);
      if(await evaluate(`Boolean(${passResponse})`))await evaluate(`${passResponse}.click();true`);
      await waitFor(`!${saved}.response`, 'Combate con Espada de Drkonia contra '+faction);
      const finishedCombat = await evaluate(saved);
      assert.equal(finishedCombat.players[1].team[0].int, 9 - expectedDamage, 'Daño contra '+faction);
      assert(finishedCombat.logs.some(line=>line.message.includes('Combate: ATK '+expectedAtk+' contra DEF')));
      assert.equal(finishedCombat.logs.some(line=>line.message.includes('Espada de Drkonia:')), expectedAtk===7);
      const baseAttack = await evaluate(`document.querySelector('[data-type=resonant][data-id=rhazak]').closest('.mat-field-card').querySelector('.mat-stat-attack').getAttribute('aria-label')`);
      assert.equal(baseAttack,'Ataque: 5','El +2 ATK termina con el combate');
    }
    console.log('Espada de Drkonia verificada contra Humanos, Ethari y Drkónics.');

    const hammerBattle = { ...structuredClone(original), phase:'batalla', activeIndex:0, turn:4, turnNumber:4 };
    const [hammerPlayer, hammerRival] = hammerBattle.players;
    hammerPlayer.deckId = 'drkonic';
    hammerRival.deckId = 'humanos';
    const [hammerBearer] = hammerPlayer.team;
    const [hammerTarget] = hammerRival.team;
    Object.assign(hammerBearer, { id:'rhazak', int:8, artifacts:[{uid:'test-hammer',cardId:'gran-martillo-de-guerra'}] });
    Object.assign(hammerTarget, { id:'darek', int:9, artifacts:[] });
    hammerRival.hand = [];
    hammerRival.reserve = [];
    hammerBattle.response = { type:'attack', attackerSide:0, attackerId:'rhazak', defenderSide:1, defenderId:'darek' };
    await loadSavedMatch(hammerBattle);
    await evaluate(`${resumeButton}.click(); true`);
    if(await evaluate(`Boolean(${passResponse})`))await evaluate(`${passResponse}.click();true`);
    await waitFor(`!${saved}.response`, 'Combate con Gran Martillo de Guerra');
    const hammered = await evaluate(saved);
    assert(hammered.players[1].team[0].int < 9);
    assert.equal(hammered.players[1].team[0].stunnedUntil,5);
    assert.equal(hammered.players[0].team[0].artifacts[0].drkonicUsedTurn,4);
    assert(hammered.logs.some(entry=>entry.message.includes('Gran Martillo de Guerra aturde')));
    assert(await evaluate(`(async () => {
      const target = document.querySelector('[data-type=resonant][data-id=darek]').closest('.mat-field-card');
      const effect = target.querySelector('.mat-stun-fx');
      const image = new Image();
      image.src = 'assets/stun.webp';
      await image.decode();
      return getComputedStyle(effect).backgroundImage.includes('stun.webp') &&
        getComputedStyle(effect).pointerEvents === 'none' &&
        target.querySelector('.mat-stun-chip').textContent === 'Aturdido' &&
        image.naturalWidth > 0;
    })()`), 'El objetivo del Martillo muestra el efecto y conserva acceso a sus controles');

    await setupArtifact('manto-de-proteccion', 'inicio', (p) => {
      p.hand=[{uid:'inicio-carambano',cardId:'carambano-de-hielo'}];
      p.reserve=[{uid:'inicio-ether',cardId:'dron'}];
      p.placedEther=false;
      p.team.forEach(r=>{r.channel=null;});
    });
    await evaluate('document.querySelector("[data-type=hand][data-id=inicio-carambano]").click();true');
    assert.equal(await evaluate('Boolean(document.querySelector("[data-action=play][data-id=inicio-carambano]"))'),false,'Carámbano no se juega en Inicio');
    assert.equal(await evaluate('Boolean(document.querySelector("[data-action=resource][data-id=inicio-carambano]"))'),true,'La carta sí puede colocarse como Ether');

    const frostProtocols = [
      ['carambano-de-hielo', [1, 2, 0], false, 'preparacion'],
      ['carambano-de-hielo', [1, 2, 0], false, 'batalla'],
      ['carambano-de-hielo', [1, 2, 0], false],
      ['tormenta-de-escarcha', [1, 3, 1], false, 'preparacion'],
      ['tormenta-de-escarcha', [1, 3, 1], false, 'recuperacion'],
      ['tormenta-de-escarcha', [1, 3, 1], false],
      ['congelacion-permanente', [3, 2, 0], true]
    ];
    for (const [cardId, counters, locked, ownPhase] of frostProtocols) {
      const configure = (p, opponent) => {
        p.hand = [{ uid: 'test-frost-protocol', cardId }];
        p.reserve = Array.from({ length: 4 }, (_, i) => ({ uid: 'frost-ether-' + i, cardId: 'dron' }));
        p.team.forEach(r => { r.channel = null; });
        p.team[0].freezeLockedUntil = 5;
        opponent.team[1].frostCounters = 2;
      };
      await setupArtifact('manto-de-proteccion', ownPhase || 'preparacion', configure);
      await evaluate('document.querySelector("[data-type=hand][data-id=test-frost-protocol]").click(); true');
      if (locked || ownPhase) {
        await evaluate('document.querySelector("[data-action=play][data-id=test-frost-protocol]").click(); true');
      } else {
        const quickBattle = structuredClone(battle);
        configure(...quickBattle.players);
        await loadSavedMatch(quickBattle);
        await evaluate(`${resumeButton}.click(); true`);
        const frostResponse = 'document.querySelector(".mat-response-card [data-id=test-frost-protocol]")';
        await waitFor(`Boolean(${frostResponse})`, 'Respuesta rápida disponible para ' + cardId);
        await evaluate(`${frostResponse}.click(); true`);
      }
      await waitFor(`Boolean(${channel})`, 'Selección de canalizador para ' + cardId);
      assert.equal(await evaluate('document.querySelectorAll("[data-action=choose-resonant]").length'), 2);
      await evaluate(`${channel}.click(); true`);
      if (cardId !== 'tormenta-de-escarcha') {
        await waitFor(`Boolean(${channel}) && document.querySelector(".mat-target-prompt").textContent.includes("oponente")`, 'Selección de objetivo para ' + cardId);
        await evaluate(`${channel}.click(); true`);
      }
      await waitFor(`${saved}.players[0].discard.some(c => c.uid === "test-frost-protocol")`, 'Resolución de ' + cardId);
      const result = await evaluate(saved);
      assert.deepEqual(result.players[1].team.map(r => r.frostCounters), counters);
      assert.equal(result.players[1].team[0].freezeLockedUntil, locked ? 5 : 0);
      if (!locked && !ownPhase) assert(result.response.links.some(link => link.cardId === cardId));
      else assert.equal(result.response, null);
      assert.equal(result.players[0].reserve.length, 4 - (cardId === 'carambano-de-hielo' ? 1 : cardId === 'tormenta-de-escarcha' ? 2 : 3));
    }

    for(const responding of [false,true]){
      const ray = { ...structuredClone(responding?battle:original), activeIndex:responding?1:0,
        turn:4,turnNumber:4,phase:responding?'batalla':'preparacion',response:responding?structuredClone(battle.response):null };
      const [caster,rival]=ray.players;
      caster.hand=[{uid:'thermal-ray',cardId:'rayo-termico-de-ether'}];
      caster.reserve=[{uid:'thermal-ether',cardId:'dron'}];
      caster.team.forEach(r=>{r.channel=null;});
      Object.assign(rival.team[0],{int:responding?1:5,burnCounters:0});
      await loadSavedMatch(ray);
      await evaluate(`${resumeButton}.click();true`);
      if(!responding)await evaluate('document.querySelector("[data-type=hand][data-id=thermal-ray]").click();true');
      const play=responding
        ?'document.querySelector(".mat-response-card [data-id=thermal-ray]")'
        :'document.querySelector("[data-action=play][data-id=thermal-ray]")';
      await waitFor(`Boolean(${play})`,'Rayo disponible '+ray.phase);
      await evaluate(`${play}.click();true`);
      await waitFor(`Boolean(${channel})`,'Canalizador del Rayo');
      await evaluate(`${channel}.click();true`);
      await waitFor(`Boolean(${channel}) && document.querySelector(".mat-target-prompt").textContent.includes("oponente")`,
        'Objetivo rival del Rayo');
      await evaluate(`${channel}.click();true`);
      await waitFor(`${saved}.players[0].discard.some(c=>c.uid==='thermal-ray')`,'Rayo enviado al Descarte');
      const resolved=await evaluate(saved);
      assert(resolved.players[0].exhausted.some(c=>c.uid==='thermal-ether'));
      assert.equal(resolved.players[1].team[0].int,responding?0:4);
      assert.equal(resolved.players[1].team[0].burnCounters,responding?0:1);
      if(responding){
        assert.equal(resolved.players[1].team[0].dead,true);
        await waitFor(`${saved}.logs.some(entry=>JSON.stringify(entry).includes("El ataque se cancela"))`,
          'El atacante derrotado por el Rayo ya no inflige daño de combate');
      }
    }

    const quickInitiative = [
      {cardId:'suelo-de-escarcha', phase:'preparacion', side:1, stat:'atkUntilCombatEnds', delta:-1},
      {cardId:'barrera-convergencia', phase:'batalla', side:0, stat:'defUntilCombatEnds', delta:3},
      {cardId:'defensa-desfasada', phase:'recuperacion', side:1, stat:'defUntilCombatEnds', delta:-2}
    ];
    for (const {cardId,phase,side,stat,delta} of quickInitiative) {
      await setupArtifact('manto-de-proteccion',phase,(p, opponent)=>{
        p.hand=[{uid:'quick-initiative',cardId}];
        p.reserve=Array.from({length:4},(_,i)=>({uid:'quick-ether-'+i,cardId:'dron'}));
        p.team.forEach(r=>{r.channel=null;});
        opponent.team[0].desfase=cardId==='defensa-desfasada';
        opponent.team[0].desfaseExpires=5;
      });
      await evaluate('document.querySelector("[data-type=hand][data-id=quick-initiative]").click();true');
      const play='document.querySelector("[data-action=play][data-id=quick-initiative]")';
      assert(await evaluate(`Boolean(${play})`),`${cardId} se puede jugar en ${phase} sin ataque pendiente`);
      await evaluate(`${play}.click();true`);
      await waitFor(`Boolean(${channel})`,'Canalizador para '+cardId);
      await evaluate(`${channel}.click();true`);
      if(side===1){
        await waitFor(`Boolean(${channel}) && document.querySelector(".mat-target-prompt").textContent.includes("elige")`,'Objetivo para '+cardId);
        await evaluate(`${channel}.click();true`);
      }
      await waitFor(`${saved}.players[0].discard.some(c=>c.uid==='quick-initiative')`,'Resolución sin respuesta para '+cardId);
      assert.equal(await evaluate(`${saved}.players[${side}].team[0].${stat}`),delta);
    }


    for (const [cardId, affinity, stat, counters, expected, ether] of [
      ['encinerar-la-tierra','Fuego','atkTurn','burnCounters',1,3],
      ['producir-terremoto','Tierra','defTurn','stunnedUntil',5,3],
      ['sobrecarga-de-ether',null,'atkUntilCombatEnds','overloadBurn',1,2],
      ['sobrecarga-de-ether',null,'atkUntilCombatEnds','overloadBurn',0,2]
    ]) {
      const snapshot={...structuredClone(original),activeIndex:0,turn:4,turnNumber:4,phase:'preparacion',response:null};
      const [player,opponent]=snapshot.players;
      player.hand=[{uid:'new-drkonic-protocol',cardId}];
      player.reserve=Array.from({length:3},(_,i)=>({uid:'new-ether-'+i,cardId:'dron'}));
      player.team.forEach(r=>{r.channel=null;});
      const matchingIds=[player.team[0].id,opponent.team[0].id];
      for(const r of [...player.team,...opponent.team]){
        r.atkTurn=0;
        r.defTurn=0;
      }
      const lethal=cardId==='sobrecarga-de-ether'&&expected===0;
      if(lethal)player.team[0].int=1;
      if(affinity==='Fuego'){
        player.team[0].id='vaechara';
        opponent.team[0].id='vaechara';
        matchingIds.splice(0,matchingIds.length,'vaechara');
      }
      await loadSavedMatch(snapshot);
      if(affinity==='Tierra'){
        // Afinidades de prueba en ambos lados sin alterar el catálogo de producción.
        for(const id of matchingIds){
          await evaluate(`Aethelgate.Catalog.resTemplate(${JSON.stringify(id)}).affinity=${JSON.stringify(affinity)};true`);
        }
      }
      await evaluate(`${resumeButton}.click();true`);
      await evaluate('document.querySelector("[data-type=hand][data-id=new-drkonic-protocol]").click();true');
      await evaluate('document.querySelector("[data-action=play][data-id=new-drkonic-protocol]").click();true');
      await waitFor(`Boolean(${channel})`,'Canalizador para '+cardId);
      await evaluate(`${channel}.click();true`);
      await waitFor(`${saved}.players[0].discard.some(c=>c.uid==='new-drkonic-protocol')`,'Resolución de '+cardId);
      const result=await evaluate(saved);
      const [own,rival]=result.players;
      assert.equal(own.discard.filter(c=>c.uid==='new-drkonic-protocol').length,1);
      assert.equal(own.exhausted.filter(c=>c.uid.startsWith('new-ether-')).length,ether);
      if(affinity){
        assert(rival.team.every(r=>r[counters]===expected));
        for(const r of [...own.team,...rival.team])assert.equal(r[stat],Number(matchingIds.includes(r.id)));
      }else{
        assert.equal(own.team[0].int,player.team[0].int-1);
        assert.equal(own.team[0][stat],lethal?0:2);
        assert.equal(own.team[0][counters],expected);
      }
    }

    const vaecharaCard = 'document.querySelector("[data-type=resonant][data-id=vaechara][data-side=\'0\']")';
    const vaecharaAbility = 'document.querySelector("[data-action=ability][data-id=vaechara]")';
    const vaechara = saved+'.players[0].team[0]';
    for(const phase of ['inicio','preparacion','batalla']){
      await setupArtifact('manto-de-proteccion',phase,(p, opponent)=>{
        for(const r of [...p.team,...opponent.team])r.burnCounters=0;
        Object.assign(p.team[0],{id:'vaechara',int:10,atkTurn:0,abilityUsed:false,burnCounters:1,artifacts:[]});
        p.team[1].burnCounters=2;
        opponent.team[0].burnCounters=3;
      });
      const available=await evaluate(`${vaecharaCard}.click();Boolean(${vaecharaAbility})`);
      assert.equal(available,phase!=='inicio');
      if(!available)continue;
      await evaluate(`${vaecharaAbility}.click();true`);
      await waitFor(`${vaechara}.atkTurn===12`,'Vaechara gana 2 ATK por cada uno de los seis contadores');
      assert.equal(await evaluate(`${vaechara}.int`),10);
      assert(await evaluate(`${saved}.players.every(p=>p.team.every(r=>!r.burnCounters))`));
      assert(await evaluate(`${vaechara}.abilityUsed`));
    }
    const afterVaechara = await evaluate(saved);
    afterVaechara.players[1].team[0].burnCounters=1;
    await loadSavedMatch(afterVaechara);
    await evaluate(`${resumeButton}.click();true`);
    await evaluate(`${vaecharaCard}.click();true`);
    assert.equal(await evaluate(`Boolean(${vaecharaAbility})`),false,'Vaechara ya usó su habilidad este turno');
    afterVaechara.phase='final';
    await loadSavedMatch(afterVaechara);
    await evaluate(`${resumeButton}.click();true`);
    await evaluate(`${vaecharaCard}.click();true`);
    assert.equal(await evaluate(`Boolean(${vaecharaAbility})`),false);
    await evaluate('document.querySelector("[data-action=next-phase]").click();true');
    await waitFor(`${saved}.turnNumber>4 && ${vaechara}.atkTurn===0`,'El ATK de Vaechara termina con el turno');

    const kryssaraCard = 'document.querySelector("[data-type=resonant][data-id=kryssara]")';
    const kryssaraAbility = 'document.querySelector("[data-action=ability][data-id=kryssara]")';
    for (const [phase, integrity] of [['preparacion', 10], ['batalla', 10], ['preparacion', 1]]) {
      await setupArtifact('manto-de-proteccion', phase, (p, opponent) => {
        Object.assign(p.team[0], { id: 'kryssara', int: integrity, frostCounters: 1, artifacts: [] });
        opponent.team[1].frostCounters = 2;
      });
      await evaluate(`${kryssaraCard}.click(); true`);
      await waitFor(`Boolean(${kryssaraAbility})`, 'Kryssara disponible en ' + phase);
      await evaluate(`${kryssaraAbility}.click(); true`);
      const caster = saved + '.players[0].team[0]';
      if (integrity === 1) {
        await waitFor(`${caster}.dead`, 'El coste letal derrota a Kryssara');
        assert.equal(await evaluate(`${saved}.players[1].team[1].frostCounters`), 2);
      } else {
        await waitFor(`${caster}.kryssaraAtk === 3`, 'Kryssara gana +3 ATK');
        assert.equal(await evaluate(`${caster}.int`), 9);
        assert.equal(await evaluate('document.querySelectorAll(".mat-frost-fx").length'), 0);
        assert.equal(await evaluate(`${caster}.abilityUsed`), true);
        assert.equal(await evaluate(`${kryssaraCard}.click(); Boolean(${kryssaraAbility})`), false);
      }
    }
    const kryssaraCombat = structuredClone(battle);
    const defenderWithBonus = kryssaraCombat.players[0].team[0];
    Object.assign(defenderWithBonus, { id: 'kryssara', int: 10, kryssaraAtk: 3 });
    kryssaraCombat.response.defenderId = 'kryssara';
    await loadSavedMatch(kryssaraCombat);
    await evaluate(`${resumeButton}.click(); true`);
    await waitFor(`Boolean(${passResponse})`, 'Combate de Kryssara tras reanudar');
    assert.equal(await evaluate(`${saved}.players[0].team[0].kryssaraAtk`), 3);
    await evaluate(`${passResponse}.click(); true`);
    await waitFor(`${saved}.players[0].team[0].kryssaraAtk === 0`, 'El aumento termina al concluir el combate');


    for (const available of [2, 1]) {
      await setupArtifact('manto-de-proteccion', 'preparacion', (p, opponent) => {
        p.hand = [{uid:'test-metal',cardId:'metal-escarchado'}];
        p.reserve = [{uid:'metal-ether',cardId:'dron'}];
        p.team.forEach(r => {r.channel=null;r.artifacts=[];r.frostCounters=0;});
        opponent.team.forEach(r => {r.artifacts=[];r.frostCounters=0;});
        opponent.team[0].artifacts=[{uid:'metal-target',cardId:'espada-de-drkonia'}];
        p.team[1].frostCounters=1;p.team[1].frostExpiresOn=[5];
        if(available===2){opponent.team[1].frostCounters=1;opponent.team[1].frostExpiresOn=[5];}
      });
      await evaluate('document.querySelector("[data-type=hand][data-id=test-metal]").click();true');
      await evaluate('document.querySelector("[data-action=play][data-id=test-metal]").click();true');
      await waitFor(`Boolean(${channel})`, 'Canalizador para Metal Escarchado');
      await evaluate(`${channel}.click();true`);
      await waitFor('Boolean(document.querySelector(".modal-option"))', 'Elección del Artefacto');
      await evaluate('document.querySelector(".modal-option").click();true');
      for(let i=0;i<available;i++){
        await waitFor(`Boolean(${channel})`, 'Selección de Escarcha');
        await evaluate(`${channel}.click();true`);
      }
      await waitFor(`${saved}.players[0].discard.some(c=>c.uid==='test-metal')`, 'Metal Escarchado resuelto');
      const outcome=await evaluate(saved);
      assert.equal(outcome.players[1].team[0].artifacts.length,available===2?0:1);
      assert.equal(outcome.players[0].team[1].frostCounters,0);
      if(available===2)assert.equal(outcome.players[1].team[1].frostCounters,0);
    }
    await setupArtifact('manto-de-proteccion', 'preparacion', (p, opponent) => {
      Object.assign(p.team[0], {id:'kryssara',int:10,frostCounters:1,artifacts:[]});
      opponent.hand=[{uid:'test-freeze-mind',cardId:'congelar-la-mente'}];
      opponent.reserve=[{uid:'mind-ether',cardId:'dron'}];
      opponent.team.forEach(r=>{r.channel=null});
    });
    await evaluate(`${kryssaraCard}.click();true`);
    await evaluate(`${kryssaraAbility}.click();true`);
    await waitFor(`${saved}.players[1].discard.some(c=>c.uid==='test-freeze-mind')`, 'La IA responde con Congelar la Mente');
    const negated=await evaluate(saved);
    assert.equal(negated.players[0].team[0].int,9,'El coste pagado no se devuelve');
    assert.equal(negated.players[0].team[0].frostCounters,1);
    assert.equal(negated.players[0].team[0].kryssaraAtk,0);
    assert.equal(negated.players[1].reserve.length,0);

    console.log('UX en Edge verificada: móvil sin overflow, modal de Reglas rápidas y aviso de Ether en Inicio.');
    await cdp('Browser.close');
    socket.close();
  } finally {
    socket?.close();
    browser?.kill();
    server.kill();
  }
}

(async () => {
  testCombatPreviewUnit();
  await testUxInBrowser();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
