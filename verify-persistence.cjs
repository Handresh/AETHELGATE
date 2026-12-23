'use strict';

const assert = require('node:assert/strict');
const createPersistence = require('./src/engine/persistence.js');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => { map.set(key, String(val)); },
    removeItem: key => { map.delete(key); }
  };
}

function makeSampleState() {
  const player = {
    name: 'Tú',
    isAI: false,
    deckId: 'ethari',
    banner: { id: 'desfase-temporal', name: 'Estandarte de Desfase Temporal' },
    bannerAtkTurn: 3,
    placedEther: true,
    attacksDeclared: 1,
    firstTurn: false,
    nextDiscount: 1,
    deck: [{ uid: 'c12', cardId: 'vision-eterea' }],
    hand: [{ uid: 'c18', cardId: 'sello-desfase' }],
    discard: [{ uid: 'c9', cardId: 'absorcion-ether' }],
    removed: [{ uid: 'c4', cardId: 'eleccion-arcana' }],
    reserve: [{ uid: 'c2', cardId: 'baculo-fase' }, { uid: 'c99', cardId: 'res-vaelthara', isResonant: true }],
    exhausted: [{ uid: 'c5', cardId: 'furia-ethari' }],
    team: [
      {
        template: { id: 'aethyr', name: 'Aethyr, Guardián del Ether Primordial', faction: 'Ethari', role: 'Guardián', atk: 1, def: 4, maxInt: 10 },
        int: 7,
        dead: false,
        attacked: false,
        attackCount: 1,
        combatsTurn: 1,
        defendedCount: 1,
        atkTurn: 1,
        atkCombat: 0,
        atkUntilCombatEnds: -1,
        overloadBurn: 1,
        defTurn: 2,
        defCombat: 1,
        defUntilCombatEnds: 3,
        abilityUsed: true,
        damageThisTurn: 3,
        doubleAttack: false,
        extraAttack: 0,
        nextDiscount: 0,
        mantoDiscount: 1,
        desfase: true,
        desfasePaid: true,
        desfaseExpires: 4,
        provocation: true,
        silenced: false,
        burnCounters: 2,
        frostCounters: 1,
        frostExpiresOn: [9],
        vaelUsed: false,
        thaelkoraUsed: false,
        convergenceUsed: false,
        legacyUsed: true,
        channel: { uid: 'c41', cardId: 'barrera-convergencia' },
        artifacts: [{ uid: 'c33', cardId: 'baculo-fase', used: true, recoveryUsed: false, discountUsed: false }]
      },
      {
        template: { id: 'aethlysiel', name: 'Aethlysiel', atk: 2, def: 4, maxInt: 9 },
        int: 9,
        dead: false,
        artifacts: []
      },
      {
        template: { id: 'vaelthara', name: 'Vaelthara', atk: 3, def: 3, maxInt: 9 },
        int: 0,
        dead: true,
        artifacts: []
      }
    ]
  };

  const ai = {
    name: 'IA AETHELGATE',
    isAI: true,
    difficulty: 'hard',
    deckId: 'humanos',
    banner: { id: 'doctrina', name: 'Doctrina de Asalto' },
    placedEther: false,
    attacksDeclared: 0,
    firstTurn: false,
    deck: [{ uid: 'c60', cardId: 'fuego' }],
    hand: [{ uid: 'c61', cardId: 'cobertura' }],
    discard: [],
    removed: [],
    reserve: [{ uid: 'c62', cardId: 'visor' }],
    exhausted: [],
    team: [
      {
        template: { id: 'darek', name: 'Darek Volkoy Ibarra', atk: 2, def: 4, maxInt: 11 },
        int: 8,
        dead: false,
        desfase: true,
        desfasePaid: false,
        desfaseExpires: 5,
        burnCounters: 1,
        frostCounters: 2,
        artifacts: [{ uid: 'c70', cardId: 'escudo-cinetico', used: false }]
      },
      { template: { id: 'nyra', name: 'Nyra Calder Sato', atk: 4, def: 3, maxInt: 9 }, int: 9, dead: false, artifacts: [] },
      { template: { id: 'kaira', name: 'Kaira Mercer', atk: 2, def: 3, maxInt: 9 }, int: 9, dead: false, artifacts: [] }
    ]
  };

  const phasedDefense = new Map([[ai.team[0], -2]]);

  return {
    screen: 'game',
    deckId: 'ethari',
    aiDeckId: 'humanos',
    aiDifficulty: 'hard',
    selected: ['aethyr', 'aethlysiel', 'vaelthara'],
    selectedBanner: 'desfase-temporal',
    firstPlayer: 0,
    activeIndex: 0,
    turnNumber: 3,
    turn: 3,
    phase: 'batalla',
    mulliganUsed: true,
    matchStartedAt: 1700000000000,
    logs: [{ message: 'Turno 3', kind: 'important' }],
    matFocus: { type: 'resonant', side: 0, id: 'aethyr' },
    busy: true,
    cardSequence: false,
    effectSequence: 0,
    responseChoicePending: false,
    players: [player, ai],
    response: {
      type: 'attack',
      attacker: { owner: player, resonant: player.team[0] },
      defender: { owner: ai, resonant: ai.team[0] },
      preventRemaining: 4,
      cancelled: false,
      nyraPenalty: true,
      phasedDefense
    }
  };
}

function testSaveAndRestore() {
  const storage = makeMemoryStorage();
  const persistence = createPersistence({ storage });
  const original = makeSampleState();

  assert.equal(persistence.canSave(original), true);
  assert.equal(persistence.save(original, { idSequence: 42 }), true);
  assert.equal(persistence.hasSavedMatch(), true);

  const summary = persistence.peekSummary();
  assert.deepEqual(
    { turnNumber: summary.turnNumber, phase: summary.phase, playerDeckId: summary.playerDeckId, aiDeckId: summary.aiDeckId },
    { turnNumber: 3, phase: 'batalla', playerDeckId: 'ethari', aiDeckId: 'humanos' }
  );

  const restored = persistence.load();
  assert(restored && restored.state, 'Debe restaurar la partida guardada.');
  assert.equal(restored.idSequence, 99, 'idSequence debe reflejar al menos el mayor uid presente (c99).');

  const s = restored.state;
  assert.equal(s.screen, 'game');
  assert.equal(s.busy, false, 'Las banderas transitorias deben limpiarse al restaurar.');
  assert.equal(s.turnNumber, 3);
  assert.equal(s.phase, 'batalla');
  assert.equal(s.players[0].banner.id, 'desfase-temporal');
  assert.equal(s.players[0].bannerAtkTurn, 3);
  assert.equal(s.players[0].reserve.length, 2);
  assert.equal(s.players[0].reserve[1].isResonant, true);
  assert.equal(s.players[0].exhausted.length, 1);
  assert.equal(s.players[0].hand[0].cardId, 'sello-desfase');

  const aethyr = s.players[0].team[0];
  assert.equal(aethyr.template.name, 'Aethyr, Guardián del Ether Primordial');
  assert.equal(aethyr.int, 7);
  assert.equal(aethyr.artifacts[0].used, true);
  assert.equal(aethyr.desfase, true);
  assert.equal(aethyr.desfaseExpires, 4);
  assert.equal(aethyr.burnCounters, 2);
  assert.equal(aethyr.frostCounters, 1);
  assert.deepEqual(aethyr.frostExpiresOn, [9]);
  assert.equal(aethyr.channel.cardId, 'barrera-convergencia');
  assert.equal(aethyr.atkUntilCombatEnds, -1);
  assert.equal(aethyr.overloadBurn, 1);
  assert.equal(aethyr.defUntilCombatEnds, 3);
  assert.equal(s.players[0].team[2].dead, true);

  const darek = s.players[1].team[0];
  assert.equal(darek.template.id, 'darek');
  assert.equal(darek.burnCounters, 1);
  assert.equal(darek.frostCounters, 2);

  assert.equal(s.response.type, 'attack');
  assert.equal(s.response.attacker.owner, s.players[0]);
  assert.equal(s.response.attacker.resonant, aethyr);
  assert.equal(s.response.defender.owner, s.players[1]);
  assert.equal(s.response.defender.resonant, darek);
  assert.equal(s.response.preventRemaining, 4);
  assert.equal(s.response.nyraPenalty, true);
  assert.equal(s.response.phasedDefense instanceof Map, true);
  assert.equal(s.response.phasedDefense.get(darek), -2);
}

function testSaveGuards() {
  const storage = makeMemoryStorage();
  const persistence = createPersistence({ storage });
  const base = makeSampleState();

  assert.equal(persistence.canSave({ ...base, screen: 'mulligan' }), false);
  assert.equal(persistence.canSave({ ...base, cardSequence: true }), false);
  assert.equal(persistence.canSave({ ...base, effectSequence: 1 }), false);
  assert.equal(persistence.canSave({ ...base, responseChoicePending: true }), false);
  assert.equal(persistence.canSave(base, { modalOpen: true }), false);
  assert.equal(persistence.canSave(base, { resonantSelectionActive: true }), false);
  assert.equal(persistence.canSave({ ...base, response: { type: 'protocol' } }), false);
  assert.equal(persistence.canSave({ ...base, response: { type: 'counter' } }), false);
  assert.equal(persistence.canSave({ ...base, aiDeclaringAttack: true, response: null }), false);
  assert.equal(persistence.canSave({ ...base, aiDeclaringAttack: true }), true);
  assert.equal(persistence.canSave({ ...base, response: { ...base.response, preparing: true } }), false);
  assert.equal(persistence.canSave({ ...base, response: { ...base.response, resolving: true } }), false);
  assert.equal(persistence.save(base, { modalOpen: true }), false);
  assert.equal(persistence.hasSavedMatch(), false);
}

function testCorruptAndIncompatibleSnapshots() {
  const storage = makeMemoryStorage();
  const persistence = createPersistence({ storage });

  storage.setItem(persistence.MATCH_STORAGE_KEY, '{not-valid-json');
  assert.equal(persistence.load(), null);
  assert.equal(storage.getItem(persistence.MATCH_STORAGE_KEY), null, 'JSON corrupto debe limpiarse.');

  storage.setItem(persistence.MATCH_STORAGE_KEY, JSON.stringify({ schemaVersion: 999, players: [] }));
  assert.equal(persistence.peekSummary(), null);
  assert.equal(storage.getItem(persistence.MATCH_STORAGE_KEY), null, 'Versión incompatible debe limpiarse.');
}

testSaveAndRestore();
testSaveGuards();
testCorruptAndIncompatibleSnapshots();
console.log('Persistencia verificada: serialización completa, restauración de referencias/Map/uid, guardas de guardado y limpieza de snapshots corruptos.');
