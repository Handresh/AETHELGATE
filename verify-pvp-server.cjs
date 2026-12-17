'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { mock } = require('node:test');
const { createPvpRoomManager } = require('./pvp-rooms.cjs');

const PORT = 18765;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}/ws`;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function makePvpDuel(manager) {
  const makeSeat = () => {
    const socket = new EventEmitter();
    const messages = [];
    socket.isOpen = () => true;
    socket.sendJson = message => messages.push(message);
    manager.handleConnection(socket);
    const send = message => socket.emit('message', JSON.stringify(message));
    return { messages, send, action: (type, extra = {}) => send({ type: 'MATCH_ACTION', action: { type, ...extra } }) };
  };
  const player = makeSeat(), rival = makeSeat();
  const loadout = { deckId: 'humanos', team: ['astra', 'darek', 'nyra'], banner: 'doctrina' };
  player.send({ type: 'CREATE_ROOM', ...loadout });
  const { code } = player.messages.find(message => message.type === 'ROOM_CREATED');
  rival.send({ type: 'JOIN_ROOM', code, ...loadout });
  player.action('RPS_MOVE', { move: 'Piedra' });
  rival.action('RPS_MOVE', { move: 'Tijeras' });
  player.action('CHOOSE_FIRST_PLAYER', { choice: 'start' });
  player.action('CONFIRM_MULLIGAN');
  rival.action('CONFIRM_MULLIGAN');
  const room = manager.rooms.get(code);
  const [caster, opponent] = room.state.players;
  player.action('NEXT_PHASE');
  return { room, player, rival, caster, opponent };
}

function verifyQuickInitiative() {
  mock.timers.enable({ apis: ['setTimeout'] });
  const manager = createPvpRoomManager();
  try {
    const {room, player, rival, caster, opponent}=makePvpDuel(manager);
    caster.reserve.push(...caster.deck.splice(0,4));
    caster.hand=[{uid:'barrier',cardId:'barrera-convergencia'},{uid:'phase-defense',cardId:'defensa-desfasada'}];
    room.state.phase='inicio';
    player.action('PLAY_CARD',{uid:'barrier'});
    assert.equal(caster.hand.length,2,'La fase de Inicio está reservada al Ether.');
    room.state.phase='preparacion';
    opponent.hand=[{uid:'rival-barrier',cardId:'barrera-convergencia'}];
    rival.action('PLAY_CARD',{uid:'rival-barrier'});
    assert.equal(rival.messages.at(-1).code,'NOT_YOUR_TURN');
    player.action('PLAY_CARD',{uid:'barrier'});
    assert.equal(caster.team[0].defUntilCombatEnds,3);
    assert.equal(caster.reserve.length,1);
    assert.equal(caster.discard.at(-1).uid,'barrier');

    player.action('PLAY_CARD',{uid:'phase-defense'});
    assert.equal(caster.reserve.length,1,'Un Protocolo sin objetivo no cobra Ether');
    opponent.team[0].desfase=true;
    player.action('PLAY_CARD',{uid:'phase-defense'});
    player.action('CHOOSE_TARGET',{side:1,resonantId:opponent.team[0].template.id});
    assert.equal(opponent.team[0].defUntilCombatEnds,-2);
    assert.equal(caster.discard.at(-1).uid,'phase-defense');
    assert.equal(room.state.response,null);
    player.action('NEXT_PHASE');
    player.action('NEXT_PHASE');
    assert.equal(room.state.turnNumber,2);
    assert.equal(caster.team[0].defUntilCombatEnds,3);
    assert.equal(opponent.team[0].defUntilCombatEnds,-2);
  } finally {
    manager.dispose();
    mock.timers.reset();
  }
}

function verifySabotage() {
  mock.timers.enable({ apis: ['setTimeout'] });
  const manager = createPvpRoomManager();
  try {
    const makeDuel = cardIds => {
      const duel = makePvpDuel(manager);
      const { caster, opponent } = duel;
      caster.reserve.push(...caster.deck.splice(0, 2));
      caster.hand = [{ uid: 'sabotage', cardId: 'sabotaje' }];
      opponent.deck = cardIds.map((cardId, index) => ({ uid: `rival-${index}`, cardId }));
      return duel;
    };
    const deckUids = opponent => opponent.deck.map(card => card.uid);

    const duel = makeDuel(['dron', 'fuego', 'rifle', 'dron', 'karambit']);
    const { player, rival, caster, opponent } = duel;
    player.action('PLAY_CARD', { uid: 'sabotage' });
    const prompt = player.messages.at(-1).prompt;
    assert.equal(prompt.sourceId, 'sabotaje');
    assert.deepEqual(prompt.options.map(option => option.cardId), ['dron', 'karambit']);
    assert.equal(rival.messages.at(-1).prompt, null);
    assert.equal(caster.reserve.length, 0);
    assert.equal(caster.exhausted.length, 2);
    assert.equal(caster.team[0].channel.uid, 'sabotage');
    assert.deepEqual(opponent.discard, []);

    const random = mock.method(crypto, 'randomInt', () => 0);
    try {
      player.action('CHOOSE_MODAL_OPTION', { optionIndex: 1 });
      assert.equal(player.messages.at(-1).prompt, null);
      assert.deepEqual(opponent.discard.map(card => card.uid), ['rival-4']);
      assert.deepEqual(deckUids(opponent), ['rival-1', 'rival-2', 'rival-3', 'rival-0']);
      assert.equal(caster.team[0].channel, null);
      assert.deepEqual(caster.discard.map(card => card.uid), ['sabotage']);
      assert.equal(random.mock.callCount(), 3);
    } finally {
      random.mock.restore();
    }

    const emptySearch = makeDuel(['rifle', 'fuego']);
    const emptyRandom = mock.method(crypto, 'randomInt', () => 0);
    try {
      emptySearch.player.action('PLAY_CARD', { uid: 'sabotage' });
      assert.equal(emptySearch.player.messages.at(-1).prompt, null);
      assert.deepEqual(emptySearch.opponent.discard, []);
      assert.deepEqual(deckUids(emptySearch.opponent), ['rival-1', 'rival-0']);
      assert.equal(emptySearch.caster.team[0].channel, null);
      assert.equal(emptySearch.caster.discard[0].uid, 'sabotage');
      assert.equal(emptyRandom.mock.callCount(), 1);
    } finally {
      emptyRandom.mock.restore();
    }

    const timed = makeDuel(['dron', 'fuego', 'rifle']);
    timed.player.action('PLAY_CARD', { uid: 'sabotage' });
    mock.timers.tick(manager.TURN_TIMEOUT_MS);
    assert.equal(timed.room.state.activeIndex, 1);
    assert.equal(timed.room.pendingPrompt, null);
    assert.equal(timed.opponent.discard[0].cardId, 'dron');
    assert.equal(timed.caster.team[0].channel, null);
    assert.equal(timed.caster.discard[0].uid, 'sabotage');
    console.log('Sabotaje PvP verificado: selección privada, coste, descarte, barajado, búsqueda vacía y tiempo agotado.');
  } finally {
    manager.dispose();
    mock.timers.reset();
  }
}

function verifyPvpEquipment() {
  const manager = createPvpRoomManager();
  try {
    const { player, rival, caster } = makePvpDuel(manager);
    const host = caster.team[0];
    const equipment = () => host.artifacts.map(card => card.cardId);
    const discarded = () => caster.discard.map(card => card.cardId);
    caster.reserve.push(...caster.deck.splice(0, 10));
    caster.hand = ['rifle', 'arnes', 'karambit', 'propulsor', 'dron'].map(cardId => ({ uid: cardId, cardId }));
    host.artifacts = [{ uid: 'old-drone', cardId: 'dron', used: true }];

    function chooseHost(cardId) {
      player.action('PLAY_CARD', { uid: cardId });
      assert.equal(player.messages.at(-1).prompt.kind, 'target');
      player.action('CHOOSE_TARGET', { side: 0, resonantId: host.template.id });
      return player.messages.at(-1).prompt;
    }

    assert.equal(chooseHost('rifle'), null);
    assert.deepEqual(equipment(), ['rifle']);
    assert.deepEqual(caster.discard, [{ uid: 'old-drone', cardId: 'dron' }]);
    assert.equal(caster.exhausted.length, 3);
    assert.equal(rival.messages.at(-1).state.players[0].team[0].artifacts[0].cardId, 'rifle');

    const expansion = chooseHost('arnes');
    assert.equal(expansion.sourceId, 'arnes');
    assert.equal(expansion.options[0].label, 'Usar el espacio disponible');
    assert.equal(expansion.options[1].cardId, 'rifle');
    assert.equal(rival.messages.at(-1).prompt, null);
    assert.equal(caster.exhausted.length, 3);
    player.action('CHOOSE_MODAL_OPTION', { optionIndex: 0 });
    assert.deepEqual(equipment(), ['rifle', 'arnes']);
    assert.deepEqual(discarded(), ['dron']);

    assert.equal(chooseHost('karambit'), null);
    assert.deepEqual(equipment(), ['arnes', 'karambit']);
    assert.deepEqual(discarded(), ['dron', 'rifle']);

    const replacement = chooseHost('propulsor');
    assert.deepEqual(replacement.options.map(option => option.cardId), ['arnes', 'karambit']);
    player.action('CHOOSE_MODAL_OPTION', { optionIndex: 1 });
    assert.deepEqual(equipment(), ['arnes', 'propulsor']);
    assert.deepEqual(discarded(), ['dron', 'rifle', 'karambit']);

    const doubleExpansion = chooseHost('dron');
    assert.deepEqual(doubleExpansion.options.map(option => option.cardId), ['arnes', 'propulsor']);
    player.action('CHOOSE_MODAL_OPTION', { optionIndex: 0 });
    assert.deepEqual(equipment(), ['propulsor', 'dron']);
    assert.deepEqual(discarded(), ['dron', 'rifle', 'karambit', 'arnes']);
    assert.equal(caster.hand.length, 0);
    assert.equal(caster.exhausted.length, 9);
    console.log('Equipamiento PvP verificado: reemplazo, ranura adicional, elección y límite de dos Artefactos.');
  } finally {
    manager.dispose();
  }
}

async function verifyPvpResponsePriority() {
  mock.timers.enable({ apis: ['setTimeout'] });
  const manager = createPvpRoomManager();
  try {
    const { room, player: defender, rival: attacker, caster, opponent } = makePvpDuel(manager);
    defender.action('NEXT_PHASE');
    defender.action('NEXT_PHASE');
    attacker.action('NEXT_PHASE');
    attacker.action('NEXT_PHASE');
    caster.reserve.push(...caster.deck.splice(0, 1));
    opponent.reserve.push(...opponent.deck.splice(0, 2));
    caster.hand.push({ uid: 'coverage-test', cardId: 'cobertura' });
    opponent.hand.push({ uid: 'seal-test', cardId: 'sello-desfase' }, { uid: 'seal-timeout', cardId: 'sello-desfase' });

    function declareAttack(resonantId, defenderId) {
      attacker.action('DECLARE_ATTACK', { resonantId });
      attacker.action('CHOOSE_TARGET', { side: 0, resonantId: defenderId });
      assert.equal(room.state.response.prioritySeat, 0);
    }

    declareAttack('astra', 'nyra');
    const attack = room.state.response;
    const defenderIntegrity = attack.defender.resonant.int;
    attacker.action('PLAY_CARD', { uid: 'seal-test' });
    assert.equal(attacker.messages.at(-1).code, 'NOT_RESPONSE_PRIORITY');
    defender.action('PASS_RESPONSE');
    assert.equal(attack.prioritySeat, 1);
    assert.equal(attack.defender.resonant.int, defenderIntegrity);
    defender.action('PASS_RESPONSE');
    assert.equal(defender.messages.at(-1).code, 'NOT_RESPONSE_PRIORITY');

    attacker.action('PLAY_CARD', { uid: 'seal-test' });
    assert.equal(attacker.messages.at(-1).prompt.kind, 'target');
    attacker.action('CHOOSE_TARGET', { side: 0, resonantId: 'nyra' });
    assert.equal(attack.prioritySeat, 0);
    assert.equal(attack.defender.resonant.desfase, false);
    defender.action('PLAY_CARD', { uid: 'coverage-test' });
    assert.equal(attack.prioritySeat, 1);
    assert.equal(attack.defender.resonant.defCombat, 0);
    assert.equal(caster.team[0].channel.uid, 'coverage-test');
    assert.equal(opponent.team[0].channel.uid, 'seal-test');
    attacker.action('PASS_RESPONSE');
    assert.equal(room.state.response, attack);
    assert.equal(attack.prioritySeat, 0);
    defender.action('PASS_RESPONSE');
    await new Promise(setImmediate);
    assert.equal(room.state.response, null);
    assert.equal(attack.defender.resonant.desfase, true);
    assert.equal(caster.team[0].channel, null);
    assert.equal(opponent.team[0].channel, null);
    assert.ok(caster.discard.some(card => card.uid === 'coverage-test'));
    assert.ok(opponent.discard.some(card => card.uid === 'seal-test'));
    for (const client of [attacker, defender]) {
      const events = client.messages.filter(m => m.resolvedChain);
      assert.equal(events.length, 1);
      assert.deepEqual(events[0].resolvedChain, [
        {type:'protocol',cardId:'cobertura',cancelled:false},
        {type:'protocol',cardId:'sello-desfase',cancelled:false},
        {type:'attack',cardId:'astra',cancelled:false}
      ]);
    }
    const effects = room.state.logs.map(log => log.message);
    const sealIndex = effects.findIndex(message => message.includes('entra en Desfase'));
    const coverageIndex = effects.findIndex(message => message.includes('obtiene DEF adicional'));
    assert.ok(sealIndex >= 0 && coverageIndex > sealIndex, 'Cobertura resuelve antes que Sello en la cadena LIFO.');

    declareAttack('darek', 'nyra');
    mock.timers.tick(manager.RESPONSE_TIMEOUT_MS);
    assert.equal(room.state.response.prioritySeat, 1, 'El primer vencimiento cede la prioridad.');
    attacker.action('PLAY_CARD', { uid: 'seal-timeout' });
    assert.equal(attacker.messages.at(-1).prompt.kind, 'target');
    mock.timers.tick(manager.RESPONSE_TIMEOUT_MS);
    await new Promise(setImmediate);
    assert.equal(room.state.response, null, 'Dos pases por vencimiento cierran la ventana.');
    assert.equal(room.pendingPrompt, null);
    assert.ok(opponent.hand.some(card => card.uid === 'seal-timeout'), 'Una respuesta sin objetivo confirmado conserva carta y Ether.');
    assert.equal(opponent.exhausted.length, 1);
    console.log('Prioridad PvP verificada: orden, dos pases, reinicio al responder, cadena LIFO y tiempo agotado.');
  } finally {
    manager.dispose();
    mock.timers.reset();
  }
}

class TestWsClient {
  constructor(url) {
    this.url = url;
    this.queue = [];
    this.waiters = [];
    this.ws = null;
    this.closed = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.onopen = () => resolve(this);
      ws.onerror = err => reject(new Error(err?.message || 'Error WebSocket'));
      ws.onclose = () => { this.closed = true; };
      ws.onmessage = event => {
        let msg = null;
        try { msg = JSON.parse(event.data); } catch { return; }
        for (let i = 0; i < this.waiters.length; i++) {
          const w = this.waiters[i];
          if (w.pred(msg)) {
            this.waiters.splice(i, 1);
            clearTimeout(w.timer);
            w.resolve(msg);
            return;
          }
        }
        this.queue.push(msg);
      };
    });
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  next(pred, label = 'mensaje WebSocket', timeoutMs = 8000) {
    for (let i = 0; i < this.queue.length; i++) {
      const msg = this.queue[i];
      if (pred(msg)) {
        this.queue.splice(i, 1);
        return Promise.resolve(msg);
      }
    }
    return new Promise((resolve, reject) => {
      const entry = {
        pred,
        resolve,
        timer: setTimeout(() => {
          const idx = this.waiters.indexOf(entry);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(new Error(`Timeout esperando ${label}`));
        }, timeoutMs)
      };
      this.waiters.push(entry);
    });
  }

  drain() {
    this.queue.length = 0;
  }

  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function httpJson(pathname, method = 'GET', body = null, token = null) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${ORIGIN}${pathname}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error?.message || data.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

async function runNodeWebSocketTests() {
  const reg = await httpJson('/api/auth/register', 'POST', {
    email: 'pvp_tester@example.com',
    password: 'password123',
    username: 'PvPTester'
  });
  const token = reg.token;
  const starter = await httpJson('/api/account/starter', 'POST', { factionId: 'humanos' }, token);
  const ownedDeck = starter.account.decks.humanos;

  const wsA = await new TestWsClient(WS_URL).connect();
  const wsB = await new TestWsClient(WS_URL).connect();

  try {
    // 1. Validación estricta de mazo y propiedad
    wsA.send({
      type: 'CREATE_ROOM',
      deckId: 'humanos',
      team: ['astra', 'darek'],
      banner: 'doctrina',
      format: 'bo1'
    });
    const invalidErr = await wsA.next(m => m.type === 'ROOM_ERROR', 'error de mazo inválido');
    assert.equal(invalidErr.code, 'INVALID_DECK');

    wsA.send({
      type: 'CREATE_ROOM',
      token,
      deckId: 'humanos',
      team: ['astra', 'darek', 'nyra'],
      banner: 'doctrina',
      counts: ownedDeck.counts,
      format: 'bo1'
    });
    const unownedErr = await wsA.next(m => m.type === 'ROOM_ERROR', 'error de carta no poseída');
    assert.ok(['CARD_NOT_OWNED', 'UNOWNED_CARD', 'INVALID_DECK'].includes(unownedErr.code), `Código inesperado: ${unownedErr.code}`);

    // 2. Creación de sala válida + unión de jugador 2
    wsA.drain();
    wsA.send({
      type: 'CREATE_ROOM',
      token,
      name: '@PvPTester',
      deckId: 'humanos',
      team: ['astra', 'darek', 'kaira'],
      resonants: ownedDeck.resonants,
      banner: ownedDeck.banners[0] || 'doctrina',
      banners: ownedDeck.banners,
      counts: ownedDeck.counts,
      sideDeck: ownedDeck.sideDeck,
      format: 'bo1'
    });
    const created = await wsA.next(m => m.type === 'ROOM_CREATED', 'ROOM_CREATED');
    assert.match(created.code, /^[A-Z0-9]{6}$/, 'Código de sala de 6 caracteres');
    assert.equal(created.seatIndex, 0);
    assert.ok(created.reconnectToken);
    const waitingState = await wsA.next(m => m.type === 'ROOM_STATE', 'ROOM_STATE inicial');
    assert.equal(waitingState.roomStatus, 'waiting');

    wsB.send({
      type: 'JOIN_ROOM',
      code: created.code,
      name: 'RivalEthari',
      deckId: 'ethari',
      team: ['aethyr', 'aethlysiel', 'vaelthara'],
      banner: 'desfase-temporal'
    });
    const joined = await wsB.next(m => m.type === 'ROOM_JOINED', 'ROOM_JOINED');
    assert.equal(joined.code, created.code);
    assert.equal(joined.seatIndex, 1);
    assert.ok(joined.reconnectToken);

    const aTurnOrder = await wsA.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'turn-order', 'A turn-order');
    const bTurnOrder = await wsB.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'turn-order', 'B turn-order');
    assert.equal(aTurnOrder.seatIndex, 0);
    assert.equal(bTurnOrder.seatIndex, 1);

    // 3. Piedra, Papel o Tijeras secreto + empate + elección de quién empieza
    wsA.send({ type: 'MATCH_ACTION', action: { type: 'RPS_MOVE', move: 'Piedra' } });
    const aAfterMove = await wsA.next(m => m.type === 'ROOM_STATE', 'A tras jugada RPS');
    const bBeforeMove = await wsB.next(m => m.type === 'ROOM_STATE', 'B antes jugada RPS');
    assert.equal(aAfterMove.state.turnOrder.move, 'Piedra');
    assert.equal(aAfterMove.state.turnOrder.rival, null);
    assert.equal(aAfterMove.state.turnOrder.revealing, true);
    assert.equal(bBeforeMove.state.turnOrder.move, null, 'Rival no ve jugada secreta de A');
    assert.equal(bBeforeMove.state.turnOrder.rival, null);

    wsB.send({ type: 'MATCH_ACTION', action: { type: 'RPS_MOVE', move: 'Piedra' } });
    const aDraw = await wsA.next(m => m.type === 'ROOM_STATE', 'A empate RPS');
    const bDraw = await wsB.next(m => m.type === 'ROOM_STATE', 'B empate RPS');
    assert.equal(aDraw.state.turnOrder.winner, null);
    assert.equal(aDraw.state.turnOrder.move, 'Piedra');
    assert.equal(aDraw.state.turnOrder.rival, 'Piedra');
    assert.equal(bDraw.state.turnOrder.rival, 'Piedra');

    wsA.send({ type: 'MATCH_ACTION', action: { type: 'RPS_MOVE', move: 'Tijeras' } });
    wsB.send({ type: 'MATCH_ACTION', action: { type: 'RPS_MOVE', move: 'Papel' } });
    const aWinRps = await wsA.next(m => m.type === 'ROOM_STATE' && m.state?.turnOrder?.winner === 0, 'A gana RPS');
    const bLoseRps = await wsB.next(m => m.type === 'ROOM_STATE' && m.state?.turnOrder?.winner === 0, 'B pierde RPS');
    assert.equal(aWinRps.state.turnOrder.rival, 'Papel');
    assert.equal(bLoseRps.state.turnOrder.rival, 'Tijeras');

    // Quien perdió RPS no puede elegir primero
    wsB.send({ type: 'MATCH_ACTION', action: { type: 'CHOOSE_FIRST_PLAYER', choice: 'start' } });
    const notWinnerErr = await wsB.next(m => m.type === 'ROOM_ERROR', 'NOT_WINNER');
    assert.equal(notWinnerErr.code, 'NOT_WINNER');

    wsA.send({ type: 'MATCH_ACTION', action: { type: 'CHOOSE_FIRST_PLAYER', choice: 'start' } });
    const aMulligan = await wsA.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'mulligan', 'A mulligan');
    const bMulligan = await wsB.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'mulligan', 'B mulligan');

    // 4. Aislamiento estricto de información oculta en Mulligan
    assert.equal(aMulligan.state.players[0].hand.length, 5);
    assert.ok(aMulligan.state.players[0].hand.every(c => c.cardId && c.uid));
    assert.ok(aMulligan.state.players[1].hand.every(c => c.hidden === true && !c.cardId), 'A no recibe cartas de mano de B');
    assert.ok(aMulligan.state.players[1].deck.every(c => c.hidden === true && !c.cardId), 'A no recibe mazo de B');
    assert.ok(bMulligan.state.players[0].hand.every(c => c.hidden === true && !c.cardId), 'B no recibe cartas de mano de A');
    assert.ok(bMulligan.state.players[0].deck.every(c => c.hidden === true && !c.cardId), 'B no recibe mazo de A');

    wsA.send({ type: 'MATCH_ACTION', action: { type: 'CONFIRM_MULLIGAN', cardUids: [aMulligan.state.players[0].hand[0].uid] } });
    const aWaitMull = await wsA.next(m => m.type === 'ROOM_STATE' && m.state?.mulliganUsed === true, 'A esperando mulligan B');
    assert.ok(aWaitMull.waitingForOpponent);
    wsB.drain();
    wsB.send({ type: 'MATCH_ACTION', action: { type: 'CONFIRM_MULLIGAN', cardUids: [] } });

    let aGame = await wsA.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'game', 'A inicio duelo');
    let bGame = await wsB.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'game', 'B inicio duelo');
    assert.equal(aGame.state.turnNumber, 1);
    assert.equal(aGame.state.activeIndex, 0);
    assert.equal(aGame.state.phase, 'inicio');
    assert.ok(aGame.timers.turnDeadline > aGame.timers.serverNow, 'Temporizador de turno activo');

    // 5. Rechazo fuera de turno + acciones autoritativas de turno + ataque con prompt
    wsB.send({ type: 'MATCH_ACTION', action: { type: 'NEXT_PHASE' } });
    const outTurnErr = await wsB.next(m => m.type === 'ROOM_ERROR', 'B fuera de turno');
    assert.equal(outTurnErr.code, 'NOT_YOUR_TURN');

    wsA.drain(); wsB.drain();
    wsA.send({ type: 'MATCH_ACTION', action: { type: 'PLACE_ETHER', uid: aGame.state.players[0].hand[0].uid } });
    aGame = await wsA.next(m => m.type === 'ROOM_STATE', 'A tras colocar Ether');
    bGame = await wsB.next(m => m.type === 'ROOM_STATE', 'B ve Ether rival');
    assert.equal(aGame.state.players[0].reserve.length, 1);
    assert.equal(bGame.state.players[0].reserve.length, 1);
    assert.ok(bGame.state.players[0].hand.every(c => c.hidden === true && !c.cardId));

    // Turno 1: Inicio -> Preparación -> Final -> Fin turno -> Turno 2 (asiento 1)
    for (let step = 0; step < 3; step++) {
      wsA.send({ type: 'MATCH_ACTION', action: { type: 'NEXT_PHASE' } });
      aGame = await wsA.next(m => m.type === 'ROOM_STATE', `A next phase ${step}`);
      bGame = await wsB.next(m => m.type === 'ROOM_STATE', `B next phase ${step}`);
    }
    assert.equal(bGame.state.turnNumber, 2);
    assert.equal(bGame.state.activeIndex, 1);
    assert.equal(bGame.state.phase, 'inicio');

    // Turno 2 (asiento 1): PLACE_ETHER -> Preparación -> Batalla -> DECLARE_ATTACK -> CHOOSE_TARGET -> PASS_RESPONSE
    wsB.send({ type: 'MATCH_ACTION', action: { type: 'PLACE_ETHER', uid: bGame.state.players[1].hand[0].uid } });
    await wsA.next(m => m.type === 'ROOM_STATE');
    bGame = await wsB.next(m => m.type === 'ROOM_STATE');
    assert.equal(bGame.state.players[1].reserve.length, 1);

    // Inicio -> Preparación -> Batalla
    for (let step = 0; step < 2; step++) {
      wsB.send({ type: 'MATCH_ACTION', action: { type: 'NEXT_PHASE' } });
      await wsA.next(m => m.type === 'ROOM_STATE');
      bGame = await wsB.next(m => m.type === 'ROOM_STATE');
    }
    assert.equal(bGame.state.phase, 'batalla');

    wsB.send({ type: 'MATCH_ACTION', action: { type: 'DECLARE_ATTACK', resonantId: 'aethyr' } });
    const aWaitPrompt = await wsA.next(m => m.type === 'ROOM_STATE' && m.waitingForOpponent);
    const bTargetPrompt = await wsB.next(m => m.type === 'ROOM_STATE' && m.prompt?.kind === 'target');
    assert.ok(aWaitPrompt.waitingForOpponent);
    assert.equal(bTargetPrompt.prompt.options.length, 3);

    const chosenTarget = bTargetPrompt.prompt.options[0];
    wsB.send({
      type: 'MATCH_ACTION',
      action: { type: 'CHOOSE_TARGET', side: chosenTarget.side, resonantId: chosenTarget.resonantId }
    });
    const aAttackResp = await wsA.next(m => m.type === 'ROOM_STATE' && m.state?.response?.type === 'attack', 'A ventana respuesta');
    const bAttackResp = await wsB.next(m => m.type === 'ROOM_STATE' && m.state?.response?.type === 'attack', 'B ventana respuesta');
    assert.ok(aAttackResp.timers.responseDeadline > aAttackResp.timers.serverNow, 'Temporizador de respuesta activo');
    assert.equal(bAttackResp.prompt, null);
    assert.equal(aAttackResp.state.response.prioritySeat, 0);
    assert.equal(bAttackResp.state.response.prioritySeat, 0);

    wsA.send({ type: 'MATCH_ACTION', action: { type: 'PASS_RESPONSE' } });
    await wsA.next(m => m.type === 'ROOM_STATE' && m.state?.response?.prioritySeat === 1, 'A cede la prioridad');
    await wsB.next(m => m.type === 'ROOM_STATE' && m.state?.response?.prioritySeat === 1, 'B recibe la prioridad');
    wsB.send({ type: 'MATCH_ACTION', action: { type: 'PASS_RESPONSE' } });
    aGame = await wsA.next(m => m.type === 'ROOM_STATE' && !m.state?.response, 'Combate resuelto A');
    bGame = await wsB.next(m => m.type === 'ROOM_STATE' && !m.state?.response, 'Combate resuelto B');

    // 6. Reconexión mid-match con token de asiento
    wsB.close();
    await wait(120);
    const wsB2 = await new TestWsClient(WS_URL).connect();
    try {
      wsB2.send({ type: 'RECONNECT_ROOM', code: created.code, reconnectToken: joined.reconnectToken });
      const reconnected = await wsB2.next(m => m.type === 'ROOM_RECONNECTED', 'ROOM_RECONNECTED');
      assert.equal(reconnected.seatIndex, 1);
      const bRestored = await wsB2.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'game', 'Estado tras reconexión');
      assert.equal(bRestored.state.turnNumber, 2);

      // 7. Rendición autoritativa
      wsB2.send({ type: 'MATCH_ACTION', action: { type: 'CONCEDE' } });
      const aWin = await wsA.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'finished', 'A victoria por rendición');
      const bLoss = await wsB2.next(m => m.type === 'ROOM_STATE' && m.state?.screen === 'finished', 'B derrota por rendición');
      assert.equal(aWin.state.winner, aGame.state.players[0].name);
      assert.equal(bLoss.state.winner, aGame.state.players[0].name);
    } finally {
      wsB2.close();
    }

    console.log('Pruebas de integración WebSocket en Node.js superadas.');
  } finally {
    wsA.close();
    wsB.close();
  }
}

async function runEdgeTwoTabE2E() {
  const profile = path.join(os.tmpdir(), `aethelgate-pvp-edge-${Date.now()}`);
  const edge = process.env.AETHELGATE_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const browser = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });

  let socket;
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(Error('Edge no inició CDP: ' + log.slice(-500))), 20000);
      browser.stderr.on('data', chunk => {
        log += chunk;
        const match = log.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      browser.on('error', err => { clearTimeout(timer); reject(err); });
    });

    socket = new WebSocket(endpoint);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let seq = 0;
    const pending = new Map();
    const eventLogs = new Map();
    socket.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const op = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) op.reject(new Error(JSON.stringify(msg.error)));
        else op.resolve(msg.result);
        return;
      }
      if (msg.sessionId && (msg.method === 'Runtime.exceptionThrown' || (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error'))) {
        const list = eventLogs.get(msg.sessionId) || [];
        list.push(msg.params);
        eventLogs.set(msg.sessionId, list);
      }
    };
    const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

    const createTab = async () => {
      const { browserContextId } = await cdp('Target.createBrowserContext');
      const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
      eventLogs.set(sessionId, []);
      const call = (method, params = {}) => cdp(method, params, sessionId);
      const evaluate = async expression => {
        const res = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 20000 });
        if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
        return res.result.value;
      };
      const until = async (expression, timeoutMs = 15000) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          try { if (await evaluate(expression)) return; } catch {}
          await wait(80);
        }
        throw new Error(`Timeout esperando en pestaña: ${expression}`);
      };
      await call('Page.enable');
      await call('Runtime.enable');
      await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      return { sessionId, call, evaluate, until, errors: () => eventLogs.get(sessionId) || [] };
    };

    const tabA = await createTab();
    const tabB = await createTab();

    await Promise.all([
      tabA.call('Page.navigate', { url: ORIGIN }),
      tabB.call('Page.navigate', { url: ORIGIN })
    ]);

    const enterSquadAndOpenLobby = async (tab, deckId, team) => {
      await tab.until('Boolean(document.querySelector("[data-action=enter-guest]") || document.querySelector("[data-action=choose-deck]"))');
      await tab.evaluate('document.querySelector("[data-action=enter-guest]")?.click()');
      await tab.until(`Boolean(document.querySelector('[data-action="choose-deck"][data-id="${deckId}"]'))`);
      await tab.evaluate(`document.querySelector('[data-action="choose-deck"][data-id="${deckId}"]').click()`);
      await tab.until('Boolean(document.querySelector("[data-action=play-deck]"))');
      await tab.evaluate('document.querySelector("[data-action=play-deck]").click()');
      await tab.until('Boolean(document.querySelector("[data-action=open-pvp-lobby]"))');
      for (const id of team) {
        await tab.evaluate(`document.querySelector('[data-action="toggle-team"][data-id="${id}"]').click()`);
      }
      await tab.evaluate('document.querySelector(\'[data-action="choose-match-banner"]\')?.click()');
      await tab.until('Boolean(document.querySelector("[data-action=open-pvp-lobby]:not([disabled])"))');
      await tab.evaluate('document.querySelector("[data-action=open-pvp-lobby]").click()');
      await tab.until('Boolean(document.querySelector(".pvp-lobby-panel"))');
    };

    await Promise.all([
      enterSquadAndOpenLobby(tabA, 'humanos', ['astra', 'darek', 'kaira']),
      enterSquadAndOpenLobby(tabB, 'ethari', ['aethyr', 'aethlysiel', 'vaelthara'])
    ]);

    // A crea sala y B se une con código de 6 caracteres
    await tabA.evaluate('document.querySelector("[data-action=pvp-create-room]").click()');
    await tabA.until('Boolean(document.querySelector(".pvp-code-badge"))');
    const roomCode = await tabA.evaluate('document.querySelector(".pvp-code-badge").textContent.trim()');
    assert.match(roomCode, /^[A-Z0-9]{6}$/, 'UI muestra código PvP de 6 caracteres');

    await tabB.evaluate(`(() => {
      const inp = document.getElementById('pvp-room-code');
      inp.value = ${JSON.stringify(roomCode)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-action="pvp-join-room"]').click();
    })()`);

    await Promise.all([
      tabA.until('Boolean(document.querySelector(".turn-order-panel"))'),
      tabB.until('Boolean(document.querySelector(".turn-order-panel"))')
    ]);
    assert.equal(await tabA.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
    assert.equal(await tabB.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);

    // Piedra, Papel o Tijeras en vivo
    await tabA.evaluate('document.querySelector(\'[data-action="turn-order-move"][data-id="Piedra"]\').click()');
    await tabB.evaluate('document.querySelector(\'[data-action="turn-order-move"][data-id="Tijeras"]\').click()');
    await tabA.until('Boolean(document.querySelector(\'[data-action="choose-first-player"][data-id="start"]\'))');
    await tabA.evaluate('document.querySelector(\'[data-action="choose-first-player"][data-id="start"]\').click()');

    // Mulligan simultáneo
    await Promise.all([
      tabA.until('Boolean(document.querySelector(".mulligan-panel"))'),
      tabB.until('Boolean(document.querySelector(".mulligan-panel"))')
    ]);
    await Promise.all([
      tabA.evaluate('document.querySelector("[data-action=confirm-mulligan]").click()'),
      tabB.evaluate('document.querySelector("[data-action=confirm-mulligan]").click()')
    ]);

    // Duelo activo en ambas pestañas con perspectivas opuestas
    await Promise.all([
      tabA.until('Boolean(document.querySelector(".mat-board"))'),
      tabB.until('Boolean(document.querySelector(".mat-board"))')
    ]);
    await tabA.until('Boolean(document.getElementById("pvp-timer-label")?.textContent?.trim())');
    await tabB.until('Boolean(document.getElementById("pvp-timer-label")?.textContent?.trim())');

    const perspectiveA = await tabA.evaluate(`({
      bottomSide: document.querySelector('.mat-field-card:not(.mat-opponent-field) [data-type="resonant"]')?.dataset.side,
      topSide: document.querySelector('.mat-field-card.mat-opponent-field [data-type="resonant"]')?.dataset.side,
      oppHandFaces: document.querySelectorAll('.mat-opponent-hand-card .mat-face').length,
      oppHandBacks: document.querySelectorAll('.mat-opponent-hand-card .mat-deck-back').length,
      overflow: document.documentElement.scrollWidth > window.innerWidth
    })`);
    const perspectiveB = await tabB.evaluate(`({
      bottomSide: document.querySelector('.mat-field-card:not(.mat-opponent-field) [data-type="resonant"]')?.dataset.side,
      topSide: document.querySelector('.mat-field-card.mat-opponent-field [data-type="resonant"]')?.dataset.side,
      oppHandFaces: document.querySelectorAll('.mat-opponent-hand-card .mat-face').length,
      oppHandBacks: document.querySelectorAll('.mat-opponent-hand-card .mat-deck-back').length,
      overflow: document.documentElement.scrollWidth > window.innerWidth
    })`);

    assert.equal(perspectiveA.bottomSide, '0');
    assert.equal(perspectiveA.topSide, '1');
    assert.equal(perspectiveA.oppHandFaces, 0);
    assert.equal(perspectiveA.oppHandBacks, 5);
    assert.equal(perspectiveA.overflow, false);

    assert.equal(perspectiveB.bottomSide, '1');
    assert.equal(perspectiveB.topSide, '0');
    assert.equal(perspectiveB.oppHandFaces, 0);
    assert.equal(perspectiveB.oppHandBacks, 6);
    assert.equal(perspectiveB.overflow, false);

    // Tab A coloca 1 carta como Ether y Tab B la ve sincronizada en tiempo real
    await tabA.evaluate(`(() => {
      document.querySelector('.mat-player-hand [data-action="focus-mat"]').click();
      document.querySelector('[data-action="resource"]').click();
    })()`);
    await tabA.until('document.querySelector(".mat-ether-summary dd")?.textContent?.trim() === "1"');
    await tabB.until('document.querySelectorAll(".mat-opponent-hand-card .mat-deck-back").length === 5');

    // Tab A avanza a Preparación y Tab B recibe el cambio de fase sin recargar
    await tabA.evaluate('document.querySelector("[data-action=next-phase]")?.click()');
    await tabA.until('document.querySelector(".mat-phase-name")?.textContent?.trim() === "Preparación"');
    await tabB.until('document.querySelector(".mat-phase-name")?.textContent?.trim() === "Preparación"');

    const clickNext = 'document.querySelector("[data-action=next-phase]").click()';
    await tabA.evaluate(clickNext);
    await tabA.until('document.querySelector(".mat-phase-name")?.textContent === "Final"');
    await tabA.evaluate(clickNext);
    await tabB.until('document.querySelector(".mat-phase-owner")?.textContent.includes("Turno 2")');
    await tabB.evaluate(clickNext);
    await tabB.until('document.querySelector(".mat-phase-name")?.textContent === "Preparación"');
    await tabB.evaluate(clickNext);
    await tabB.until('document.querySelector("[data-action=attack]") !== null');
    await tabB.evaluate('document.querySelector("[data-action=attack]").click()');
    await tabB.until('document.querySelector("[data-action=choose-resonant]") !== null');
    await tabB.evaluate('document.querySelector("[data-action=choose-resonant]").click()');
    const passButton = 'document.querySelector("[data-action=resolve-response]")';
    await tabA.until(`${passButton}?.textContent.includes("Pasar prioridad")`);
    assert.ok(await tabA.evaluate('Boolean(document.querySelector(\'[data-action="response-ability"][data-kind="darek"]\'))'));
    assert.equal(await tabB.evaluate(`Boolean(${passButton})`), false);
    await tabA.evaluate(`${passButton}.click()`);
    await tabB.until(`${passButton}?.textContent.includes("Pasar prioridad")`);
    await tabA.until(`!${passButton}`);
    await tabB.evaluate(`${passButton}.click()`);
    await tabB.until('!document.body.classList.contains("has-response")');
    await tabA.until('!document.body.classList.contains("has-response")');

    assert.deepEqual(tabA.errors(), [], `Errores de consola/runtime en Pestaña A: ${JSON.stringify(tabA.errors())}`);
    assert.deepEqual(tabB.errors(), [], `Errores de consola/runtime en Pestaña B: ${JSON.stringify(tabB.errors())}`);

    console.log('Prueba E2E en Edge headless con 2 pestañas PvP superada.');
  } finally {
    try { socket?.close(); } catch {}
    try { browser.kill(); } catch {}
    await wait(250);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  verifyQuickInitiative();
  verifySabotage();
  verifyPvpEquipment();
  await verifyPvpResponsePriority();
  const accountsFile = path.join(os.tmpdir(), `aethelgate-pvp-test-${Date.now()}.json`);
  const server = spawn(process.execPath, ['server.cjs'], {
    cwd: __dirname,
    env: { ...process.env, AETHELGATE_PORT: String(PORT), AETHELGATE_ACCOUNTS_FILE: accountsFile },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let healthy = false;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${ORIGIN}/api/health`);
        if (res.ok) {
          const data = await res.json();
          if (data.ws === true) { healthy = true; break; }
        }
      } catch {}
      await wait(100);
    }
    assert.ok(healthy, 'Servidor HTTP + WebSocket /ws disponible.');

    await runNodeWebSocketTests();
    await runEdgeTwoTabE2E();
  } finally {
    try { server.kill(); } catch {}
    await wait(250);
    try { fs.unlinkSync(accountsFile); } catch {}
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
