'use strict';

const Catalog = require('../src/data/catalog.js');
const DeckRules = require('../src/engine/deck-rules.js');
const createChain = require('../src/engine/chain.js');
const createEthari = require('../src/factions/ethari.js');
const createCombat = require('../src/engine/combat.js');
const createAI = require('../src/ai/ai.js');

const {
  BANNER, DECKS, STARTING_HAND_SIZE,
  bannerTemplate, resTemplate, cardTemplate, artifactInfo
} = Catalog;
const { defaultDeckConfig, canEquip, equipChoices, replacementChoices } = DeckRules;

const REACTIVE_TRACK_IDS = new Set([
  'propulsor', 'cobertura', 'escudo-ultima',
  'barrera-convergencia', 'desfase-realidad',
  'interferencia', 'contrafase', 'darek', 'escudo-cinetico', 'aethyr'
]);

function createRng(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state += 0x6D2B79F5;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

const clone = value => JSON.parse(JSON.stringify(value));

function createHeadlessMatch({ firstIndex = 0, difficulty = 'hard', seed = 1, telemetry }) {
  const rng = createRng(seed);
  let idSequence = 0;
  let match = null;

  const uid = () => `s${++idSequence}`;
  const instance = id => ({ uid: uid(), cardId: id });
  const alive = p => p.team.filter(r => !r.dead);
  const ownArtifactResonants = p => alive(p).filter(r => r.artifacts.length > 0);
  const totalArtifacts = p => alive(p).reduce((n, r) => n + r.artifacts.length, 0);
  const availableEther = p => p.reserve.length;
  const canEnterBattle = () => match.turnNumber > 1;
  const addLog = (message, kind = '') => {
    match.logs.unshift({ message, kind });
    if (match.logs.length > 30) match.logs.length = 30;
  };
  const render = () => {};
  const shuffleDeck = p => shuffleWithRng(p.deck, rng);

  function makeDeck(deckId) {
    const definition = DECKS.find(deck => deck.id === deckId && deck.ready);
    const config = defaultDeckConfig(definition);
    const cards = [...definition.artifacts, ...definition.protocols].flatMap(id =>
      Array.from({ length: config.counts[id] || 0 }, () => instance(id))
    );
    return shuffleWithRng(cards, rng);
  }

  function makePlayer(name, deckId) {
    const definition = DECKS.find(deck => deck.id === deckId);
    const activeBanner = bannerTemplate(definition.banners[0]);
    return {
      name,
      isAI: true,
      difficulty,
      deckId,
      team: definition.aiTeam.map(id => ({
        template: clone(resTemplate(id)),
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
      })),
      deck: makeDeck(deckId),
      hand: [],
      discard: [],
      removed: [],
      reserve: [],
      exhausted: [],
      banner: activeBanner ? clone(activeBanner) : null,
      placedEther: false,
      attacksDeclared: 0,
      firstTurn: true
    };
  }

  function finishGame(winnerIndex, reason, message) {
    if (match.screen === 'finished') return;
    match.screen = 'finished';
    match.winnerIndex = winnerIndex;
    match.winnerFaction = winnerIndex === null ? 'timeout' : match.players[winnerIndex].deckId;
    match.winReason = reason;
    match.finishMessage = message;
    match.busy = false;
    match.response = null;
  }

  function checkVictory() {
    for (let i = 0; i < match.players.length; i++) {
      if (match.players[i].team.filter(r => r.dead).length >= 3) {
        finishGame(1 - i, 'defeat', `${match.players[1 - i].name} derrota al tercer Resonante rival.`);
        return true;
      }
    }
    return false;
  }

  function draw(p, n) {
    const drawn = [];
    for (let i = 0; i < n && p.deck.length; i++) drawn.push(p.deck.shift());
    p.hand.push(...drawn);
    return drawn.length;
  }

  function drawOrLose(p, n) {
    const got = draw(p, n);
    if (got < n) {
      finishGame(1 - match.players.indexOf(p), 'deckout', `${p.name} pierde por agotamiento.`);
      return false;
    }
    return true;
  }

  function pay(p, cost) {
    if (availableEther(p) < cost) return false;
    p.exhausted.push(...p.reserve.splice(0, cost));
    return true;
  }

  function placeEther(p, card) {
    if (p.placedEther || !card) return false;
    const i = p.hand.findIndex(c => c.uid === card.uid);
    if (i < 0) return false;
    p.reserve.push(p.hand.splice(i, 1)[0]);
    p.placedEther = true;
    return true;
  }

  function removeFromHand(p, c) {
    const i = p.hand.findIndex(x => x.uid === c.uid);
    return i >= 0 ? p.hand.splice(i, 1)[0] : null;
  }

  function moveToDiscard(p, c) {
    p.discard.push(c);
  }

  function equip(p, res, card, free = false, replaceUid = null) {
    const a = cardTemplate(card.cardId);
    if (replaceUid ? !replacementChoices(res, a.id).includes(replaceUid) : !canEquip(res, a.id)) return false;
    if (!free && !pay(p, a.cost)) return false;
    if (replaceUid) {
      const index = res.artifacts.findIndex(x => x.uid === replaceUid);
      const old = res.artifacts.splice(index, 1)[0];
      p.discard.push({ uid: old.uid, cardId: old.cardId });
    }
    res.artifacts.push({ uid: card.uid, cardId: a.id, used: false });
    const index = p.hand.findIndex(c => c.uid === card.uid);
    if (index >= 0) p.hand.splice(index, 1);
    telemetry.recordCardPlay(a.id);
    return true;
  }

  const combatRef = r => ({ side: match.players.findIndex(p => p.team.includes(r)), id: r.template.id });
  const countedChannels = new Set();

  function trackChanneledProtocols() {
    for (const player of match.players) {
      for (const resonant of player.team) {
        const ch = resonant.channel;
        if (ch && ch.uid && !countedChannels.has(ch.uid)) {
          countedChannels.add(ch.uid);
          telemetry.recordCardPlay(ch.cardId);
          if (REACTIVE_TRACK_IDS.has(ch.cardId)) telemetry.recordReactive(ch.cardId);
        }
      }
    }
  }

  async function payThenPlay(p, cost, deploy, resolve) {
    if (match.cardSequence) return false;
    if (availableEther(p) < cost) return false;
    match.cardSequence = true;
    try {
      for (let i = 0; i < cost; i++) {
        if (match.screen !== 'game') return false;
        pay(p, 1);
      }
      if (match.screen !== 'game') return false;
      await deploy();
      trackChanneledProtocols();
      if (match.screen !== 'game') return false;
      resolve?.();
      return true;
    } finally {
      match.cardSequence = false;
    }
  }

  async function showResonantAbility(p, r) {
    if (r.dead) return false;
    if (match.response?.type === 'attack' && (r.template.id === 'darek' || r.template.id === 'aethyr')) {
      telemetry.recordReactive(r.template.id);
    }
    return true;
  }

  async function showArtifactAbility(p, r, a) {
    if (r.dead || !r.artifacts.includes(a)) return false;
    if (match.response?.type === 'attack' && (a.cardId === 'propulsor' || a.cardId === 'escudo-cinetico')) {
      telemetry.recordReactive(a.cardId);
    }
    return true;
  }

  async function showBannerAbility(p) {
    return Boolean(p.banner);
  }

  async function activatePaidArtifact(p, r, a, baseCost, applyEffect, payExtra) {
    const cost = ethari.costAction(p, r, baseCost);
    if (availableEther(p) < cost || !await showArtifactAbility(p, r, a)) return false;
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
    const res = match.response?.defender.resonant;
    if (!res) return;
    const t = cardTemplate(card.cardId);
    if (t.id === 'cobertura') {
      res.defCombat += res.artifacts.length ? 2 : 1;
    } else {
      match.response.preventRemaining = 4;
      if (res.artifacts.length >= 2 && !drawOrLose(p, 1)) return;
    }
    finishProtocol(p, card);
  }

  function resolveProtocol(p, card) {
    const t = cardTemplate(card.cardId);
    if (t.id === 'actualizacion') {
      if (!drawOrLose(p, 2)) return;
      const discard = ai.chooseAIDiscard(p);
      if (discard) { removeFromHand(p, discard); moveToDiscard(p, discard); }
      finishProtocol(p, card);
      return;
    }
    if (t.id === 'cobertura' || t.id === 'escudo-ultima') {
      useDefenseProtocol(p, card);
      return;
    }
    if (t.id === 'interferencia') {
      if (match.response?.type === 'protocol' && match.response.opponent === p && match.response.targetedArtifactAlly && !match.response.cancelled) {
        chain.cancelLink(match.response, 'interferencia');
      }
      finishProtocol(p, card);
      return;
    }
    finishProtocol(p, card);
  }

  function playCard(p, card, options = {}) {
    const t = cardTemplate(card.cardId);
    if (!t || !p.hand.some(x => x.uid === card.uid)) return Promise.resolve(false);
    const channels = t.faction === 'Ethari' ? ethari.channels(p, t) : alive(p).filter(r => !r.channel && !r.silenced);
    if (!channels.length) return Promise.resolve(false);
    const channeler = channels.sort((a, b) => effectiveCost(p, t, a) - effectiveCost(p, t, b))[0];
    if (!channeler || channeler.dead || channeler.channel || channeler.silenced) return Promise.resolve(false);
    if (t.faction === 'Ethari') return ethari.play(p, card, channeler);
    return payThenPlay(
      p,
      options.free ? 0 : effectiveCost(p, t, channeler),
      () => {
        if (ethari.tax(channeler)) channeler.desfasePaid = true;
        removeFromHand(p, card);
        channeler.channel = { uid: card.uid, cardId: t.id };
      },
      () => resolveProtocol(p, card)
    );
  }

  function defeat(r, owner) {
    if (r.dead) return;
    r.dead = true;
    r.burnCounters = 0;
    r.frostCounters = 0;
    for (const a of r.artifacts) owner.discard.push({ uid: a.uid, cardId: a.cardId });
    r.artifacts = [];
    if (r.channel) { owner.discard.push({ uid: r.channel.uid, cardId: r.channel.cardId }); r.channel = null; }
    owner.reserve.push({ uid: uid(), cardId: `res-${r.template.id}`, isResonant: true });
    checkVictory();
  }

  function applyDamage(target, amount, owner) {
    const actual = Math.max(0, amount);
    target.int = Math.max(0, target.int - actual);
    target.damageThisTurn += actual;
    if (target.int === 0) defeat(target, owner);
  }

  const ask = (_title, options, callback) => callback(options.length > 1 ? 1 : 0);
  const chooseResonant = (_title, options, callback) => callback(options[0] || null);

  const chain = createChain({
    state: () => match,
    checkVictory,
    render,
    scheduleResponsePass: () => {},
    addLog,
    reportCancelledProtocol: () => {}
  });

  const ethari = createEthari({
    state: () => match,
    chain,
    cardTemplate,
    resTemplate,
    alive,
    atkNow: r => atkNow(r),
    defNow: r => defNow(r),
    pay,
    addLog,
    ask,
    chooseResonant,
    chooseDeckBottomOrder: async (_p, cards) => cards,
    render,
    removeFromHand,
    shuffleDeck,
    drawOrLose,
    payThenPlay,
    scheduleResponsePass: () => {},
    redirectAttack: (...args) => combat.redirectAttack(...args),
    showResonantAbility,
    showArtifactAbility,
    showBannerAbility,
    activatePaidArtifact,
    reportCancelledProtocol: () => {}
  });

  const atkNow = r => Math.max(
    0,
    r.template.atk + r.atkTurn + r.atkCombat + (r.atkUntilCombatEnds || 0) + r.artifacts.reduce((n, a) => n + artifactInfo(a).atk, 0) + ethari.atk(r) - combat.frostCount(r)
  );
  const defNow = r => Math.max(
    0,
    r.template.def + r.defTurn + r.defCombat + (r.defUntilCombatEnds || 0) + (match.response?.phasedDefense?.get(r) ?? 0) + r.artifacts.reduce((n, a) => n + artifactInfo(a).def, 0) + ethari.def(r)
  );
  const effectiveCost = (p, proto, r = null, plan = {}) => (
    proto.faction === 'Ethari' && proto.kind === 'protocol'
      ? ethari.cost(p, proto, r, plan)
      : Math.max(proto.cost === 0 ? 0 : 1, proto.cost - ((proto.id === 'actualizacion' || proto.id === 'restauracion') && totalArtifacts(p) >= 2 ? 1 : 0))
        + (proto.kind === 'protocol' ? (r ? ethari.tax(r) : Math.min(...alive(p).filter(x => !x.channel).map(x => ethari.tax(x)), 1)) : 0)
  );

  const combat = createCombat({
    state: () => match,
    BANNER,
    cardTemplate,
    combatRef,
    ethari,
    alive,
    atkNow,
    defNow,
    availableEther,
    addCombatFX: () => {},
    render,
    addLog,
    ask,
    chooseResonant,
    findAITarget: (...args) => ai.findAITarget(...args),
    aiDefense: (...args) => ai.aiDefense(...args),
    showResonantAbility,
    showArtifactAbility,
    showBannerAbility,
    payThenPlay,
    animateAttack: async () => false,
    applyDamage,
    checkVictory,
    setResponseResolver: () => {}
  });

  async function endTurn(p) {
    const rivalIndex = 1 - match.players.indexOf(p);
    const rival = match.players[rivalIndex];
    const repair = rival.hand.find(c => c.cardId === 'reparacion');
    const target = alive(rival).filter(r => r.damageThisTurn > 0 && r.int < r.template.maxInt)
      .sort((a, b) => (b.template.maxInt - b.int) - (a.template.maxInt - a.int))[0];
    const channeler = alive(rival).find(r => !r.channel && !r.silenced);
    if (repair && target && channeler && availableEther(rival) >= ethari.costAction(rival, channeler, 2)) {
      await payThenPlay(rival, ethari.costAction(rival, channeler, 2), () => {
        if (ethari.tax(channeler)) channeler.desfasePaid = true;
        removeFromHand(rival, repair);
        channeler.channel = { ...repair };
      }, () => {
        const amount = Math.min(target.artifacts.length ? 3 : 2, target.template.maxInt - target.int);
        target.int += amount;
        finishProtocol(rival, repair);
      });
      if (match.screen !== 'game') return;
    }
    combat.resolveEndTurnBurns(p);
    if (match.screen !== 'game') return;
    combat.clearEndTurnFrost();
    for (const r of p.team) { r.atkTurn = 0; r.defTurn = 0; }
    while (p.hand.length > 7) {
      const discard = ai.chooseAIDiscard(p) || p.hand[p.hand.length - 1];
      removeFromHand(p, discard);
      p.discard.push(discard);
    }
    rival.firstTurn = false;
    match.activeIndex = rivalIndex;
  }

  const ai = createAI({
    state: () => match,
    BANNER,
    cardTemplate,
    artifactInfo,
    equipChoices,
    canEquip,
    alive,
    ownArtifactResonants,
    availableEther,
    atkNow,
    defNow,
    effectiveCost,
    canEnterBattle,
    ethari,
    placeEther,
    equip,
    playCard,
    activatePaidArtifact,
    payThenPlay,
    removeFromHand,
    moveToDiscard,
    finishProtocol,
    showResonantAbility,
    showArtifactAbility,
    declareAttacker: (...args) => combat.declareAttacker(...args),
    endTurn,
    addLog,
    render,
    fastMode: true
  });

  const pHumanos = makePlayer('Humanos IA', 'humanos');
  const pEthari = makePlayer('Ethari IA', 'ethari');
  draw(pHumanos, STARTING_HAND_SIZE);
  draw(pEthari, STARTING_HAND_SIZE);

  match = {
    screen: 'game',
    players: [pHumanos, pEthari],
    turn: 0,
    turnNumber: 0,
    activeIndex: firstIndex,
    firstPlayer: firstIndex,
    phase: 'inicio',
    busy: false,
    response: null,
    cardSequence: false,
    effectSequence: 0,
    winnerIndex: null,
    winnerFaction: null,
    winReason: null,
    logs: []
  };

  async function beginAndPlayTurn() {
    if (match.screen === 'finished') return;
    const index = match.activeIndex;
    match.turnNumber++;
    match.turn = match.turnNumber;
    const p = match.players[index];
    ethari.resetTurn();
    p.reserve.push(...p.exhausted);
    p.exhausted = [];
    p.placedEther = false;
    p.attacksDeclared = 0;
    for (const r of p.team) {
      r.attacked = false;
      r.abilityUsed = false;
      r.atkTurn = 0;
      r.atkCombat = 0;
      r.defTurn = 0;
      r.defCombat = 0;
      r.channel = null;
      for (const a of r.artifacts) a.used = false;
    }
    for (const player of match.players) {
      for (const r of player.team) {
        r.damageThisTurn = 0;
        r.defendedCount = 0;
      }
    }
    const drawCount = match.turnNumber === 1 ? 1 : 2;
    if (p.deck.length < drawCount) {
      finishGame(1 - index, 'deckout', `${p.name} pierde por agotamiento.`);
      return;
    }
    draw(p, drawCount);
    p.firstTurn = false;
    match.phase = 'inicio';
    await ethari.syncBanners();
    if (match.screen !== 'game') return;
    await ai.runAITurn();
  }

  return {
    get state() { return match; },
    beginAndPlayTurn,
    finishGame
  };
}

async function runSimulation(options = {}) {
  const matches = Number.isInteger(options.matches) && options.matches > 0 ? options.matches : 200;
  const difficulty = ['easy', 'normal', 'hard'].includes(options.difficulty) ? options.difficulty : 'hard';
  const seed = Number.isInteger(options.seed) ? options.seed : 20261123;
  const maxTurns = Number.isInteger(options.maxTurns) && options.maxTurns > 0 ? options.maxTurns : 60;

  const cardPlays = Object.create(null);
  const reactiveTriggers = Object.create(null);
  const telemetry = {
    recordCardPlay: id => { cardPlays[id] = (cardPlays[id] || 0) + 1; },
    recordReactive: id => { reactiveTriggers[id] = (reactiveTriggers[id] || 0) + 1; }
  };

  let humanosWins = 0;
  let ethariWins = 0;
  let timeouts = 0;
  let firstPlayerWins = 0;
  let secondPlayerWins = 0;
  let defeatWins = 0;
  let deckoutWins = 0;
  let totalTurns = 0;
  let minTurns = Infinity;
  let maxObservedTurns = 0;

  for (let i = 0; i < matches; i++) {
    const firstIndex = i % 2;
    const sim = createHeadlessMatch({ firstIndex, difficulty, seed: (seed + i * 7919) >>> 0, telemetry });
    while (sim.state.screen === 'game' && sim.state.turnNumber < maxTurns) {
      await sim.beginAndPlayTurn();
    }
    if (sim.state.screen === 'game') {
      sim.finishGame(null, 'max-turns', `Límite de ${maxTurns} turnos alcanzado.`);
    }

    const s = sim.state;
    totalTurns += s.turnNumber;
    if (s.turnNumber < minTurns) minTurns = s.turnNumber;
    if (s.turnNumber > maxObservedTurns) maxObservedTurns = s.turnNumber;

    if (s.winnerFaction === 'humanos') humanosWins++;
    else if (s.winnerFaction === 'ethari') ethariWins++;
    else timeouts++;

    if (s.winnerIndex !== null) {
      if (s.winnerIndex === s.firstPlayer) firstPlayerWins++;
      else secondPlayerWins++;
      if (s.winReason === 'defeat') defeatWins++;
      else if (s.winReason === 'deckout') deckoutWins++;
    }
  }

  const labelFor = id => cardTemplate(id)?.name || resTemplate(id)?.name || id;
  const toRankedList = counts => Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, count]) => ({ id, name: labelFor(id), count }));

  return {
    config: { matches, difficulty, seed, maxTurns },
    total: matches,
    humanosWins,
    ethariWins,
    timeouts,
    humanosWinRate: Number(((humanosWins / matches) * 100).toFixed(2)),
    ethariWinRate: Number(((ethariWins / matches) * 100).toFixed(2)),
    firstPlayerWins,
    secondPlayerWins,
    decidedMatches: humanosWins + ethariWins,
    firstPlayerWinRate: (humanosWins + ethariWins) ? Number(((firstPlayerWins / (humanosWins + ethariWins)) * 100).toFixed(2)) : 0,
    avgTurns: Number((totalTurns / matches).toFixed(2)),
    minTurns: minTurns === Infinity ? 0 : minTurns,
    maxTurnsObserved: maxObservedTurns,
    reasons: { defeat: defeatWins, deckout: deckoutWins, maxTurns: timeouts },
    topCards: toRankedList(cardPlays),
    reactiveResponses: toRankedList(reactiveTriggers)
  };
}

function parseCliArgs(argv) {
  const options = { matches: 200, difficulty: 'hard', seed: 20261123, maxTurns: 60, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--matches' && argv[i + 1]) options.matches = parseInt(argv[++i], 10);
    else if (arg === '--difficulty' && argv[i + 1]) options.difficulty = argv[++i];
    else if (arg === '--seed' && argv[i + 1]) options.seed = parseInt(argv[++i], 10);
    else if (arg === '--max-turns' && argv[i + 1]) options.maxTurns = parseInt(argv[++i], 10);
    else if (arg === '--json') options.json = true;
  }
  return options;
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv.slice(2));
  runSimulation(opts).then(summary => {
    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }
    console.log(`=== Simulador IA vs IA AETHELGATE (${summary.total} partidas · dificultad: ${summary.config.difficulty} · seed: ${summary.config.seed}) ===`);
    console.log(`Humanos: ${summary.humanosWins} (${summary.humanosWinRate}%) | Ethari: ${summary.ethariWins} (${summary.ethariWinRate}%) | Límite de turnos: ${summary.timeouts}`);
    console.log(`Ventaja primer jugador: ${summary.firstPlayerWins}/${summary.decidedMatches} (${summary.firstPlayerWinRate}%) | Segundo: ${summary.secondPlayerWins}/${summary.decidedMatches}`);
    console.log(`Duración en turnos -> Media: ${summary.avgTurns} | Mín: ${summary.minTurns} | Máx: ${summary.maxTurnsObserved}`);
    console.log(`Motivos de victoria -> Derrota 3 Resonantes: ${summary.reasons.defeat} | Agotamiento mazo: ${summary.reasons.deckout} | Límite turnos: ${summary.reasons.maxTurns}`);
    console.log('Top 10 cartas más jugadas/equipadas:');
    for (const item of summary.topCards.slice(0, 10)) {
      console.log(`  - ${item.name} (${item.id}): ${item.count}`);
    }
    console.log('Respuestas defensivas y contraataques activados:');
    for (const item of summary.reactiveResponses) {
      console.log(`  - ${item.name} (${item.id}): ${item.count}`);
    }
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { runSimulation, createHeadlessMatch };
