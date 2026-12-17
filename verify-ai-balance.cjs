'use strict';

const assert = require('node:assert/strict');
const Catalog = require('./src/data/catalog.js');
const DeckRules = require('./src/engine/deck-rules.js');
const createChain = require('./src/engine/chain.js');
const createEthari = require('./src/factions/ethari.js');
const createCombat = require('./src/engine/combat.js');
const createAI = require('./src/ai/ai.js');
const { runSimulation } = require('./tools/simulate.cjs');

const { BANNER, cardTemplate, resTemplate, artifactInfo } = Catalog;
const { canEquip, equipChoices } = DeckRules;

function buildTestHarness({ p0DeckId = 'humanos', p1DeckId = 'humanos', p0Res = ['astra', 'kaira', 'darek'], p1Res = ['darek', 'nyra', 'kaira'], difficulty = 'hard', bothAI = false } = {}) {
  let seq = 0;
  const uid = () => `t${++seq}`;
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
  const mkPlayer = (name, deckId, ids, isAI) => ({
    name,
    isAI,
    difficulty,
    deckId,
    team: ids.map(mkRes),
    deck: [],
    hand: [],
    discard: [],
    removed: [],
    reserve: [],
    exhausted: [],
    banner: null,
    placedEther: false,
    attacksDeclared: 0
  });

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
      mkPlayer('P0', p0DeckId, p0Res, bothAI),
      mkPlayer('P1', p1DeckId, p1Res, true)
    ]
  };

  const alive = p => p.team.filter(r => !r.dead);
  const availableEther = p => p.reserve.length;
  const totalArtifacts = p => alive(p).reduce((n, r) => n + r.artifacts.length, 0);
  const pay = (p, cost) => {
    if (availableEther(p) < cost) return false;
    p.exhausted.push(...p.reserve.splice(0, cost));
    return true;
  };
  const removeFromHand = (p, c) => {
    const i = p.hand.findIndex(x => x.uid === c.uid);
    return i >= 0 ? p.hand.splice(i, 1)[0] : null;
  };
  const moveToDiscard = (p, c) => p.discard.push(c);
  const drawOrLose = (p, n) => {
    for (let i = 0; i < n; i++) {
      if (!p.deck.length) { state.screen = 'finished'; return false; }
      p.hand.push(p.deck.shift());
    }
    return true;
  };

  let resolver = null;
  const checkVictory = () => false;
  const addLog = (message, kind = '') => state.logs.unshift({ message, kind });
  const render = () => {};

  const chain = createChain({
    state: () => state,
    checkVictory,
    render,
    scheduleResponsePass: () => {},
    addLog,
    reportCancelledProtocol: () => {}
  });

  const ethari = createEthari({
    state: () => state,
    chain,
    cardTemplate,
    resTemplate,
    alive,
    atkNow: r => atkNow(r),
    defNow: r => defNow(r),
    pay,
    addLog,
    ask: (_title, opts, cb) => cb(0),
    chooseResonant: (_title, opts, cb) => cb(opts[0] || null),
    chooseDeckBottomOrder: async (_p, cards) => cards,
    render,
    removeFromHand,
    shuffleDeck: () => {},
    drawOrLose,
    payThenPlay,
    scheduleResponsePass: () => {},
    redirectAttack: (...args) => combat.redirectAttack(...args),
    showResonantAbility: async () => true,
    showArtifactAbility: async () => true,
    showBannerAbility: async () => true,
    activatePaidArtifact,
    reportCancelledProtocol: () => {}
  });

  const atkNow = r => Math.max(0, r.template.atk + r.atkTurn + r.atkCombat + (r.atkUntilCombatEnds || 0) + r.artifacts.reduce((n, a) => n + artifactInfo(a).atk, 0) + ethari.atk(r));
  const defNow = r => Math.max(0, r.template.def + r.defTurn + r.defCombat + (r.defUntilCombatEnds || 0) + r.artifacts.reduce((n, a) => n + artifactInfo(a).def, 0) + ethari.def(r));
  const effectiveCost = (p, proto, r = null, plan = {}) => (
    proto.faction === 'Ethari' && proto.kind === 'protocol'
      ? ethari.cost(p, proto, r, plan)
      : Math.max(proto.cost === 0 ? 0 : 1, proto.cost - ((proto.id === 'actualizacion' || proto.id === 'restauracion') && totalArtifacts(p) >= 2 ? 1 : 0))
        + (proto.kind === 'protocol' ? (r ? ethari.tax(r) : Math.min(...alive(p).filter(x => !x.channel).map(x => ethari.tax(x)), 1)) : 0)
  );

  async function payThenPlay(p, cost, deploy, resolve) {
    if (availableEther(p) < cost) return false;
    pay(p, cost);
    await deploy();
    resolve?.();
    return true;
  }

  async function activatePaidArtifact(p, r, a, baseCost, applyEffect, payExtra) {
    const cost = ethari.costAction(p, r, baseCost);
    if (availableEther(p) < cost) return false;
    return payThenPlay(p, cost, () => {
      if (ethari.tax(r)) r.desfasePaid = true;
      payExtra?.();
    }, applyEffect);
  }

  function finishProtocol(p, card) {
    for (const r of p.team) if (r.channel?.uid === card.uid) r.channel = null;
    moveToDiscard(p, card);
  }

  function useDefenseProtocol(p, card) {
    const res = state.response?.defender.resonant;
    if (!res) return;
    const t = cardTemplate(card.cardId);
    if (t.id === 'cobertura') res.defCombat += res.artifacts.length ? 2 : 1;
    else {
      state.response.preventRemaining = 4;
      if (res.artifacts.length >= 2) drawOrLose(p, 1);
    }
    finishProtocol(p, card);
  }

  function playCard(p, card) {
    const t = cardTemplate(card.cardId);
    const channels = t.faction === 'Ethari' ? ethari.channels(p, t) : alive(p).filter(r => !r.channel && !r.silenced);
    const ch = channels.sort((a, b) => effectiveCost(p, t, a) - effectiveCost(p, t, b))[0];
    if (!ch) return Promise.resolve(false);
    if (t.faction === 'Ethari') return ethari.play(p, card, ch);
    return payThenPlay(p, effectiveCost(p, t, ch), () => {
      if (ethari.tax(ch)) ch.desfasePaid = true;
      removeFromHand(p, card);
      ch.channel = { uid: card.uid, cardId: t.id };
    }, () => {
      if (t.id === 'cobertura' || t.id === 'escudo-ultima') useDefenseProtocol(p, card);
      else finishProtocol(p, card);
    });
  }

  function applyDamage(target, amount) {
    target.int = Math.max(0, target.int - Math.max(0, amount));
    if (target.int === 0) target.dead = true;
  }

  const combat = createCombat({
    state: () => state,
    BANNER,
    cardTemplate,
    ethari,
    alive,
    atkNow,
    defNow,
    availableEther,
    render,
    addLog,
    ask: (_t, _o, cb) => cb(0),
    chooseResonant: (_t, o, cb) => cb(o[0] || null),
    findAITarget: (...args) => ai.findAITarget(...args),
    aiDefense: (...args) => ai.aiDefense(...args),
    showResonantAbility: async () => true,
    showArtifactAbility: async () => true,
    showBannerAbility: async () => true,
    payThenPlay,
    animateAttack: async () => false,
    applyDamage,
    checkVictory,
    setResponseResolver: fn => { resolver = fn; }
  });

  const ai = createAI({
    state: () => state,
    BANNER,
    cardTemplate,
    artifactInfo,
    equipChoices,
    canEquip,
    alive,
    ownArtifactResonants: p => alive(p).filter(r => r.artifacts.length > 0),
    availableEther,
    atkNow,
    defNow,
    effectiveCost,
    canEnterBattle: () => true,
    ethari,
    placeEther: () => true,
    equip: () => true,
    playCard,
    activatePaidArtifact,
    payThenPlay,
    removeFromHand,
    moveToDiscard,
    finishProtocol,
    showResonantAbility: async () => true,
    showArtifactAbility: async () => true,
    declareAttacker: (...args) => combat.declareAttacker(...args),
    endTurn: () => {},
    addLog,
    render,
    fastMode: true
  });

  return { state, ai, combat, ethari, uid, getResolver: () => resolver };
}

async function testReactiveDefenses() {
  // 1. Propulsor Gravitatorio cancela ataque letal, descarta 1 carta y evita el daño
  {
    const h = buildTestHarness({ difficulty: 'hard', bothAI: true });
    const [p0, p1] = h.state.players;
    const attacker = p0.team[0]; // astra (atk 3) + 3 = 6
    attacker.atkTurn = 3;
    const defender = p1.team[2]; // kaira (def 3, maxInt 9)
    defender.int = 2; // daño entrante = 3 >= 2 (letal)
    defender.artifacts.push({ uid: h.uid(), cardId: 'propulsor', used: false }); // def pasa a 4, daño 2 >= 2 (letal)
    p1.hand.push({ uid: h.uid(), cardId: 'fuego' });

    await h.combat.resolveAttackTarget(p0, attacker, defender, {});
    assert.equal(defender.int, 2, 'Propulsor debe cancelar el ataque y evitar daño.');
    assert.equal(p1.hand.length, 0, 'Propulsor debe descartar 1 carta de la mano.');
    assert.equal(p1.discard.length, 1, 'La carta descartada por Propulsor debe ir al Descarte.');
    assert.equal(defender.artifacts[0].used, true, 'Propulsor debe quedar marcado como usado.');
  }

  // 2. Cobertura Reactiva aporta +2 DEF con Artefacto y reduce daño entrante
  {
    const h = buildTestHarness({ difficulty: 'hard', p1Res: ['kaira', 'nyra', 'astra'], bothAI: true });
    const [p0, p1] = h.state.players;
    const attacker = p0.team[0]; // astra (atk 3 + 2 = 5)
    attacker.atkTurn = 2;
    const defender = p1.team[0]; // kaira (def 3 + visor 0 = 3)
    defender.artifacts.push({ uid: h.uid(), cardId: 'visor', used: false });
    p1.hand.push({ uid: h.uid(), cardId: 'cobertura' });
    p1.reserve.push({ uid: h.uid(), cardId: 'visor' });

    await h.combat.resolveAttackTarget(p0, attacker, defender, {});
    // atk 5 vs def (3 + 2 de Cobertura) = 0 daño
    assert.equal(defender.int, defender.template.maxInt, 'Cobertura Reactiva (+2 DEF) debe anular el daño.');
    assert.equal(p1.hand.length, 0, 'Cobertura Reactiva debe haberse consumido.');
  }

  // 3. Escudo de Última Instancia previene 4 de daño ante ataque letal y roba 1 con 2 Artefactos
  {
    const h = buildTestHarness({ difficulty: 'hard', p1Res: ['kaira', 'nyra', 'astra'], bothAI: true });
    const [p0, p1] = h.state.players;
    const attacker = p0.team[0]; // atk 3 + 5 = 8
    attacker.atkTurn = 5;
    const defender = p1.team[0]; // kaira (def 3 + 1 arnes = 4)
    defender.int = 4; // daño 4 >= 4 (letal)
    defender.artifacts.push(
      { uid: h.uid(), cardId: 'arnes', used: false },
      { uid: h.uid(), cardId: 'visor', used: false }
    );
    p1.hand.push({ uid: h.uid(), cardId: 'escudo-ultima' });
    p1.deck.push({ uid: h.uid(), cardId: 'fuego' });
    p1.reserve = Array.from({ length: 3 }, () => ({ uid: h.uid(), cardId: 'visor' }));

    await h.combat.resolveAttackTarget(p0, attacker, defender, {});
    assert.equal(defender.int, 4, 'Escudo de Última Instancia debe prevenir los 4 puntos de daño.');
    assert.equal(p1.hand.length, 1, 'Con 2 Artefactos, Escudo de Última Instancia debe robar 1 carta.');
  }

  // 4. IA Ethari usa Barrera de Convergencia (+3 DEF) y Desfase de Realidad
  {
    const h = buildTestHarness({ p1DeckId: 'ethari', p1Res: ['ilyrion', 'aethlysiel', 'vaelthara'], difficulty: 'hard', bothAI: true });
    const [p0, p1] = h.state.players;
    const attacker = p0.team[0]; // astra atk 3 + 3 = 6
    attacker.atkTurn = 3;
    const defender = p1.team[0]; // ilyrion def 3, int 3 -> daño 3 (letal)
    defender.int = 3;
    p1.hand.push({ uid: h.uid(), cardId: 'barrera-convergencia' });
    p1.exhausted.push({ uid: h.uid(), cardId: 'sello-desfase' }, { uid: h.uid(), cardId: 'sello-desfase' }); // coste barrera baja a 1
    p1.reserve.push({ uid: h.uid(), cardId: 'sello-desfase' });

    await h.combat.resolveAttackTarget(p0, attacker, defender, {});
    assert.equal(defender.int, 3, 'Barrera de Convergencia (+3 DEF) debe evitar daño letal.');
    assert.equal(p1.hand.length, 0, 'Barrera de Convergencia debe haberse jugado.');
  }
  {
    const h = buildTestHarness({ p1DeckId: 'ethari', p1Res: ['ilyrion', 'aethlysiel', 'vaelthara'], difficulty: 'hard', bothAI: true });
    const [p0, p1] = h.state.players;
    const attacker = p0.team[0]; // astra atk 3 + 2 = 5
    attacker.atkTurn = 2;
    const defender = p1.team[0]; // ilyrion def 3 -> daño 2
    p1.hand.push({ uid: h.uid(), cardId: 'desfase-realidad' });
    p1.reserve.push({ uid: h.uid(), cardId: 'sello-desfase' }, { uid: h.uid(), cardId: 'sello-desfase' });

    await h.combat.resolveAttackTarget(p0, attacker, defender, {});
    assert.equal(attacker.desfase, true, 'Desfase de Realidad debe aplicar Desfase al atacante.');
    assert.equal(defender.int, defender.template.maxInt - 1, 'Desfase de Realidad (+1 DEF) debe reducir el daño de 2 a 1.');
  }

  // 5. Reserva de Ether en aiPreparationBudget en hard y pasividad en easy
  {
    const hHard = buildTestHarness({ difficulty: 'hard' });
    const aiHard = hHard.state.players[1];
    aiHard.reserve = Array.from({ length: 4 }, () => ({ uid: hHard.uid(), cardId: 'visor' }));
    aiHard.team[1].artifacts.push({ uid: hHard.uid(), cardId: 'visor', used: false }); // nyra equipada
    aiHard.hand.push({ uid: hHard.uid(), cardId: 'interferencia' });
    assert.equal(hHard.ai.aiPreparationBudget(aiHard), 2, 'Con Interferencia y aliado equipado, hard debe reservar 2 Ether.');

    aiHard.hand = [{ uid: hHard.uid(), cardId: 'cobertura' }];
    aiHard.team = [aiHard.team[1]]; // sin darek ni escudo-cinetico
    assert.equal(hHard.ai.aiPreparationBudget(aiHard), 3, 'Con Cobertura Reactiva en mano, hard debe reservar 1 Ether.');

    const hEasy = buildTestHarness({ difficulty: 'easy', p1Res: ['kaira', 'nyra', 'astra'], bothAI: true });
    const [p0e, p1e] = hEasy.state.players;
    const attE = p0e.team[0]; // atk 3 + 2 = 5
    attE.atkTurn = 2;
    const defE = p1e.team[0]; // kaira def 3 + 1 = 4, int 1 (letal)
    defE.int = 1;
    defE.artifacts.push({ uid: hEasy.uid(), cardId: 'propulsor', used: false });
    p1e.hand.push({ uid: hEasy.uid(), cardId: 'propulsor' }, { uid: hEasy.uid(), cardId: 'cobertura' }, { uid: hEasy.uid(), cardId: 'escudo-ultima' });
    p1e.reserve = Array.from({ length: 4 }, () => ({ uid: hEasy.uid(), cardId: 'visor' }));

    await hEasy.combat.resolveAttackTarget(p0e, attE, defE, {});
    assert.equal(defE.int, 0, 'En dificultad easy, la IA no debe gastar Propulsor/Cobertura/Escudo de Última Instancia.');
    assert.equal(p1e.hand.length, 3, 'En dificultad easy, los protocolos defensivos avanzados permanecen en mano.');
  }

  // 6. Aethyr redirige ataque en ventana preparing cuando Humano ataca a IA Ethari
  {
    const h = buildTestHarness({ p1DeckId: 'ethari', p1Res: ['ilyrion', 'aethyr', 'aethlysiel'], difficulty: 'hard', bothAI: false });
    const [p0, p1] = h.state.players;
    const attacker = p0.team[0]; // astra atk 3 + 2 = 5
    attacker.atkTurn = 2;
    const ilyrion = p1.team[0]; // def 3 -> 2 daño
    const aethyr = p1.team[1]; // def 4 -> 1 daño (< 2)
    aethyr.artifacts.push({ uid: h.uid(), cardId: 'egida-vaelica', used: false }); // +3 def -> def 7 (0 daño)
    p1.reserve.push({ uid: h.uid(), cardId: 'sello-desfase' });

    const pendingPromise = h.combat.resolveAttackTarget(p0, attacker, ilyrion, {});
    for (let i = 0; i < 6 && (!h.getResolver() || h.state.response?.preparing); i++) {
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(h.state.response?.preparing, false, 'La bandera preparing debe desactivarse tras aiDefense.');
    assert.equal(h.state.response?.defender?.resonant, aethyr, 'Aethyr debe redirigir el ataque hacia sí mismo.');
    assert.equal(aethyr.abilityUsed, true, 'Aethyr debe marcar su habilidad como usada.');
    assert.equal(typeof h.getResolver(), 'function', 'Debe quedar listo responseResolver para completar el combate.');
    await h.combat.resolveCombat(attacker, h.state.response.defender.resonant);
    h.getResolver()();
    await pendingPromise;
    assert.equal(aethyr.int, aethyr.template.maxInt, 'Con Égida Vaelica, Aethyr no recibe daño al interceptar.');
  }

  // 7. IA Ethari usa Agotamiento por Desfase (-2 ATK) ante atacante con Desfase y equipamiento por rol
  {
    const h = buildTestHarness({ p1DeckId: 'ethari', p1Res: ['ilyrion', 'aethlysiel', 'vaelthara'], difficulty: 'hard', bothAI: true });
    const [p0, p1] = h.state.players;
    const attacker = p0.team[0]; // astra atk 3 + 2 = 5
    attacker.atkTurn = 2;
    attacker.desfase = true;
    const defender = p1.team[0]; // ilyrion def 3, int 2 -> 2 daño (letal)
    defender.int = 2;
    p1.hand.push({ uid: h.uid(), cardId: 'agotamiento-desfase' });
    p1.reserve.push({ uid: h.uid(), cardId: 'sello-desfase' }, { uid: h.uid(), cardId: 'sello-desfase' });

    await h.combat.resolveAttackTarget(p0, attacker, defender, {});
    assert.equal(defender.int, 2, 'Agotamiento por Desfase (-2 ATK) debe evitar daño letal.');
    assert.equal(p1.hand.length, 0, 'Agotamiento por Desfase debe haberse consumido.');
  }
  {
    const h = buildTestHarness({ p1DeckId: 'ethari', p1Res: ['aethyr', 'aethlysiel', 'vaelthara'], difficulty: 'hard' });
    const aiP = h.state.players[1];
    aiP.reserve = Array.from({ length: 4 }, () => ({ uid: h.uid(), cardId: 'sello-desfase' }));
    aiP.hand = [{ uid: h.uid(), cardId: 'martillo-ethari' }];
    const pickWeapon = h.ai.chooseAIEquipment(aiP, 4);
    assert.equal(pickWeapon?.target.template.id, 'vaelthara', 'El arma ofensiva debe equiparse en Vaelthara antes que en Aethyr.');

    aiP.hand = [{ uid: h.uid(), cardId: 'egida-vaelica' }];
    const pickArmor = h.ai.chooseAIEquipment(aiP, 4);
    assert.equal(pickArmor?.target.template.id, 'aethyr', 'El escudo defensivo debe equiparse en Aethyr antes que en Vaelthara.');
  }

  // 8. Ajuste fino de dificultad normal: no se estampa por rebote, no gasta defensa sin daño, reserva 1 Ether solo con >=3
  {
    const hNorm = buildTestHarness({ p0DeckId: 'humanos', p1DeckId: 'ethari', p0Res: ['darek', 'astra', 'kaira'], p1Res: ['aethyr', 'aethlysiel', 'vaelthara'], difficulty: 'normal', bothAI: true });
    const [p0n, p1n] = hNorm.state.players;
    // Ningún atacante supera 0 de puntaje contra Darek DEF 4 (Aethyr 1, Aethlysiel 2, Vaelthara 3) si solo Darek puede defender
    p0n.team[1].dead = true;
    p0n.team[2].dead = true;
    assert.equal(hNorm.ai.nextAIAttacker(p1n, new Set()), undefined, 'En normal, la IA no debe atacar si todos los objetivos dan rebote o empate (score <= 0).');

    p1n.team[2].atkTurn = 2; // Vaelthara sube a ATK 5 > Darek DEF 4
    const picked = hNorm.ai.nextAIAttacker(p1n, new Set());
    assert.equal(picked?.template.id, 'vaelthara', 'En normal, la IA debe seleccionar al atacante con daño positivo.');
  }
  {
    const hNormDef = buildTestHarness({ p0DeckId: 'humanos', p1DeckId: 'humanos', p0Res: ['darek', 'astra', 'kaira'], p1Res: ['darek', 'kaira', 'nyra'], difficulty: 'normal', bothAI: true });
    const [p0d, p1d] = hNormDef.state.players;
    const att = p0d.team[0]; // Darek ATK 2
    const def = p1d.team[1]; // Kaira DEF 3 => incomingDamage() === 0
    def.artifacts.push({ uid: hNormDef.uid(), cardId: 'escudo-cinetico', used: false });
    p1d.reserve = [{ uid: hNormDef.uid(), cardId: 'visor' }, { uid: hNormDef.uid(), cardId: 'visor' }];
    await hNormDef.combat.resolveAttackTarget(p0d, att, def, {});
    assert.equal(p1d.team[0].abilityUsed, false, 'En normal, Darek no debe gastar su habilidad si incomingDamage === 0.');
    assert.equal(def.artifacts[0].used, false, 'En normal, Escudo Cinético no debe gastarse si incomingDamage === 0.');
    assert.equal(p1d.reserve.length, 2, 'En normal, el Ether queda intacto cuando no hay daño entrante.');
  }
  {
    const hNormBudget = buildTestHarness({ difficulty: 'normal' });
    const aiN = hNormBudget.state.players[1];
    aiN.hand = [{ uid: hNormBudget.uid(), cardId: 'cobertura' }];
    aiN.team = [aiN.team[1]]; // sin Darek ni escudo-cinetico
    aiN.reserve = Array.from({ length: 2 }, () => ({ uid: hNormBudget.uid(), cardId: 'visor' }));
    assert.equal(hNormBudget.ai.aiPreparationBudget(aiN), 2, 'En normal con 2 Ether, no debe reservar Ether.');
    aiN.reserve.push({ uid: hNormBudget.uid(), cardId: 'visor' });
    assert.equal(hNormBudget.ai.aiPreparationBudget(aiN), 2, 'En normal con 3 Ether y Cobertura Reactiva, debe reservar 1 Ether.');
  }

  console.log('Pruebas unitarias de IA reactiva y presupuesto defensivo superadas.');
}

async function testSimulatorIntegration() {
  const summary = await runSimulation({ matches: 20, difficulty: 'hard', seed: 42 });
  assert.equal(summary.total, 20);
  assert.equal(summary.humanosWins + summary.ethariWins + summary.timeouts, 20);
  assert.equal(summary.timeouts, 0, 'Ninguna partida debe quedar colgada por límite de turnos.');
  assert.equal(summary.reasons.defeat + summary.reasons.deckout, 20);
  assert(summary.avgTurns > 0, 'La duración media en turnos debe ser positiva.');
  assert(summary.topCards.length > 0, 'Debe registrarse el uso de cartas.');
  assert(summary.reactiveResponses.length > 0, 'Deben registrarse activaciones defensivas reactivas.');
  console.log(`Integración del simulador verificada (20 partidas en seed 42): Humanos ${summary.humanosWins} / Ethari ${summary.ethariWins}, media ${summary.avgTurns} turnos.`);
}

(async () => {
  await testReactiveDefenses();
  await testSimulatorIntegration();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
