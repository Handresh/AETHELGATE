'use strict';

const crypto = require('node:crypto');
const Catalog = require('./src/data/catalog.js');
const DeckRules = require('./src/engine/deck-rules.js');
const Series = require('./src/engine/series.js');
const NetProtocol = require('./src/engine/net-protocol.js');
const createChain = require('./src/engine/chain.js');
const createCombat = require('./src/engine/combat.js');

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TURN_TIMEOUT_MS = 90000;
const RESPONSE_TIMEOUT_MS = 25000;
const DISCONNECT_GRACE_MS = 60000;
const IDLE_WAITING_ROOM_MS = 15 * 60 * 1000;
const MAX_BURNS = 3;
const MAX_FROST = 3;

const {
  DECKS, STARTING_HAND_SIZE, TURN_ORDER_MOVES, BANNER,
  resTemplate, cardTemplate, bannerTemplate
} = Catalog;
const { ACTION_TYPES, sanitizeStateForPlayer, validateAction } = NetProtocol;

function shuffleCrypto(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function generateRoomCode(rooms) {
  for (let i = 0; i < 40; i++) {
    let code = '';
    for (let k = 0; k < 6; k++) code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('No se pudo asignar código de sala.');
}

function createPvpRoomManager({ accountStore, onRoomEvent } = {}) {
  const rooms = new Map();
  const socketToSeat = new Map();
  let uidCounter = 0;
  const nextUid = () => `pvp_${++uidCounter}`;

  function emitError(ws, code, message) {
    ws?.sendJson?.({ type: 'ROOM_ERROR', code, message });
  }

  function validatePlayerLoadout(payload = {}) {
    const deckId = String(payload.deckId || '');
    const deck = DECKS.find(d => d.id === deckId && d.ready && !d.localOnly);
    if (!deck) return { ok: false, code: 'INVALID_DECK', message: 'La facción elegida no está disponible para duelos PvP.' };

    const team = Array.isArray(payload.team) ? payload.team.slice() : [];
    if (team.length !== 3 || new Set(team).size !== 3 || team.some(id => !deck.resonants.includes(id))) {
      return { ok: false, code: 'INVALID_DECK', message: 'Debes seleccionar exactamente 3 Resonantes distintos válidos de tu facción.' };
    }

    const base = DeckRules.defaultDeckConfig(deck);
    const counts = payload.counts && typeof payload.counts === 'object' ? { ...payload.counts } : { ...base.counts };
    for (const id of [...deck.artifacts, ...deck.protocols]) {
      if (counts[id] === undefined) counts[id] = 0;
    }

    const resonants = Array.isArray(payload.resonants) && payload.resonants.length ? payload.resonants.slice() : team.slice();
    for (const id of team) {
      if (!resonants.includes(id)) resonants.push(id);
    }

    const banners = Array.isArray(payload.banners) ? payload.banners.slice() : (payload.banner ? [payload.banner] : base.banners.slice());
    const bannerId = payload.banner !== undefined ? (payload.banner || null) : (banners[0] || deck.banners[0] || null);
    if (bannerId && !deck.banners.includes(bannerId)) {
      return { ok: false, code: 'INVALID_DECK', message: 'El Estandarte seleccionado no pertenece a esta facción.' };
    }
    if (bannerId && !banners.includes(bannerId)) banners.push(bannerId);

    const token = typeof payload.token === 'string' ? payload.token.trim() : '';
    let account = null;
    if (token && accountStore) {
      try {
        account = accountStore.getSessionAccount(token);
      } catch {
        return { ok: false, code: 'INVALID_SESSION', message: 'Tu sesión expiró. Vuelve a iniciar sesión para jugar PvP con tu cuenta.' };
      }
    }

    const deckErrors = DeckRules.deckErrors(
      deck,
      { counts, resonants, banners },
      account ? { minResonants: 3, maxResonants: 5 } : { minResonants: 3, maxResonants: 5 }
    );
    if (deckErrors.length) {
      return { ok: false, code: 'INVALID_DECK', message: deckErrors[0] };
    }

    if (account) {
      const inv = account.inventory || {};
      const ownedRes = new Set(inv.resonants || []);
      const ownedBanners = new Set(inv.banners || []);
      const ownedCards = inv.cards || {};

      for (const id of resonants) {
        if (!ownedRes.has(id)) {
          return { ok: false, code: 'INVALID_DECK', message: `No posees al Resonante ${resTemplate(id)?.name || id} en tu colección.` };
        }
      }
      for (const bid of banners) {
        if (bid && !ownedBanners.has(bid)) {
          return { ok: false, code: 'INVALID_DECK', message: `No posees el Estandarte ${bannerTemplate(bid)?.name || bid} en tu colección.` };
        }
      }
      for (const [cid, count] of Object.entries(counts)) {
        if (count > 0 && (ownedCards[cid] || 0) < count) {
          return { ok: false, code: 'INVALID_DECK', message: `No tienes suficientes copias de ${cardTemplate(cid)?.name || cid} (${ownedCards[cid] || 0}/${count}).` };
        }
      }
    }

    const sideCounts = payload.sideDeck && typeof payload.sideDeck === 'object'
      ? { ...payload.sideDeck }
      : DeckRules.defaultSideDeck(deck, counts);
    const bench = resonants.filter(id => !team.includes(id));

    return {
      ok: true,
      loadout: {
        name: account?.username || String(payload.name || '').trim().slice(0, 24) || null,
        userId: account?.id || null,
        deckId: deck.id,
        team,
        bench,
        bannerId,
        banners,
        counts,
        sideCounts
      }
    };
  }

  function alive(p) {
    return (p?.team || []).filter(r => !r.dead);
  }

  function ownerOf(room, r) {
    return room.state.players?.find(p => p.team.includes(r)) || null;
  }

  function availableEther(p) {
    return p?.reserve?.length || 0;
  }

  function totalEther(p) {
    return (p?.reserve?.length || 0) + (p?.exhausted?.length || 0);
  }

  function ethariCount(p) {
    return alive(p).filter(r => r.template.faction === 'Ethari').length;
  }

  function legacyCount(p) {
    return [...(p?.reserve || []), ...(p?.exhausted || [])].filter(
      c => c.isResonant && resTemplate(c.cardId?.replace(/^res-/, ''))?.faction === 'Ethari'
    ).length;
  }

  function frostCount(r) {
    return Math.min(MAX_FROST, r?.frostCounters || 0);
  }

  function atkNow(room, r) {
    const p = ownerOf(room, r);
    const imp = p && r.template.id === 'vaelthara' && room.state.response?.type === 'attack' && totalEther(p) >= 3 && r.combatsTurn === 0 ? 1 : 0;
    return Math.max(0, r.template.atk + (r.atkTurn || 0) + (r.atkCombat || 0) + imp - frostCount(r));
  }

  function defNow(room, r) {
    const p = ownerOf(room, r);
    const opp = p ? room.state.players[1 - room.state.players.indexOf(p)] : null;
    const leg = p && r.template.id === 'saevelyn' && legacyCount(p) > 0 ? 1 : 0;
    const aeg = opp && alive(opp).some(x => x.desfase)
      ? (r.artifacts || []).filter(a => a.cardId === 'egida-vaelica').length
      : 0;
    return Math.max(0, r.template.def + (r.defTurn || 0) + (r.defCombat || 0) + (r.defUntilCombatEnds || 0) + leg + aeg);
  }

  function tax(r) {
    return r?.desfase && !r.desfasePaid ? 1 : 0;
  }

  function effectiveCost(room, p, t, channeler = null) {
    if (!t) return 0;
    let cost = t.cost;
    const artTotal = alive(p).reduce((sum, r) => sum + r.artifacts.length, 0);
    if ((t.id === 'actualizacion' || t.id === 'restauracion') && artTotal >= 2) cost = Math.max(1, cost - 1);
    if (t.id === 'barrera-convergencia') cost = Math.max(1, cost - (p.exhausted?.length || 0));
    if (t.id === 'ecos-legado') cost = Math.max(0, cost - legacyCount(p));
    if (t.kind === 'protocol') {
      if (channeler?.template?.id === 'ilyrion' && !channeler.convergenceUsed && ethariCount(p) >= 3) {
        cost = Math.max(1, cost - 1);
      }
      if (cost > 0) cost = Math.max(1, cost - (p.nextDiscount || 0));
      if (channeler) {
        if (cost > 0) cost = Math.max(1, cost - (channeler.nextDiscount || 0));
        if (cost > 0) cost = Math.max(1, cost - (channeler.mantoDiscount || 0));
      }
    }
    return cost + (channeler ? tax(channeler) : 0);
  }

  function addLog(room, message, kind = '') {
    room.state.logs.unshift({ message, kind });
    room.state.logs = room.state.logs.slice(0, 30);
  }

  function buildDeckCards(deckId, counts) {
    const def = DECKS.find(d => d.id === deckId && d.ready);
    if (!def) return [];
    const raw = [...def.artifacts, ...def.protocols].flatMap(id =>
      Array.from({ length: counts[id] || 0 }, () => ({ uid: nextUid(), cardId: id }))
    );
    return shuffleCrypto(raw);
  }

  function createMatchPlayer(seat, loadout) {
    const name = loadout.name || `Jugador ${seat + 1}`;
    const banner = loadout.bannerId ? bannerTemplate(loadout.bannerId) : null;
    const deck = buildDeckCards(loadout.deckId, loadout.counts);
    return {
      name,
      isAI: false,
      deckId: loadout.deckId,
      banner: banner ? { ...banner } : null,
      bannerAtkTurn: null,
      bannerDefTurn: null,
      placedEther: false,
      attacksDeclared: 0,
      firstTurn: true,
      nextDiscount: 0,
      deck,
      hand: [],
      discard: [],
      removed: [],
      reserve: [],
      exhausted: [],
      team: loadout.team.map(id => ({
        template: { ...resTemplate(id) },
        int: resTemplate(id).maxInt,
        dead: false,
        attacked: false,
        attackCount: 0,
        combatsTurn: 0,
        defendedCount: 0,
        atkTurn: 0,
        atkCombat: 0,
        defTurn: 0,
        defCombat: 0,
        abilityUsed: false,
        damageThisTurn: 0,
        doubleAttack: false,
        extraAttack: 0,
        nextDiscount: 0,
        mantoDiscount: 0,
        desfase: false,
        desfasePaid: false,
        desfaseExpires: null,
        provocation: false,
        silenced: false,
        burnCounters: 0,
        frostCounters: 0,
        vaelUsed: false,
        thaelkoraUsed: false,
        convergenceUsed: false,
        legacyUsed: false,
        nurenUsedTurn: null,
        nyrakUsedTurn: null,
        vekarUsedTurn: null,
        noBattleDamageTurn: null,
        cicatricesDef: 0,
        juramentoAtk: 0,
        archivoLegacyAttackLockTurn: null,
        channel: null,
        artifacts: []
      }))
    };
  }

  function clearTimers(room) {
    if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
    if (room.responseTimer) { clearTimeout(room.responseTimer); room.responseTimer = null; }
    room.turnDeadline = null;
    room.responseDeadline = null;
  }

  function scheduleIdleCleanup(room) {
    if (room.idleTimer) clearTimeout(room.idleTimer);
    room.idleTimer = setTimeout(() => {
      if (room.seats.every(s => !s.ws || !s.ws.isOpen())) {
        clearTimers(room);
        rooms.delete(room.code);
      }
    }, IDLE_WAITING_ROOM_MS);
    if (typeof room.idleTimer.unref === 'function') room.idleTimer.unref();
  }

  function refreshTimers(room) {
    const response = room.state.response;
    if (room.responseTimer && response?.chain && room.responseTimerSeat === response.prioritySeat) return;
    if (room.responseTimer) { clearTimeout(room.responseTimer); room.responseTimer = null; }
    if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
    room.turnDeadline = null;
    room.responseDeadline = null;

    if (room.state.screen !== 'game') return;

    if (response) {
      room.responseTimerSeat = response.prioritySeat;
      room.responseDeadline = Date.now() + RESPONSE_TIMEOUT_MS;
      room.responseTimer = setTimeout(() => {
        if (!rooms.has(room.code) || room.state.screen !== 'game' || room.state.response !== response) return;
        room.pendingPrompt = null;
        addLog(room, 'Tiempo de respuesta agotado: se registra un pase automático.');
        resolvePassResponse(room);
      }, RESPONSE_TIMEOUT_MS);
      if (typeof room.responseTimer.unref === 'function') room.responseTimer.unref();
      return;
    }

    room.turnDeadline = Date.now() + TURN_TIMEOUT_MS;
    room.turnTimer = setTimeout(() => {
      if (!rooms.has(room.code) || room.state.screen !== 'game') return;
      const prompt = room.pendingPrompt;
      room.pendingPrompt = null;
      addLog(room, `Tiempo de turno agotado para ${room.state.players[room.state.activeIndex].name}.`, 'important');
      prompt?.onTimeout?.();
      finishTurnAuto(room);
    }, TURN_TIMEOUT_MS);
    if (typeof room.turnTimer.unref === 'function') room.turnTimer.unref();
  }

  function waitingLabelFor(room, seatIndex) {
    const st = room.state;
    if (room.status === 'waiting') return 'Esperando a que tu rival se una con el código de sala…';
    if (room.pendingPrompt && room.pendingPrompt.seatIndex !== seatIndex) {
      return 'El rival está eligiendo una opción de carta o objetivo…';
    }
    if (st.response?.prioritySeat === 1 - seatIndex) return 'El rival tiene la prioridad de respuesta…';
    if (st.screen === 'turn-order' && st.turnOrder) {
      if (st.turnOrder.winner === null && room.rpsMoves[seatIndex] && !room.rpsMoves[1 - seatIndex]) {
        return 'Esperando la jugada de Piedra, Papel o Tijeras del rival…';
      }
      if (st.turnOrder.winner === 1 - seatIndex) {
        return 'El rival ganó Piedra, Papel o Tijeras y está eligiendo quién empieza…';
      }
    }
    if (st.screen === 'mulligan' && room.mulliganDone[seatIndex] && !room.mulliganDone[1 - seatIndex]) {
      return 'Esperando a que el rival confirme su Mulligan…';
    }
    if (st.screen === 'sideboard' && st.series?.lastLoser === 1 - seatIndex) {
      return 'El rival está ajustando su Banca y Side Deck…';
    }
    return null;
  }

  function sanitizeTurnOrderForSeat(room, seatIndex, snapshot) {
    if (!snapshot.turnOrder) return;
    const myMove = room.rpsMoves[seatIndex];
    const oppMove = room.rpsMoves[1 - seatIndex];
    const resolved = snapshot.turnOrder.winner !== null;
    if (!myMove && !oppMove && room.lastRpsDraw) {
      snapshot.turnOrder.move = room.lastRpsDraw[seatIndex];
      snapshot.turnOrder.rival = room.lastRpsDraw[1 - seatIndex];
      snapshot.turnOrder.revealing = false;
    } else {
      snapshot.turnOrder.move = myMove || null;
      snapshot.turnOrder.rival = resolved || (myMove && oppMove) ? oppMove : null;
      snapshot.turnOrder.revealing = Boolean(myMove && !oppMove && !resolved);
    }
    snapshot.turnOrder.aiDeck = {
      id: room.seats[1 - seatIndex]?.loadout?.deckId || 'humanos',
      name: room.seats[1 - seatIndex]?.loadout?.name || 'Rival'
    };
  }

  function broadcastRoom(room, resolvedChain) {
    refreshTimers(room);
    const serverNow = Date.now();
    for (let seat = 0; seat < 2; seat++) {
      const ws = room.seats[seat]?.ws;
      if (!ws || !ws.isOpen()) continue;
      const view = sanitizeStateForPlayer(room.state, seat);
      if (view) {
        if (view.screen === 'mulligan') view.mulliganUsed = Boolean(room.mulliganDone[seat]);
        sanitizeTurnOrderForSeat(room, seat, view);
      }
      const prompt = room.pendingPrompt && room.pendingPrompt.seatIndex === seat
        ? {
          id: room.pendingPrompt.id,
          kind: room.pendingPrompt.kind,
          title: room.pendingPrompt.title,
          sourceId: room.pendingPrompt.sourceId || null,
          cancelable: Boolean(room.pendingPrompt.cancelable),
          options: room.pendingPrompt.publicOptions
        }
        : null;
      ws.sendJson({
        type: 'ROOM_STATE',
        resolvedChain,
        code: room.code,
        roomStatus: room.status,
        seatIndex: seat,
        connectedSeats: room.seats.map(s => Boolean(s.ws && s.ws.isOpen())),
        timers: {
          turnDeadline: room.turnDeadline,
          responseDeadline: room.responseDeadline,
          serverNow
        },
        waitingForOpponent: waitingLabelFor(room, seat),
        prompt,
        state: view
      });
    }
    if (typeof onRoomEvent === 'function') onRoomEvent(room);
  }

  function drawCards(room, p, n) {
    const drawn = [];
    for (let i = 0; i < n && p.deck.length; i++) drawn.push(p.deck.shift());
    p.hand.push(...drawn);
    return drawn.length;
  }

  function finishGame(room, winnerIndex, message) {
    if (room.state.screen === 'finished') return;
    clearTimers(room);
    room.pendingPrompt = null;
    room.state.response = null;
    room.state.busy = false;
    room.state.matchFinishedAt = Date.now();
    room.state.winner = winnerIndex === null ? 'Empate' : room.state.players[winnerIndex].name;
    room.state.finishMessage = message;
    if (room.state.series) {
      Series.recordGameResult(room.state.series, winnerIndex, {
        turns: Math.max(0, room.state.turnNumber || 0),
        durationMs: Math.max(0, room.state.matchFinishedAt - (room.state.matchStartedAt || room.state.matchFinishedAt)),
        reason: message
      });
    }
    room.state.screen = room.state.series?.winner !== null ? 'finished' : 'finished';
    room.status = room.state.series?.format === 'bo3' && room.state.series?.winner === null ? 'between-games' : 'finished';
    addLog(room, message, 'important');
    broadcastRoom(room);
  }

  function checkVictory(room) {
    for (let i = 0; i < room.state.players.length; i++) {
      if (room.state.players[i].team.filter(r => r.dead).length >= 3) {
        const winIdx = 1 - i;
        finishGame(room, winIdx, `${room.state.players[winIdx].name} derrota al tercer Resonante rival.`);
        return true;
      }
    }
    return false;
  }

  function pay(p, cost) {
    if (availableEther(p) < cost) return false;
    p.exhausted.push(...p.reserve.splice(0, cost));
    return true;
  }

  function payAction(room, p, r, n) {
    const t = tax(r);
    if (!pay(p, n + t)) return false;
    if (t) {
      r.desfasePaid = true;
      addLog(room, `${r.template.name} paga el peaje de Desfase.`);
    }
    return true;
  }

  function applyDamage(room, target, amount, owner) {
    const actual = Math.max(0, amount);
    target.int = Math.max(0, target.int - actual);
    target.damageThisTurn += actual;
    addLog(room, `${target.template.name} recibe ${actual} de daño y queda en ${target.int} INT.`, actual ? 'damage' : '');
    if (target.int === 0 && !target.dead) {
      target.dead = true;
      target.burnCounters = 0;
      target.frostCounters = 0;
      target.frostExpiresOn = [];
      target.defUntilCombatEnds = 0;
      for (const a of target.artifacts) owner.discard.push({ uid: a.uid, cardId: a.cardId });
      target.artifacts = [];
      if (target.channel) {
        owner.discard.push({ uid: target.channel.uid, cardId: target.channel.cardId });
        target.channel = null;
      }
      owner.reserve.push({ uid: nextUid(), cardId: `res-${target.template.id}`, isResonant: true });
      addLog(room, `${target.template.name} fue derrotado; sus Artefactos se destruyen y se convierte en 1 Ether disponible.`, 'important');
      checkVictory(room);
    }
  }

  function applyDesfase(room, r, untilNext = true) {
    if (!r || r.dead) return;
    r.desfase = true;
    r.desfasePaid = false;
    r.desfaseExpires = (room.state.turnNumber || 0) + (untilNext ? 1 : 0);
    addLog(room, `${r.template.name} entra en Desfase.`, 'important');
  }

  function syncDesfaseAndBanners(room) {
    const turn = room.state.turnNumber || 0;
    for (const p of room.state.players) {
      for (const r of p.team) {
        if (r.desfase && r.desfaseExpires !== null && r.desfaseExpires < turn) {
          r.desfase = false;
          r.desfasePaid = false;
          r.desfaseExpires = null;
        }
      }
    }
  }

  function beginTurn(room, index) {
    if (room.state.screen === 'finished') return;
    room.state.activeIndex = index;
    room.state.turnNumber += 1;
    room.state.turn = room.state.turnNumber;
    syncDesfaseAndBanners(room);
    const p = room.state.players[index];
    p.reserve.push(...p.exhausted);
    p.exhausted = [];
    p.placedEther = false;
    p.attacksDeclared = 0;
    for (const r of p.team) {
      r.attacked = false;
      r.attackCount = 0;
      r.combatsTurn = 0;
      r.abilityUsed = false;
      r.atkTurn = 0;
      r.atkCombat = 0;
      r.defTurn = 0;
      r.defCombat = 0;
      r.vaelUsed = false;
      r.thaelkoraUsed = false;
      r.convergenceUsed = false;
      r.legacyUsed = false;
      if (r.channel && cardTemplate(r.channel.cardId)?.speed !== 'Permanente') r.channel = null;
      for (const a of r.artifacts) { a.used = false; a.recoveryUsed = false; a.discountUsed = false; }
    }
    for (const pl of room.state.players) {
      for (const r of pl.team) { r.damageThisTurn = 0; r.defendedCount = 0; }
    }
    const drawCount = room.state.turnNumber === 1 ? 1 : 2;
    if (p.deck.length < drawCount) {
      finishGame(room, 1 - index, `${p.name} no pudo completar el robo y pierde por agotamiento.`);
      return;
    }
    drawCards(room, p, drawCount);
    p.firstTurn = false;
    room.state.phase = 'inicio';
    room.state.busy = false;
    addLog(room, `Turno ${room.state.turnNumber}: ${p.name} roba ${drawCount === 1 ? '1 carta' : '2 cartas'}.`, 'important');
    broadcastRoom(room);
  }

  function finishTurnAuto(room) {
    const index = room.state.activeIndex;
    const p = room.state.players[index];
    for (const pl of room.state.players) {
      for (const r of alive(pl)) {
        if ((r.burnCounters || 0) > 0) {
          const dmg = r.burnCounters;
          r.burnCounters = 0;
          addLog(room, `${r.template.name}: se disipa Quemadura e inflige ${dmg} de daño directo.`, 'important');
          applyDamage(room, r, dmg, pl);
          if (room.state.screen !== 'game') return;
        }
      }
    }
    createCombat({ state: room.state, addLog: (message, tone) => addLog(room, message, tone) }).clearEndTurnFrost();
    for (const r of p.team) { r.atkTurn = 0; r.defTurn = 0; }
    while (p.hand.length > 7) {
      const c = p.hand.pop();
      p.discard.push(c);
      addLog(room, `${p.name} descarta ${cardTemplate(c.cardId)?.name || c.cardId} por el límite de mano.`);
    }
    addLog(room, `Finaliza el turno de ${p.name}.`);
    const next = 1 - index;
    room.state.players[next].firstTurn = false;
    beginTurn(room, next);
  }

  function endTurnWithDiscardCheck(room, seatIndex) {
    const p = room.state.players[seatIndex];
    if (p.hand.length > 7) {
      room.pendingPrompt = {
        id: nextUid(),
        seatIndex,
        kind: 'modal',
        title: 'Límite de mano: elige una carta para descartar',
        sourceId: null,
        cancelable: false,
        publicOptions: p.hand.map(c => ({
          cardId: c.cardId,
          label: cardTemplate(c.cardId)?.name || c.cardId,
          detail: `${cardTemplate(c.cardId)?.kind === 'artifact' ? 'Artefacto' : 'Protocolo'} · coste ${cardTemplate(c.cardId)?.cost}`
        })),
        onChoice(idx) {
          const card = p.hand[idx];
          if (!card) return;
          p.hand.splice(idx, 1);
          p.discard.push(card);
          addLog(room, `${p.name} descarta ${cardTemplate(card.cardId)?.name || card.cardId} por el límite de mano.`);
          endTurnWithDiscardCheck(room, seatIndex);
        }
      };
      broadcastRoom(room);
      return;
    }
    finishTurnAuto(room);
  }

  function startMulliganPhase(room, firstPlayer) {
    const s0 = room.state.series.sides[0];
    const s1 = room.state.series.sides[1];
    const p0 = createMatchPlayer(0, { ...room.seats[0].loadout, team: s0.team, bannerId: s0.banner, counts: s0.mainCounts });
    const p1 = createMatchPlayer(1, { ...room.seats[1].loadout, team: s1.team, bannerId: s1.banner, counts: s1.mainCounts });
    drawCards(room, p0, STARTING_HAND_SIZE);
    drawCards(room, p1, STARTING_HAND_SIZE);
    room.state.players = [p0, p1];
    room.state.turn = 0;
    room.state.turnNumber = 0;
    room.state.activeIndex = firstPlayer;
    room.state.firstPlayer = firstPlayer;
    room.state.phase = 'mulligan';
    room.state.screen = 'mulligan';
    room.state.response = null;
    room.state.winner = null;
    room.state.finishMessage = '';
    room.state.battleCancelledTurn = null;
    room.state.logs = [];
    room.mulliganDone = [false, false];
    room.pendingPrompt = null;
    addLog(room, `Ambas Memorias de Datos se barajaron. Mano inicial: ${STARTING_HAND_SIZE} cartas.`, 'important');
    broadcastRoom(room);
  }

  function resolveCombatNow(room, resolvedChain) {
    const resp = room.state.response;
    if (!resp || resp.type !== 'attack') {
      room.state.response = null;
      broadcastRoom(room);
      return;
    }
    const attacker = resp.attacker.resonant;
    const defender = resp.defender.resonant;
    const attOwner = resp.attacker.owner;
    const defOwner = resp.defender.owner;

    room.state.response = null;

    const cancelled = resp.cancelled || room.state.battleCancelledTurn === room.state.turnNumber || attacker.dead || defender.dead;
    if (cancelled) {
      addLog(room, 'El ataque fue cancelado.', 'important');
    } else {
      defender.defendedCount = (defender.defendedCount || 0) + 1;
      attacker.combatsTurn = (attacker.combatsTurn || 0) + 1;
      defender.combatsTurn = (defender.combatsTurn || 0) + 1;

      if (attOwner.attacksDeclared === 1 && attOwner.banner?.id === BANNER.id) {
        attacker.atkCombat += 1;
        addLog(room, `${attOwner.banner.name}: ${attacker.template.name} obtiene +1 ATK.`);
      }
      if (attOwner.attacksDeclared === 1 && attacker.artifacts.some(a => a.cardId === 'karambit')) {
        attacker.atkCombat += 1;
      }

      const a = atkNow(room, attacker);
      const d = defNow(room, defender);
      let dmg = 0, target = null, targetOwner = null;
      if (a > d) {
        dmg = a - d;
        target = defender;
        targetOwner = defOwner;
      } else if (d > a) {
        dmg = d - a;
        target = attacker;
        targetOwner = attOwner;
      }

      if (target === defender && resp.preventRemaining > 0) {
        const prevented = Math.min(dmg, resp.preventRemaining);
        dmg -= prevented;
        addLog(room, `Se previenen ${prevented} puntos de daño.`);
      }

      addLog(room, a === d ? `Combate: ATK ${a} y DEF ${d}; no hay daño.` : `Combate: ATK ${a} contra DEF ${d}.`);
      if (target && dmg > 0) {
        applyDamage(room, target, dmg, targetOwner);
        if (room.state.screen !== 'game') return;
        const source = target === defender ? attacker : defender;
        if (!target.dead && !source.dead && source.artifacts.some(x => x.cardId === 'guanteletes-concentracion' && !x.used)) {
          const g = source.artifacts.find(x => x.cardId === 'guanteletes-concentracion' && !x.used);
          g.used = true;
          applyDesfase(room, target, true);
        }
      }
    }

    for (const pl of room.state.players) {
      for (const r of pl.team) {
        r.atkCombat = 0;
        r.defCombat = 0;
        r.provocation = false;
        if (!cancelled) r.defUntilCombatEnds = 0;
      }
    }
    if (room.state.battleCancelledTurn === room.state.turnNumber && room.state.phase === 'batalla') {
      room.state.phase = 'recuperacion';
      addLog(room, 'Fase Recuperación.');
    }
    broadcastRoom(room, resolvedChain);
  }

  function queueAttackResponse(room, link) {
    const response = room.state.response;
    response.chain.push(link);
    response.prioritySeat = room.state.players.indexOf(response.chain.getPriorityOwner());
  }

  async function resolvePassResponse(room) {
    const resp = room.state.response;
    if (!resp) return;
    if (resp.type === 'attack') {
      const result = resp.chain.pass();
      if (!resp.chain.isResolving()) {
        resp.prioritySeat = room.state.players.indexOf(resp.chain.getPriorityOwner());
        broadcastRoom(room);
        return;
      }
      room.state.busy = true;
      const links = await result;
      if (room.state.response !== resp) return;
      room.state.busy = false;
      const resolvedChain = links.length > 1 ? links.map(link => ({
        type: link.type,
        cardId: link.type === 'attack' ? resp.attacker.resonant.template.id : link.cardId,
        cancelled: link.type === 'attack' ? !!(resp.cancelled || room.state.battleCancelledTurn === room.state.turnNumber ||
          resp.attacker.resonant.dead || resp.defender.resonant.dead) : link.cancelled
      })) : undefined;
      resolveCombatNow(room, resolvedChain);
      return;
    }
    room.state.response = null;
    broadcastRoom(room);
  }

  function handleInGameAction(room, seatIndex, action) {
    if (room.pendingPrompt) {
      if (seatIndex !== room.pendingPrompt.seatIndex) {
        emitError(room.seats[seatIndex]?.ws, 'WAIT_PROMPT', 'El rival está resolviendo una selección.');
        return;
      }
      if (action.type === ACTION_TYPES.CHOOSE_TARGET && room.pendingPrompt.kind === 'target') {
        const valid = room.pendingPrompt.publicOptions.some(o => o.side === action.side && o.resonantId === action.resonantId);
        if (!valid) { emitError(room.seats[seatIndex]?.ws, 'INVALID_TARGET', 'Objetivo inválido.'); return; }
        const prompt = room.pendingPrompt;
        room.pendingPrompt = null;
        const res = room.state.players[action.side]?.team?.find(r => r.template.id === action.resonantId);
        prompt.onChoice(res, action.side);
        return;
      }
      if (action.type === ACTION_TYPES.CHOOSE_MODAL_OPTION && room.pendingPrompt.kind === 'modal') {
        if (!Number.isInteger(action.optionIndex) || action.optionIndex < 0 || action.optionIndex >= room.pendingPrompt.publicOptions.length) {
          emitError(room.seats[seatIndex]?.ws, 'INVALID_OPTION', 'Opción inválida.');
          return;
        }
        const prompt = room.pendingPrompt;
        room.pendingPrompt = null;
        prompt.onChoice(action.optionIndex);
        return;
      }
      emitError(room.seats[seatIndex]?.ws, 'PROMPT_OPEN', 'Debes completar primero la selección pendiente.');
      return;
    }

    if (action.type === ACTION_TYPES.CHOOSE_TARGET || action.type === ACTION_TYPES.CHOOSE_MODAL_OPTION) {
      emitError(room.seats[seatIndex]?.ws, 'NO_PROMPT', 'No hay ninguna selección pendiente.');
      return;
    }

    const v = validateAction(room.state, seatIndex, action);
    if (!v.ok) {
      emitError(room.seats[seatIndex]?.ws, v.code, v.reason);
      return;
    }

    const p = room.state.players[seatIndex];
    const opp = room.state.players[1 - seatIndex];

    switch (action.type) {
      case ACTION_TYPES.CONCEDE:
        finishGame(room, 1 - seatIndex, `${p.name} se retiró de la partida.`);
        return;

      case ACTION_TYPES.PLACE_ETHER: {
        const idx = p.hand.findIndex(c => c.uid === action.uid);
        const [card] = p.hand.splice(idx, 1);
        p.reserve.push(card);
        p.placedEther = true;
        addLog(room, `${p.name} coloca una carta como Ether.`);
        broadcastRoom(room);
        return;
      }

      case ACTION_TYPES.NEXT_PHASE: {
        const order = ['inicio', 'preparacion', 'batalla', 'recuperacion', 'final'];
        const canBattle = (room.state.turnNumber || 0) > 1;
        const next = order.slice(order.indexOf(room.state.phase) + 1).find(ph =>
          (canBattle || (ph !== 'batalla' && ph !== 'recuperacion')) &&
          (ph !== 'recuperacion' || room.state.phase === 'batalla')
        );
        if (next) {
          room.state.phase = next;
          addLog(room, `Fase ${next}.`);
          broadcastRoom(room);
        } else {
          endTurnWithDiscardCheck(room, seatIndex);
        }
        return;
      }

      case ACTION_TYPES.DECLARE_ATTACK: {
        const attacker = p.team.find(r => r.template.id === action.resonantId);
        const prov = alive(opp).filter(r => r.provocation && r.defendedCount < 2);
        const targets = prov.length ? prov : alive(opp).filter(r => r.defendedCount < 2);
        if (!targets.length) {
          emitError(room.seats[seatIndex]?.ws, 'NO_TARGETS', 'No quedan defensores disponibles este turno.');
          return;
        }
        if (!payAction(room, p, attacker, 0)) {
          emitError(room.seats[seatIndex]?.ws, 'NO_ETHER', 'No tienes suficiente Ether para pagar el peaje de Desfase.');
          return;
        }
        attacker.attackCount = (attacker.attackCount || 0) + 1;
        attacker.attacked = true;
        p.attacksDeclared += 1;
        addLog(room, `${attacker.template.name} declara ataque.`, 'important');
        room.pendingPrompt = {
          id: nextUid(),
          seatIndex,
          kind: 'target',
          title: `Elige defensor para ${attacker.template.name}`,
          cancelable: false,
          publicOptions: targets.map(t => ({ side: 1 - seatIndex, resonantId: t.template.id })),
          onChoice(defender) {
            room.state.response = {
              type: 'attack',
              attacker: { owner: p, resonant: attacker },
              defender: { owner: opp, resonant: defender },
              preventRemaining: 0,
              cancelled: false,
              chain: createChain({ state: { players: room.state.players } })
            };
            queueAttackResponse(room, { type: 'attack', owner: p });
            addLog(room, `${attacker.template.name} ataca a ${defender.template.name}.`);
            broadcastRoom(room);
          }
        };
        broadcastRoom(room);
        return;
      }

      case ACTION_TYPES.PASS_RESPONSE:
        resolvePassResponse(room);
        return;

      case ACTION_TYPES.PLAY_CARD: {
        const cardIdx = p.hand.findIndex(c => c.uid === action.uid);
        const card = p.hand[cardIdx];
        const tpl = cardTemplate(card.cardId);
        if (tpl.kind === 'artifact') {
          const validHosts = alive(p).filter(r => DeckRules.equipChoices(r, tpl.id).length > 0);
          if (!validHosts.length) {
            emitError(room.seats[seatIndex]?.ws, 'NO_EQUIP_SLOT', 'No hay un Resonante que pueda equipar ese Artefacto.');
            return;
          }
          if (availableEther(p) < effectiveCost(room, p, tpl)) {
            emitError(room.seats[seatIndex]?.ws, 'NO_ETHER', 'No tienes suficiente Ether.');
            return;
          }

          const equipArtifact = (host, replaceUid) => {
            const handIndex = p.hand.findIndex(c => c.uid === card.uid);
            if (handIndex < 0 || host.dead || !DeckRules.equipChoices(host, tpl.id).includes(replaceUid)) {
              broadcastRoom(room);
              emitError(room.seats[seatIndex]?.ws, 'INVALID_EQUIPMENT', 'El Artefacto ya no se puede equipar de esa forma.');
              return;
            }
            if (!pay(p, effectiveCost(room, p, tpl))) {
              broadcastRoom(room);
              emitError(room.seats[seatIndex]?.ws, 'NO_ETHER', 'No tienes suficiente Ether.');
              return;
            }
            if (replaceUid !== null) {
              const oldIndex = host.artifacts.findIndex(a => a.uid === replaceUid);
              const [old] = host.artifacts.splice(oldIndex, 1);
              p.discard.push({ uid: old.uid, cardId: old.cardId });
              addLog(room, `${cardTemplate(old.cardId).name} se destruye para equipar ${tpl.name}.`);
            }
            p.hand.splice(handIndex, 1);
            host.artifacts.push({ uid: card.uid, cardId: card.cardId, used: false });
            addLog(room, `${p.name} equipa ${tpl.name} en ${host.template.name}.`, 'good');
            broadcastRoom(room);
          };

          room.pendingPrompt = {
            id: nextUid(),
            seatIndex,
            kind: 'target',
            title: `Elige Resonante para equipar ${tpl.name}`,
            cancelable: false,
            publicOptions: validHosts.map(h => ({ side: seatIndex, resonantId: h.template.id })),
            onChoice(host) {
              const choices = DeckRules.equipChoices(host, tpl.id);
              if (choices.length <= 1) {
                equipArtifact(host, choices[0]);
                return;
              }
              room.pendingPrompt = {
                id: nextUid(),
                seatIndex,
                kind: 'modal',
                title: `Vincular a ${host.template.name}`,
                sourceId: tpl.id,
                cancelable: false,
                publicOptions: choices.map(replaceUid => {
                  if (replaceUid === null) {
                    return { label: 'Usar el espacio disponible', detail: 'Conserva los Artefactos que ya tiene.' };
                  }
                  const old = host.artifacts.find(a => a.uid === replaceUid);
                  return {
                    cardId: old.cardId,
                    label: `Reemplazar ${cardTemplate(old.cardId).name}`,
                    detail: 'Se destruye y va al Descarte antes de equipar la nueva carta.'
                  };
                }),
                onChoice(index) {
                  equipArtifact(host, choices[index]);
                }
              };
              broadcastRoom(room);
            }
          };
          broadcastRoom(room);
          return;
        }

        const attackResponse = room.state.response?.type === 'attack' ? room.state.response : null;
        const convergenceBarrier = tpl.id === 'barrera-convergencia';
        const phasedDefense = tpl.id === 'defensa-desfasada';
        const phasedTargets = phasedDefense
          ? [1 - seatIndex, seatIndex].flatMap(side => alive(room.state.players[side])
              .filter(r => r.desfase).map(r => ({ side, resonantId: r.template.id })))
          : [];
        if (phasedDefense && !phasedTargets.length) {
          emitError(room.seats[seatIndex]?.ws, 'INVALID_TARGET', 'Defensa Desfasada necesita un Resonante con Desfase.');
          return;
        }
        const freeChannels = alive(p).filter(r => !r.channel && !r.silenced && !(r.freezeLockedUntil >= room.state.turnNumber));
        if (!freeChannels.length) {
          emitError(room.seats[seatIndex]?.ws, 'NO_CHANNEL', 'Necesitas un Resonante con Canal disponible.');
          return;
        }
        const defender = attackResponse?.defender?.resonant;
        const affordableChannels = freeChannels.filter(r => availableEther(p) >= effectiveCost(room, p, tpl, r));
        const channeler = convergenceBarrier && affordableChannels.includes(defender) ? defender : affordableChannels[0];
        if (!channeler) {
          emitError(room.seats[seatIndex]?.ws, 'NO_ETHER', 'No tienes suficiente Ether para este Protocolo.');
          return;
        }
        const cost = effectiveCost(room, p, tpl, channeler);
        const channelProtocol = () => {
          payAction(room, p, channeler, Math.max(0, cost - tax(channeler)));
          p.hand.splice(cardIdx, 1);
          channeler.channel = card;
          p.nextDiscount = 0;
          channeler.nextDiscount = 0;
        };

        if (attackResponse) {
          const declareResponse = resolve => {
            channelProtocol();
            queueAttackResponse(room, { owner: p, channeler, card, resolve });
            addLog(room, `${p.name} añade ${tpl.name} a la cadena.`, 'important');
            broadcastRoom(room);
          };
          if (tpl.id === 'sello-desfase' || phasedDefense) {
            room.pendingPrompt = {
              id: nextUid(),
              seatIndex,
              kind: 'target',
              title: `Objetivo para ${tpl.name}`,
              cancelable: false,
              publicOptions: phasedDefense ? phasedTargets : alive(opp).map(r => ({ side: 1 - seatIndex, resonantId: r.template.id })),
              onChoice(target) {
                declareResponse(() => {
                  if (phasedDefense) target.defUntilCombatEnds = (target.defUntilCombatEnds || 0) - 2;
                  else applyDesfase(room, target, true);
                });
              }
            };
            broadcastRoom(room);
            return;
          }
          declareResponse(() => {
            if (tpl.id === 'cobertura') {
              defender.defCombat += defender.artifacts.length ? 2 : 1;
              addLog(room, `${tpl.name}: ${defender.template.name} obtiene DEF adicional.`);
            } else if (tpl.id === 'escudo-ultima') {
              attackResponse.preventRemaining = 4;
              addLog(room, `${tpl.name}: previene hasta 4 puntos de daño.`);
            } else if (convergenceBarrier) {
              channeler.defUntilCombatEnds = (channeler.defUntilCombatEnds || 0) + 3;
            }
          });
          return;
        }

        channelProtocol();

        const finishProtocol = () => {
          if (tpl.speed !== 'Permanente' && channeler.channel === card) {
            channeler.channel = null;
            p.discard.push(card);
          }
        };

        if (convergenceBarrier) channeler.defUntilCombatEnds = (channeler.defUntilCombatEnds || 0) + 3;
        if (phasedDefense) {
          room.pendingPrompt = {
            id: nextUid(),
            seatIndex,
            kind: 'target',
            title: `Objetivo para ${tpl.name}`,
            cancelable: false,
            publicOptions: phasedTargets,
            onChoice(target) {
              target.defUntilCombatEnds = (target.defUntilCombatEnds || 0) - 2;
              addLog(room, `${p.name} resuelve ${tpl.name} sobre ${target.template.name}.`, 'good');
              finishProtocol();
              broadcastRoom(room);
            }
          };
          broadcastRoom(room);
          return;
        }

        if (tpl.id === 'sabotaje') {
          const eligible = new Map();
          for (const candidate of opp.deck) {
            const artifact = cardTemplate(candidate.cardId);
            if (artifact?.kind === 'artifact' && artifact.cost <= 2) {
              eligible.set(artifact.id, artifact);
            }
          }
          const choices = [...eligible.values()];
          const resolveSabotage = artifact => {
            const index = artifact ? opp.deck.findIndex(candidate => candidate.cardId === artifact.id) : -1;
            if (index >= 0) {
              opp.discard.push(...opp.deck.splice(index, 1));
              addLog(room, `${p.name} usa Sabotaje: envía ${artifact.name} del mazo rival al Descarte.`, 'important');
            } else {
              addLog(room, 'Sabotaje no encuentra un Artefacto válido en el mazo rival.');
            }
            opp.deck = shuffleCrypto(opp.deck);
            addLog(room, 'El juego baraja la Memoria de Datos rival.');
            finishProtocol();
          };

          if (!choices.length) {
            resolveSabotage();
          } else {
            room.pendingPrompt = {
              id: nextUid(),
              seatIndex,
              kind: 'modal',
              title: 'Sabotaje: elige un Artefacto rival de coste 2 o menos',
              sourceId: tpl.id,
              cancelable: false,
              publicOptions: choices.map(artifact => ({
                cardId: artifact.id,
                label: artifact.name,
                detail: `Coste ${artifact.cost} · se enviará al Descarte`
              })),
              onChoice(index) {
                resolveSabotage(choices[index]);
                broadcastRoom(room);
              },
              onTimeout() {
                resolveSabotage(choices[crypto.randomInt(choices.length)]);
              }
            };
          }
          broadcastRoom(room);
          return;
        }

        if (tpl.id === 'fuego' || tpl.id === 'sello-desfase' || tpl.id === 'herida-voluntaria' || tpl.id === 'embate-igneo' || tpl.id === 'levantamiento-de-marea') {
          const targetOwnerIdx = (tpl.id === 'sello-desfase' || tpl.id === 'embate-igneo') ? 1 - seatIndex : seatIndex;
          const pool = alive(room.state.players[targetOwnerIdx]);
          if (!pool.length) { finishProtocol(); broadcastRoom(room); return; }
          if (tpl.id === 'herida-voluntaria') {
            applyDamage(room, channeler, 1, p);
            if (!channeler.dead) channeler.atkTurn += 2;
            addLog(room, `${tpl.name}: ${channeler.template.name} obtiene +2 ATK este turno.`);
            finishProtocol();
            if (room.state.screen === 'game') broadcastRoom(room);
            return;
          }
          room.pendingPrompt = {
            id: nextUid(),
            seatIndex,
            kind: 'target',
            title: `Objetivo para ${tpl.name}`,
            cancelable: false,
            publicOptions: pool.map(t => ({ side: targetOwnerIdx, resonantId: t.template.id })),
            onChoice(targetRes) {
              if (tpl.id === 'fuego') targetRes.atkTurn += targetRes.artifacts.length ? 2 : 1;
              else if (tpl.id === 'sello-desfase') applyDesfase(room, targetRes, true);
              else if (tpl.id === 'embate-igneo') targetRes.burnCounters = Math.min(MAX_BURNS, (targetRes.burnCounters || 0) + 1);
              else if (tpl.id === 'levantamiento-de-marea') targetRes.int = Math.min(targetRes.template.maxInt, targetRes.int + 2);
              addLog(room, `${p.name} resuelve ${tpl.name} sobre ${targetRes.template.name}.`, 'good');
              finishProtocol();
              broadcastRoom(room);
            }
          };
          broadcastRoom(room);
          return;
        }

        if (tpl.id === 'actualizacion') {
          if (p.deck.length < 2) { finishProtocol(); finishGame(room, 1 - seatIndex, `${p.name} no pudo completar el robo.`); return; }
          drawCards(room, p, 2);
          room.pendingPrompt = {
            id: nextUid(),
            seatIndex,
            kind: 'modal',
            title: 'Actualización de Software: descarta 1 carta',
            sourceId: tpl.id,
            cancelable: false,
            publicOptions: p.hand.map(c => ({
              cardId: c.cardId,
              label: cardTemplate(c.cardId)?.name || c.cardId,
              detail: `Coste ${cardTemplate(c.cardId)?.cost}`
            })),
            onChoice(idx) {
              const discarded = p.hand.splice(idx, 1)[0];
              if (discarded) p.discard.push(discarded);
              addLog(room, `${p.name} resuelve ${tpl.name}.`);
              finishProtocol();
              broadcastRoom(room);
            }
          };
          broadcastRoom(room);
          return;
        }

        addLog(room, `${p.name} resuelve ${tpl.name}.`);
        finishProtocol();
        broadcastRoom(room);
        return;
      }

      case ACTION_TYPES.RESPOND_ABILITY: {
        const resp = room.state.response;
        if (resp?.type !== 'attack' || resp.defender.owner !== p) {
          emitError(room.seats[seatIndex]?.ws, 'INVALID_RESPONSE_KIND', 'Esta habilidad requiere defender el ataque.');
          return;
        }
        const def = resp.defender.resonant;
        if (action.kind === 'escudo-cinetico') {
          const art = def.artifacts.find(a => a.cardId === 'escudo-cinetico' && !a.used);
          if (art && payAction(room, p, def, 1)) {
            art.used = true;
            queueAttackResponse(room, { type: 'ability', cardId: action.kind, owner: p, resolve() {
              def.defCombat += 1;
              addLog(room, `${p.name} activa Escudo Cinético (+1 DEF).`, 'good');
            } });
            addLog(room, `${p.name} añade Escudo Cinético a la cadena.`);
            broadcastRoom(room);
            return;
          }
        } else if (action.kind === 'darek') {
          const darek = alive(p).find(r => r.template.id === 'darek' && !r.abilityUsed);
          if (darek && payAction(room, p, darek, 1)) {
            darek.abilityUsed = true;
            queueAttackResponse(room, { type: 'ability', cardId: action.kind, owner: p, resolve() {
              def.defCombat += def.artifacts.length ? 2 : 1;
              addLog(room, `Darek protege a ${def.template.name}.`, 'good');
            } });
            addLog(room, `${p.name} añade la habilidad de Darek a la cadena.`);
            broadcastRoom(room);
            return;
          }
        }
        emitError(room.seats[seatIndex]?.ws, 'INVALID_RESPONSE_KIND', 'La habilidad seleccionada no está disponible.');
        return;
      }

      case ACTION_TYPES.ACTIVATE_ARTIFACT: {
        const r = p.team.find(x => x.template.id === action.resonantId);
        const a = r?.artifacts?.find(x => (action.uid ? x.uid === action.uid : x.cardId === action.cardId) && !x.used);
        if (a && payAction(room, p, r, 1)) {
          a.used = true;
          if (a.cardId === 'arnes') r.defTurn += 1;
          if (a.cardId === 'dron') r.int = Math.min(r.template.maxInt, r.int + 1);
          addLog(room, `${p.name} activa ${cardTemplate(a.cardId)?.name || a.cardId}.`, 'good');
        }
        broadcastRoom(room);
        return;
      }

      case ACTION_TYPES.ACTIVATE_ABILITY: {
        const r = p.team.find(x => x.template.id === action.resonantId);
        if (r && !r.abilityUsed && r.template.id === 'ashira') {
          r.abilityUsed = true;
          applyDamage(room, r, 1, p);
          if (!r.dead) r.atkTurn += 2;
          addLog(room, `Ashira obtiene +2 ATK este turno.`, 'good');
        }
        broadcastRoom(room);
        return;
      }

      case ACTION_TYPES.RETIRE_PERMANENT: {
        const r = p.team.find(x => x.template.id === action.resonantId);
        if (r?.channel && cardTemplate(r.channel.cardId)?.speed === 'Permanente') {
          p.discard.push(r.channel);
          r.channel = null;
          addLog(room, `${p.name} retira su Protocolo Permanente.`);
        }
        broadcastRoom(room);
        return;
      }
    }
  }

  function handleRoomMessage(ws, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { emitError(ws, 'INVALID_JSON', 'Mensaje JSON inválido.'); return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'CREATE_ROOM') {
      const check = validatePlayerLoadout(msg);
      if (!check.ok) { emitError(ws, check.code, check.message); return; }
      const code = generateRoomCode(rooms);
      const reconnectToken = crypto.randomBytes(16).toString('hex');
      const format = msg.format === 'bo3' ? 'bo3' : 'bo1';
      const room = {
        code,
        status: 'waiting',
        seats: [
          { ws, loadout: check.loadout, reconnectToken, disconnectedAt: null },
          { ws: null, loadout: null, reconnectToken: null, disconnectedAt: null }
        ],
        rpsMoves: [null, null],
        mulliganDone: [false, false],
        pendingPrompt: null,
        turnTimer: null,
        responseTimer: null,
        idleTimer: null,
        turnDeadline: null,
        responseDeadline: null,
        state: {
          screen: 'pvp-lobby',
          matchFormat: format,
          viewerIndex: 0,
          players: null,
          logs: [],
          turnNumber: 0,
          activeIndex: 0
        }
      };
      rooms.set(code, room);
      socketToSeat.set(ws, { code, seatIndex: 0 });
      ws.sendJson({ type: 'ROOM_CREATED', code, seatIndex: 0, reconnectToken });
      scheduleIdleCleanup(room);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'JOIN_ROOM') {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) { emitError(ws, 'ROOM_NOT_FOUND', 'No existe ninguna sala activa con ese código.'); return; }
      if (room.seats[1].loadout) { emitError(ws, 'ROOM_FULL', 'La sala ya tiene 2 jugadores.'); return; }
      const check = validatePlayerLoadout(msg);
      if (!check.ok) { emitError(ws, check.code, check.message); return; }
      const reconnectToken = crypto.randomBytes(16).toString('hex');
      room.seats[1] = { ws, loadout: check.loadout, reconnectToken, disconnectedAt: null };
      socketToSeat.set(ws, { code, seatIndex: 1 });
      if (room.idleTimer) { clearTimeout(room.idleTimer); room.idleTimer = null; }

      const l0 = room.seats[0].loadout;
      const l1 = room.seats[1].loadout;
      room.status = 'active';
      room.rpsMoves = [null, null];
      room.state.series = Series.createSeries({
        format: room.state.matchFormat,
        sides: [
          { deckId: l0.deckId, team: l0.team, bench: l0.bench, banner: l0.bannerId, banners: l0.banners, mainCounts: l0.counts, sideCounts: l0.sideCounts },
          { deckId: l1.deckId, team: l1.team, bench: l1.bench, banner: l1.bannerId, banners: l1.banners, mainCounts: l1.counts, sideCounts: l1.sideCounts }
        ]
      });
      room.state.screen = 'turn-order';
      room.state.turnOrder = { winner: null, firstPlayer: null, revealing: false, aiDifficulty: 'normal', resumeSeries: false };
      ws.sendJson({ type: 'ROOM_JOINED', code, seatIndex: 1, reconnectToken });
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'RECONNECT_ROOM') {
      const code = String(msg.code || '').trim().toUpperCase();
      const token = String(msg.reconnectToken || '');
      const room = rooms.get(code);
      if (!room) { emitError(ws, 'ROOM_NOT_FOUND', 'La sala ya no existe.'); return; }
      const seatIndex = room.seats.findIndex(s => s.reconnectToken && s.reconnectToken === token);
      if (seatIndex < 0) { emitError(ws, 'INVALID_RECONNECT', 'Token de reconexión inválido.'); return; }
      room.seats[seatIndex].ws = ws;
      room.seats[seatIndex].disconnectedAt = null;
      socketToSeat.set(ws, { code, seatIndex });
      ws.sendJson({ type: 'ROOM_RECONNECTED', code, seatIndex, reconnectToken: token });
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'LEAVE_ROOM') {
      const ref = socketToSeat.get(ws);
      if (!ref) return;
      const room = rooms.get(ref.code);
      socketToSeat.delete(ws);
      if (!room) return;
      if (room.state.screen === 'game' || room.state.screen === 'mulligan' || room.state.screen === 'turn-order') {
        if (room.state.players) {
          finishGame(room, 1 - ref.seatIndex, `${room.state.players[ref.seatIndex].name} abandonó la sala.`);
        } else {
          room.status = 'closed';
        }
      }
      room.seats[ref.seatIndex].ws = null;
      if (!room.seats[1].loadout) {
        clearTimers(room);
        rooms.delete(room.code);
        return;
      }
      scheduleIdleCleanup(room);
      return;
    }

    if (msg.type === 'MATCH_ACTION') {
      const ref = socketToSeat.get(ws);
      if (!ref) { emitError(ws, 'NOT_IN_ROOM', 'No estás dentro de una sala activa.'); return; }
      const room = rooms.get(ref.code);
      if (!room) { emitError(ws, 'ROOM_NOT_FOUND', 'Sala no encontrada.'); return; }
      const seatIndex = ref.seatIndex;
      const action = msg.action || {};

      if (action.type === ACTION_TYPES.RPS_MOVE) {
        if (room.state.screen !== 'turn-order' || room.state.turnOrder?.winner !== null) {
          emitError(ws, 'INVALID_SCREEN', 'La ronda de Piedra, Papel o Tijeras no está abierta.');
          return;
        }
        if (!TURN_ORDER_MOVES.includes(action.move)) {
          emitError(ws, 'INVALID_MOVE', 'Jugada inválida.');
          return;
        }
        if (room.rpsMoves[seatIndex]) return;
        room.lastRpsDraw = null;
        room.rpsMoves[seatIndex] = action.move;
        if (room.rpsMoves[0] && room.rpsMoves[1]) {
          const i0 = TURN_ORDER_MOVES.indexOf(room.rpsMoves[0]);
          const i1 = TURN_ORDER_MOVES.indexOf(room.rpsMoves[1]);
          const diff = (i0 - i1 + 3) % 3;
          if (diff === 0) {
            room.lastRpsDraw = [room.rpsMoves[0], room.rpsMoves[1]];
            room.rpsMoves = [null, null];
            room.state.turnOrder.winner = null;
          } else {
            room.state.turnOrder.winner = diff === 1 ? 0 : 1;
          }
        }
        broadcastRoom(room);
        return;
      }

      if (action.type === ACTION_TYPES.CHOOSE_FIRST_PLAYER) {
        const order = room.state.turnOrder;
        if (room.state.screen !== 'turn-order' || !order || order.winner !== seatIndex) {
          emitError(ws, 'NOT_WINNER', 'Solo quien ganó la ronda elige quién empieza.');
          return;
        }
        if (action.choice !== 'start' && action.choice !== 'cede') {
          emitError(ws, 'INVALID_CHOICE', 'Elección inválida.');
          return;
        }
        const firstPlayer = action.choice === 'start' ? seatIndex : 1 - seatIndex;
        if (order.resumeSeries && room.state.series) {
          Series.applyDrawTurnOrder(room.state.series, firstPlayer);
        }
        room.state.turnOrder = null;
        startMulliganPhase(room, firstPlayer);
        return;
      }

      if (action.type === ACTION_TYPES.CONFIRM_MULLIGAN) {
        if (room.state.screen !== 'mulligan' || room.mulliganDone[seatIndex]) return;
        const p = room.state.players[seatIndex];
        const cardUids = Array.isArray(action.cardUids) ? action.cardUids : [];
        const handSet = new Set(p.hand.map(c => c.uid));
        if (cardUids.some(u => !handSet.has(u))) {
          emitError(ws, 'INVALID_CARD', 'Algunas cartas de mulligan no están en tu mano.');
          return;
        }
        if (cardUids.length) {
          const uidSet = new Set(cardUids);
          const returned = p.hand.filter(c => uidSet.has(c.uid));
          p.hand = p.hand.filter(c => !uidSet.has(c.uid));
          p.deck = shuffleCrypto([...p.deck, ...returned]);
          drawCards(room, p, returned.length);
          addLog(room, `${p.name} cambia ${returned.length} carta(s) en Mulligan.`);
        } else {
          addLog(room, `${p.name} conserva su mano inicial.`);
        }
        room.mulliganDone[seatIndex] = true;
        if (room.mulliganDone[0] && room.mulliganDone[1]) {
          room.state.mulliganUsed = true;
          room.state.matchStartedAt = Date.now();
          room.state.screen = 'game';
          beginTurn(room, room.state.firstPlayer);
        } else {
          broadcastRoom(room);
        }
        return;
      }

      if (action.type === ACTION_TYPES.NEXT_SERIES_GAME) {
        if (room.state.screen !== 'finished' || !room.state.series || room.state.series.winner !== null) return;
        if (Series.needsTurnOrderTiebreak(room.state.series)) {
          room.rpsMoves = [null, null];
          room.state.turnOrder = { winner: null, firstPlayer: null, revealing: false, aiDifficulty: 'normal', resumeSeries: true };
          room.state.screen = 'turn-order';
          broadcastRoom(room);
          return;
        }
        if (room.state.series.nextFirstPlayer !== null) {
          startMulliganPhase(room, room.state.series.nextFirstPlayer);
        }
        return;
      }

      if (action.type === ACTION_TYPES.APPLY_SIDEBOARD) {
        const res = Series.applyLoserAdjustments(room.state.series, seatIndex, action);
        if (!res.ok) { emitError(ws, 'INVALID_SIDEBOARD', res.errors.join(' ')); return; }
        startMulliganPhase(room, room.state.series.nextFirstPlayer);
        return;
      }

      handleInGameAction(room, seatIndex, action);
    }
  }

  function handleConnection(ws) {
    ws.on('message', raw => handleRoomMessage(ws, raw));
    ws.on('close', () => {
      const ref = socketToSeat.get(ws);
      socketToSeat.delete(ws);
      if (!ref) return;
      const room = rooms.get(ref.code);
      if (!room) return;
      const seat = room.seats[ref.seatIndex];
      if (seat && seat.ws === ws) {
        seat.ws = null;
        seat.disconnectedAt = Date.now();
        broadcastRoom(room);
        scheduleIdleCleanup(room);
      }
    });
  }

  function dispose() {
    for (const room of rooms.values()) {
      clearTimers(room);
      if (room.idleTimer) clearTimeout(room.idleTimer);
    }
    rooms.clear();
    socketToSeat.clear();
  }

  return {
    rooms,
    TURN_TIMEOUT_MS,
    RESPONSE_TIMEOUT_MS,
    DISCONNECT_GRACE_MS,
    validatePlayerLoadout,
    handleConnection,
    dispose
  };
}

module.exports = { createPvpRoomManager };
