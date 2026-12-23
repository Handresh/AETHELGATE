'use strict';

const assert = require('node:assert/strict');
const createCombat = require('./src/engine/combat.js');
const createEthari = require('./src/factions/ethari.js');

let prompt;
const trace = [];
const cardNames = { top: 'Carta superior', second: 'Segunda carta', third: 'Tercera carta' };
const context = {
  state: { players: [], response: null },
  BANNER: { id: 'banner-test' },
  combatRef: resonant => resonant.template.id,
  cardTemplate: id => ({ id, name: cardNames[id] || id, kind: 'protocol', cost: id === 'top' ? 1 : 2 }),
  ethari: {
    canAttack: () => true,
    payAction: () => true,
    targeted: async () => true
  },
  alive: player => player.team.filter(resonant => !resonant.dead),
  addCombatFX: () => {},
  render: () => {},
  addLog: message => trace.push('log:' + message),
  ask: (title, options, callback, sourceId) => { prompt = { title, options, callback, sourceId }; },
  showResonantAbility: async () => true,
  showArtifactAbility: async (_player, _resonant, artifact) => { trace.push('ability:' + artifact.cardId); return true; },
  availableEther: () => 3,
  payThenPlay: async (_player, _cost, deploy, resolve) => { trace.push('effect:start'); deploy(); trace.push('effect:paid'); resolve(); trace.push('effect:complete'); return true; },
  chooseResonant: () => {},
  findAITarget: () => null
};
const combatTest = createCombat(context);

function makeResonant(id, artifacts = []) {
  return {
    template: { id, name: id, atk: 3, def: 3 },
    artifacts,
    atkCombat: 0,
    defCombat: 0,
    attackCount: 0,
    attacked: false,
    defendedCount: 0,
    abilityUsed: false
  };
}

async function checkVisorGuanteletesOrder() {
  trace.length = 0;
  const attacker = makeResonant('attacker', [
    { uid: 'glove-1', cardId: 'guanteletes' },
    { uid: 'visor-1', cardId: 'visor' }
  ]);
  const defender = makeResonant('defender');
  const player = { team: [attacker], deck: ['top', 'second', 'third'].map((cardId, i) => ({ uid: 'deck-' + i, cardId })), discard: [], attacksDeclared: 0, banner: null, isAI: false };
  const opponent = { team: [defender], isAI: true };
  context.state.players = [player, opponent];
  context.state.response = null;

  combatTest.declareAttacker(player, attacker);
  assert.match(prompt.title, /Guanteletes/);
  await prompt.callback(1);
  assert.equal(prompt.title, 'Visor Térmico: Segunda carta', 'El Visor debe mostrar la carta que queda tras resolver primero Guanteletes.');
  await prompt.callback(1);
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.deepEqual(player.discard.map(card => card.cardId), ['top'], 'Guanteletes debe descartar la carta superior seleccionada primero.');
  assert.deepEqual(player.deck.map(card => card.cardId), ['third', 'second'], 'El Visor debe enviar al fondo la carta exacta que mostró al jugador.');
  assert(trace.indexOf('effect:complete') < trace.indexOf('ability:visor'), 'Los efectos deben resolverse en orden y sin ejecutarse en paralelo.');
}

async function checkRedirectClearsFormerDefender() {
  const oldDefender = makeResonant('old-defender');
  const newDefender = makeResonant('aethyr');
  oldDefender.defendedCount = 1;
  oldDefender.atkCombat = 2;
  oldDefender.defCombat = 3;
  const player = { team: [oldDefender, newDefender] };
  const opponent = { team: [] };
  context.state.players = [player, opponent];
  context.state.response = {
    type: 'attack',
    cancelled: false,
    attacker: { owner: opponent, resonant: makeResonant('attacker') },
    defender: { owner: player, resonant: oldDefender },
    preventRemaining: 2,
    nyraPenalty: true
  };

  await combatTest.redirectAttack(newDefender);
  assert.equal(context.state.response.defender.resonant, newDefender);
  assert.equal(oldDefender.atkCombat, 0, 'El antiguo defensor ya no conserva ATK temporal del combate.');
  assert.equal(oldDefender.defCombat, 0, 'El antiguo defensor ya no conserva DEF temporal del combate.');
  assert.equal(newDefender.defCombat, -1, 'La penalización de Nyra se transfiere al nuevo defensor.');
  assert.equal(oldDefender.defendedCount, 0);
  assert.equal(newDefender.defendedCount, 1);
  assert.equal(context.state.response.preventRemaining, 0);
}

async function checkDrkonicBattleArtifacts() {
  for (const id of ['dagas-dobles', 'lanza-llameante', 'gran-martillo-de-guerra']) {
    const attacker = makeResonant('attacker', [{ cardId: id }]);
    attacker.template.atk = 6;
    const defender = { ...makeResonant('defender'), int: 15 };
    const state = { screen: 'game', turnNumber: 4, players: [{ team: [attacker] }, { team: [defender] }] };
    const combat = createCombat({
      state, ethari: { damage: async (_, damage) => damage, endCombat: () => {} },
      applyDamage: (target, damage) => { target.int -= damage; }
    });
    const expected = id === 'dagas-dobles' ? { bleedCounters: 1 } :
      id === 'lanza-llameante' ? { burnCounters: 1 } : { stunnedUntil: 5 };
    await combat.resolveCombat(attacker, defender);
    for (const [key, value] of Object.entries(expected)) assert.equal(defender[key], value, id);
    assert.equal(attacker.artifacts[0].drkonicUsedTurn, 4);
    await combat.resolveCombat(attacker, defender);
    for (const [key, value] of Object.entries(expected)) assert.equal(defender[key], value, 'Una vez por turno');
    assert.equal(defender.int, 9);
  }
}

async function checkHeavySwordAwaitsCombat() {
  const sword = { uid:'sword', cardId:'espada-pesada' };
  const attacker = makeResonant('attacker', [sword]);
  const defender = { ...makeResonant('defender'), desfase:true, int:8 };
  const player = { isAI:true, team:[attacker], discard:[{uid:'fuel',cardId:'top'}], removed:[], deck:[], attacksDeclared:0 };
  const opponent = { isAI:false, team:[defender] };
  const state = { screen:'game', turnNumber:2, players:[player,opponent] };
  let pass;
  const combat = createCombat({
    ...context, state, atkNow: r => r.template.atk + r.atkCombat, defNow: r => r.template.def,
    findAITarget: () => defender,
    setResponseResolver: callback => { pass = callback; }
  });
  let attackComplete = false;
  const attack = combat.declareAttacker(player, attacker).then(() => { attackComplete = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sword.used, true);
  assert.equal(typeof pass, 'function');
  assert.equal(attackComplete, false, 'La IA espera el combate después de activar Espada Pesada');
  pass();
  await attack;
  assert.equal(attackComplete, true);
}

function checkFrostExpiry(){
  const target = makeResonant('target');
  const state = { turnNumber: 4, players: [{ team: [target] }] };
  const combat = createCombat({ state });
  combat.addFrostCounter(target, 2);
  assert.deepEqual(target.frostExpiresOn, [5, 5]);
  assert.equal(combat.clearEndTurnFrost(), 0);
  state.turnNumber = 5;
  combat.addFrostCounter(target, 3);
  assert.deepEqual(target.frostExpiresOn, [5, 5, 6], 'El tope de 3 no renueva los contadores anteriores');
  assert.equal(combat.clearEndTurnFrost(), 2);
  assert.equal(combat.frostCount(target), 1);
  assert.equal(combat.isFrozen(target), true);
  state.turnNumber = 6;
  assert.equal(combat.clearEndTurnFrost(), 1);
  assert.equal(combat.isFrozen(target), false);
  combat.addFrostCounter(target, 3);
  assert.equal(combat.dispelFrost(), 3, 'Una habilidad puede disiparlos antes del vencimiento');
  assert.deepEqual(target.frostExpiresOn, []);
  target.frostCounters = 1;
  assert.equal(combat.clearEndTurnFrost(), 1, 'Un guardado anterior conserva la caducidad anterior');
}

async function checkQuickCombatDuration() {
  const attacker = makeResonant('attacker');
  const defender = makeResonant('defender');
  const state = {screen:'game',turnNumber:2,players:[{team:[attacker]},{team:[defender]}]};
  const ethari = createEthari({state:()=>state});
  const log = [];
  const combat = createCombat({state,ethari,addLog:message=>log.push(message)});
  attacker.atkUntilCombatEnds = -1;
  defender.defUntilCombatEnds = -1;
  state.turnNumber++;
  ethari.resetTurn();
  assert.equal(attacker.atkUntilCombatEnds,-1);
  assert.equal(defender.defUntilCombatEnds,-1);

  state.response = {cancelled:true};
  await combat.resolveCombat(attacker,defender);
  assert.equal(attacker.atkUntilCombatEnds,-1);
  assert.equal(defender.defUntilCombatEnds,-1);

  state.response = {cancelled:false};
  await combat.resolveCombat(attacker,defender);
  assert(log.includes('Combate: ATK 2 y DEF 2; no hay daño.'));
  assert.equal(attacker.atkUntilCombatEnds,0);
  assert.equal(defender.defUntilCombatEnds,0);
}

async function checkEtherOverloadBurn() {
  for (const prevented of [false, true]) {
    const attacker = {...makeResonant('attacker'), atkUntilCombatEnds:2, overloadBurn:1};
    const defender = {...makeResonant('defender'), int:8};
    const state = {
      screen:'game', turnNumber:4, players:[{team:[attacker]},{team:[defender]}],
      response:{preventRemaining:prevented?2:0}
    };
    const combat = createCombat({
      state, ethari:{damage:async (_r,n)=>n,endCombat:()=>{}},
      applyDamage:(target,amount)=>{target.int-=amount;}
    });
    await combat.resolveCombat(attacker,defender);
    assert.equal(defender.int,prevented?8:6);
    assert.equal(defender.burnCounters||0,prevented?0:1);
    assert.equal(attacker.atkUntilCombatEnds,0);
    assert.equal(attacker.overloadBurn,0);
  }
}

(async () => {
  checkFrostExpiry();
  await checkQuickCombatDuration();
  await checkEtherOverloadBurn();
  await checkVisorGuanteletesOrder();
  await checkRedirectClearsFormerDefender();
  await checkDrkonicBattleArtifacts();
  await checkHeavySwordAwaitsCombat();
  console.log('Combate verificado: Visor Térmico muestra y mueve la carta correcta tras Guanteletes; la redirección limpia los bonos del defensor anterior y transfiere la penalización de Nyra.');
})().catch(error => { console.error(error); process.exitCode = 1; });
