'use strict';

const assert = require('node:assert/strict');
const createChain = require('./src/engine/chain.js');

function makeResonant(id, atk = 2) {
  return {
    template: { id, name: id, atk, def: 3, maxInt: 10 },
    atkTurn: 0,
    dead: false,
    silenced: false,
    channel: null
  };
}

function makePlayer(name, resIds, reserveCount = 3) {
  return {
    name,
    team: resIds.map(id => makeResonant(id)),
    reserve: Array.from({ length: reserveCount }, (_, i) => ({ uid: `${name}-eth-${i}`, cardId: 'visor' })),
    exhausted: [],
    discard: []
  };
}

async function testLifoThreeLinks() {
  const p1 = makePlayer('Jugador', ['astra']);
  const p2 = makePlayer('Rival', ['aethyr', 'ilyrion']);
  const state = { screen: 'game', players: [p1, p2], response: null };
  const chain = createChain({ state: () => state });
  const order = [];

  const protoCard = { uid: 'card-1', cardId: 'fuego' };
  const interCard = { uid: 'card-2', cardId: 'interferencia' };
  const contraCard = { uid: 'card-3', cardId: 'contrafase' };

  const link1 = chain.push({
    id: 'link-1',
    type: 'protocol',
    owner: p1,
    channeler: p1.team[0],
    card: protoCard,
    resolve: () => {
      order.push('link-1');
      p1.team[0].atkTurn += 2;
    }
  });

  const link2 = chain.push({
    id: 'link-2',
    type: 'protocol',
    owner: p2,
    channeler: p2.team[0],
    card: interCard,
    resolve: () => {
      order.push('link-2');
      chain.cancelLink(link1.id, 'interferencia');
    }
  });

  const link3 = chain.push({
    id: 'link-3',
    type: 'counter',
    owner: p1,
    channeler: p2.team[1],
    card: contraCard,
    resolve: () => {
      order.push('link-3');
      chain.cancelLink(link2.id, 'contrafase');
    }
  });

  assert.equal(chain.size(), 3);
  assert.equal(chain.top(), link3);

  const firstPass = await chain.pass();
  assert.equal(firstPass, null, 'Un solo pase no resuelve la cadena.');
  const resolved = await chain.pass();

  assert.deepEqual(order, ['link-3', 'link-1'], 'Orden LIFO: 3 cancela a 2, y 1 se resuelve.');
  assert.equal(link2.cancelled, true);
  assert.equal(link1.cancelled, false);
  assert.equal(p1.team[0].atkTurn, 2, 'El Protocolo A aplica +2 ATK tras anularse la Interferencia.');
  assert.equal(resolved.length, 3);
  assert.equal(chain.size(), 0);
}

async function testChannelRetentionAndNonRefundableCosts() {
  const p1 = makePlayer('Jugador', ['astra'], 3);
  const p2 = makePlayer('Rival', ['darek'], 3);
  const state = { screen: 'game', players: [p1, p2], response: null };
  const chain = createChain({ state: () => state });

  // Pagar 2 Ether de coste antes de abrir respuesta (§7.3)
  p1.exhausted.push(...p1.reserve.splice(0, 2));
  const protoCard = { uid: 'p1-proto', cardId: 'fuego' };
  const interCard = { uid: 'p2-inter', cardId: 'interferencia' };
  const cancelTrace = [];

  const link1 = chain.push({
    id: 'paid-proto',
    type: 'protocol',
    owner: p1,
    channeler: p1.team[0],
    card: protoCard,
    resolve: () => { p1.team[0].atkTurn += 5; },
    onCancel: (_l, reason) => cancelTrace.push(reason)
  });

  chain.push({
    id: 'cancel-proto',
    type: 'protocol',
    owner: p2,
    channeler: p2.team[0],
    card: interCard,
    resolve: () => { chain.cancelLink(link1.id, 'interferencia'); }
  });

  assert.equal(p1.team[0].channel.uid, 'p1-proto', 'El canal sigue ocupado mientras dura la cadena.');
  assert.equal(p2.team[0].channel.uid, 'p2-inter', 'La respuesta también ocupa su canal durante la cadena.');

  await chain.resolveAll();

  assert.equal(p1.team[0].atkTurn, 0, 'El eslabón cancelado no se ejecuta.');
  assert.deepEqual(cancelTrace, ['interferencia']);
  assert.equal(p1.exhausted.length, 2, 'El coste en Ether pagado no se reembolsa.');
  assert.equal(p1.reserve.length, 1);
  assert.equal(p1.team[0].channel, null, 'Ambos canales se liberan al concluir la cadena.');
  assert.equal(p2.team[0].channel, null);
  assert(p1.discard.some(c => c.uid === 'p1-proto'));
  assert(p2.discard.some(c => c.uid === 'p2-inter'));
}

async function testDefeatSilenceAndPermanentDestruction() {
  const p1 = makePlayer('Jugador', ['astra', 'kaira', 'nyra']);
  const p2 = makePlayer('Rival', ['darek']);
  const state = { screen: 'game', players: [p1, p2], response: null };
  const chain = createChain({ state: () => state });
  const executed = [];

  const silencedCard = { uid: 'sil-1', cardId: 'fuego' };
  const deadCard = { uid: 'dead-1', cardId: 'fuego' };
  const permCard = { uid: 'perm-1', cardId: 'protocolo-permanente' };

  chain.push({
    id: 'will-silence',
    type: 'protocol',
    owner: p1,
    channeler: p1.team[0],
    card: silencedCard,
    resolve: () => executed.push('silenced')
  });
  chain.push({
    id: 'will-die',
    type: 'protocol',
    owner: p1,
    channeler: p1.team[1],
    card: deadCard,
    resolve: () => executed.push('dead')
  });
  chain.push({
    id: 'perm-link',
    type: 'protocol',
    owner: p1,
    channeler: p1.team[2],
    card: permCard,
    permanent: true,
    resolve: () => executed.push('perm')
  });

  chain.silenceResonant(p1.team[0]);
  p1.team[1].dead = true;

  await chain.resolveAll();

  assert.deepEqual(executed, ['perm'], 'Silencio y derrota anulan sus eslabones; el Permanente se resuelve.');
  assert.equal(p1.team[0].channel, null);
  assert.equal(p1.team[1].channel, null);
  assert(p1.discard.some(c => c.uid === 'sil-1'));
  assert(p1.discard.some(c => c.uid === 'dead-1'));
  assert.equal(p1.team[2].channel.uid, 'perm-1', 'Un Permanente resuelto permanece en su canal.');

  chain.silenceResonant(p1.team[2]);
  assert.equal(p1.team[2].channel, null, 'Silenciar destruye el Permanente que el canalizador sostenía.');
  assert(p1.discard.some(c => c.uid === 'perm-1'), 'El Permanente destruido por Silencio va al Descarte.');
}

async function testImmutableDuringResolution() {
  const p1 = makePlayer('Jugador', ['astra']);
  const state = { screen: 'game', players: [p1, makePlayer('Rival', ['darek'])], response: null };
  const chain = createChain({ state: () => state });
  let nestedPushResult = 'not-called';

  chain.push({
    id: 'outer',
    owner: p1,
    channeler: p1.team[0],
    card: { uid: 'outer-c', cardId: 'fuego' },
    resolve: () => {
      assert.equal(chain.isResolving(), true);
      nestedPushResult = chain.push({
        id: 'nested',
        owner: p1,
        resolve: () => { throw new Error('No debe ejecutarse ningún eslabón añadido durante la resolución.'); }
      });
    }
  });

  const resolved = await chain.resolveAll();
  assert.equal(nestedPushResult, null, 'push() durante resolveAll() debe retornar null.');
  assert.equal(resolved.length, 1);
  assert.equal(chain.isResolving(), false);
}

(async () => {
  const state = {};
  const scenes = [];
  const chain = createChain({ state, presentChain: links => scenes.push(links) });
  await chain.presentCounter('sello-desfase', true);
  assert.deepEqual(scenes[0].map(link => [link.cardId, !!link.cancelled]), [
    ['contrafase', false], ['interferencia', true], ['sello-desfase', false]
  ]);
  state.response = { type: 'attack' };
  chain.recordResponse('darek');
  await chain.presentCounter('sello-desfase', false);
  assert.equal(scenes.length, 1, 'Una respuesta anidada espera al cierre del ataque');
  assert.deepEqual(state.response.links.map(link => [link.cardId, link.cancelled]), [
    ['darek', false], ['sello-desfase', true], ['interferencia', false]
  ]);
  await testLifoThreeLinks();
  await testChannelRetentionAndNonRefundableCosts();
  await testDefeatSilenceAndPermanentDestruction();
  await testImmutableDuringResolution();
  console.log('Cadena LIFO verificada: 3 eslabones en orden inverso, retención de canales y costes no reembolsables, anulación por derrota/silencio, destrucción de Permanente e inmutabilidad durante resolución.');
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
