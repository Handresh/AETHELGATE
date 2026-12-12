(() => {
  'use strict';

  const Catalog = globalThis.Aethelgate?.Catalog || (typeof require === 'function' ? require('../data/catalog.js') : null);
  const DeckRules = globalThis.Aethelgate?.DeckRules || (typeof require === 'function' ? require('./deck-rules.js') : null);
  if (!Catalog) throw new Error('Aethelgate.Catalog debe cargarse antes de series.js.');

  const MAIN_DECK_SIZE = 50;
  const MAX_SIDE_SWAPS = DeckRules?.MAX_SIDE_SWAPS || 5;
  const { cardTemplate, resTemplate } = Catalog;

  function cloneSide(side = {}) {
    return {
      deckId: side.deckId || null,
      team: Array.isArray(side.team) ? side.team.slice() : [],
      bench: Array.isArray(side.bench) ? side.bench.slice() : [],
      banner: side.banner || null,
      banners: Array.isArray(side.banners) ? side.banners.slice() : [],
      mainCounts: { ...(side.mainCounts || {}) },
      sideCounts: { ...(side.sideCounts || {}) }
    };
  }

  function createSeries(config = {}) {
    const sides = Array.isArray(config.sides) ? config.sides : [{}, {}];
    return {
      format: config.format === 'bo3' ? 'bo3' : 'bo1',
      gameNumber: 1,
      scores: [0, 0],
      winner: null,
      lastWinner: null,
      lastLoser: null,
      nextFirstPlayer: null,
      lastAISummary: null,
      history: [],
      sides: [cloneSide(sides[0]), cloneSide(sides[1])]
    };
  }

  function recordGameResult(series, winnerIndex, meta = {}) {
    if (!series || series.winner !== null) return series;
    if (winnerIndex === 0 || winnerIndex === 1) {
      series.scores[winnerIndex] += 1;
      series.lastWinner = winnerIndex;
      series.lastLoser = 1 - winnerIndex;
      if (series.format === 'bo1' || series.scores[winnerIndex] >= 2) {
        series.winner = winnerIndex;
      }
    } else {
      series.lastWinner = null;
      series.lastLoser = null;
      series.nextFirstPlayer = null;
    }
    series.history.push({
      gameNumber: series.gameNumber,
      winnerIndex: winnerIndex === 0 || winnerIndex === 1 ? winnerIndex : null,
      turns: Math.max(0, Number(meta.turns) || 0),
      durationMs: Math.max(0, Number(meta.durationMs) || 0),
      reason: typeof meta.reason === 'string' ? meta.reason : ''
    });
    return series;
  }

  function validateSideboardAdjustments({
    currentTeam = [],
    bench = [],
    currentBanner = null,
    availableBanners = [],
    mainCounts = {},
    sideCounts = {},
    swapOutResonant = null,
    swapInResonant = null,
    newBanner = undefined,
    cardsOut = [],
    cardsIn = [],
    firstPlayerChoice = 0
  } = {}) {
    const errors = [];
    const nextTeam = currentTeam.slice();
    const nextBench = bench.slice();

    if (swapOutResonant != null || swapInResonant != null) {
      if (!swapOutResonant || !swapInResonant) {
        errors.push('Para cambiar un Resonante debes elegir tanto el saliente como el de Banca.');
      } else if (!nextTeam.includes(swapOutResonant)) {
        errors.push('El Resonante saliente no pertenece a tu escuadra activa.');
      } else if (!nextBench.includes(swapInResonant)) {
        errors.push('El Resonante entrante no está en tu Banca.');
      } else {
        const teamIdx = nextTeam.indexOf(swapOutResonant);
        const benchIdx = nextBench.indexOf(swapInResonant);
        nextTeam[teamIdx] = swapInResonant;
        nextBench[benchIdx] = swapOutResonant;
      }
    }

    let nextBanner = currentBanner || null;
    if (newBanner !== undefined && newBanner !== null) {
      if (availableBanners.length > 0 && !availableBanners.includes(newBanner)) {
        errors.push('El Estandarte seleccionado no forma parte de tu configuración.');
      } else {
        nextBanner = newBanner;
      }
    }

    const outList = Array.isArray(cardsOut) ? cardsOut : [];
    const inList = Array.isArray(cardsIn) ? cardsIn : [];
    const nextMainCounts = { ...mainCounts };
    const nextSideCounts = { ...sideCounts };

    if (outList.length !== inList.length) {
      errors.push('Debes seleccionar la misma cantidad de cartas salientes que entrantes del Side Deck.');
    }
    if (outList.length > MAX_SIDE_SWAPS || inList.length > MAX_SIDE_SWAPS) {
      errors.push(`Solo puedes intercambiar hasta ${MAX_SIDE_SWAPS} cartas con tu Side Deck.`);
    }

    for (const id of outList) {
      if ((nextMainCounts[id] || 0) < 1) {
        errors.push(`No hay suficientes copias de ${cardTemplate(id)?.name || id} en el mazo principal.`);
      } else {
        nextMainCounts[id] -= 1;
        nextSideCounts[id] = (nextSideCounts[id] || 0) + 1;
      }
    }

    for (const id of inList) {
      if ((nextSideCounts[id] || 0) < 1) {
        errors.push(`No hay suficientes copias de ${cardTemplate(id)?.name || id} en el Side Deck.`);
      } else {
        nextSideCounts[id] -= 1;
        nextMainCounts[id] = (nextMainCounts[id] || 0) + 1;
      }
    }

    let mainTotal = 0;
    for (const [id, count] of Object.entries(nextMainCounts)) {
      const template = cardTemplate(id);
      const limit = template?.unique ? 1 : 3;
      if (!Number.isInteger(count) || count < 0 || count > limit) {
        errors.push(`Cantidad inválida para ${template?.name || id} en el mazo principal (${count}/${limit}).`);
      } else {
        mainTotal += count;
      }
    }
    if (mainTotal !== MAIN_DECK_SIZE) {
      errors.push(`El mazo principal debe mantener ${MAIN_DECK_SIZE} cartas (actualmente ${mainTotal}).`);
    }

    if (firstPlayerChoice !== 0 && firstPlayerChoice !== 1) {
      errors.push('Debes elegir quién comienza la siguiente partida.');
    }

    return {
      ok: errors.length === 0,
      errors,
      nextTeam,
      nextBench,
      nextBanner,
      nextMainCounts,
      nextSideCounts
    };
  }

  function applyLoserAdjustments(series, loserIndex, adjustments = {}) {
    if (!series || series.winner !== null) {
      return { ok: false, errors: ['El enfrentamiento ya concluyó.'] };
    }
    if ((loserIndex !== 0 && loserIndex !== 1) || series.lastLoser !== loserIndex) {
      return { ok: false, errors: ['Solo quien perdió la partida anterior puede realizar ajustes.'] };
    }
    const side = series.sides?.[loserIndex];
    if (!side) return { ok: false, errors: ['No se encontró la configuración del jugador.'] };

    const validation = validateSideboardAdjustments({
      currentTeam: side.team,
      bench: side.bench,
      currentBanner: side.banner,
      availableBanners: side.banners,
      mainCounts: side.mainCounts,
      sideCounts: side.sideCounts,
      ...adjustments
    });
    if (!validation.ok) return validation;

    side.team = validation.nextTeam;
    side.bench = validation.nextBench;
    side.banner = validation.nextBanner;
    side.mainCounts = validation.nextMainCounts;
    side.sideCounts = validation.nextSideCounts;
    series.nextFirstPlayer = adjustments.firstPlayerChoice;
    series.gameNumber += 1;

    return { ...validation, series };
  }

  function needsTurnOrderTiebreak(series) {
    return Boolean(
      series &&
      series.format === 'bo3' &&
      series.winner === null &&
      series.lastLoser === null &&
      series.nextFirstPlayer === null &&
      (series.history?.length || 0) > 0
    );
  }

  function applyDrawTurnOrder(series, firstPlayerIndex) {
    if (!needsTurnOrderTiebreak(series)) {
      return { ok: false, errors: ['La serie no requiere desempate de orden inicial.'] };
    }
    if (firstPlayerIndex !== 0 && firstPlayerIndex !== 1) {
      return { ok: false, errors: ['Debes elegir quién comienza la siguiente partida.'] };
    }
    series.nextFirstPlayer = firstPlayerIndex;
    series.gameNumber += 1;
    return { ok: true, series };
  }

  function chooseAISideboardAdjustments(series, aiDifficulty = 'hard') {
    const side = series?.sides?.[1];
    const adjustments = {
      swapOutResonant: null,
      swapInResonant: null,
      newBanner: side?.banner || null,
      cardsOut: [],
      cardsIn: [],
      firstPlayerChoice: 1
    };
    if (!side || aiDifficulty === 'easy') {
      return {
        adjustments,
        summaryText: 'La IA decide comenzar el siguiente juego sin cambios.'
      };
    }

    const parts = [];
    const benchRes = (side.bench || []).map(resTemplate).filter(Boolean).sort((a, b) => b.atk - a.atk || b.maxInt - a.maxInt);
    const teamRes = (side.team || []).map(resTemplate).filter(Boolean).sort((a, b) => a.atk - b.atk || a.def - b.def);
    if (benchRes.length && teamRes.length && benchRes[0].atk > teamRes[0].atk) {
      adjustments.swapOutResonant = teamRes[0].id;
      adjustments.swapInResonant = benchRes[0].id;
      parts.push(`incorpora a ${benchRes[0].name} por ${teamRes[0].name}`);
    }

    if ((side.banners || []).length > 1) {
      const alt = side.banners.find(id => id !== side.banner);
      if (alt) {
        adjustments.newBanner = alt;
        parts.push('cambia su Estandarte');
      }
    }

    const priorityIn = [
      'barrera-convergencia', 'desfase-realidad', 'defensa-desfasada',
      'espada-pesada', 'agotamiento-desfase', 'cobertura', 'escudo-cinetico',
      'propulsor', 'fuego'
    ];
    const availableInIds = [
      ...priorityIn.filter(id => (side.sideCounts?.[id] || 0) > 0),
      ...Object.keys(side.sideCounts || {}).filter(id => !priorityIn.includes(id) && (side.sideCounts[id] || 0) > 0)
    ];

    const workingMain = { ...(side.mainCounts || {}) };
    const workingSide = { ...(side.sideCounts || {}) };
    for (const inId of availableInIds) {
      if (adjustments.cardsIn.length >= 2) break;
      const inTpl = cardTemplate(inId);
      const inLimit = inTpl?.unique ? 1 : 3;
      if ((workingMain[inId] || 0) >= inLimit || (workingSide[inId] || 0) < 1) continue;

      const outCandidates = Object.entries(workingMain)
        .filter(([outId, count]) => outId !== inId && count >= 2)
        .map(([outId, count]) => ({ id: outId, count, t: cardTemplate(outId) }))
        .sort((a, b) => (a.t?.kind === 'artifact' ? a.t.atk : 1) - (b.t?.kind === 'artifact' ? b.t.atk : 1) || b.count - a.count);
      const outPick = outCandidates[0];
      if (!outPick) continue;

      const trial = validateSideboardAdjustments({
        currentTeam: side.team,
        bench: side.bench,
        currentBanner: side.banner,
        availableBanners: side.banners,
        mainCounts: side.mainCounts,
        sideCounts: side.sideCounts,
        cardsOut: [...adjustments.cardsOut, outPick.id],
        cardsIn: [...adjustments.cardsIn, inId],
        firstPlayerChoice: 1
      });
      if (trial.ok) {
        adjustments.cardsOut.push(outPick.id);
        adjustments.cardsIn.push(inId);
        workingMain[outPick.id] -= 1;
        workingMain[inId] = (workingMain[inId] || 0) + 1;
        workingSide[inId] -= 1;
        workingSide[outPick.id] = (workingSide[outPick.id] || 0) + 1;
      }
    }

    if (adjustments.cardsIn.length) {
      parts.push(`intercambia ${adjustments.cardsIn.length} carta(s) del Side Deck`);
    }
    parts.push('elige comenzar');

    return {
      adjustments,
      summaryText: `La IA ajusta su estrategia: ${parts.join(', ')}.`
    };
  }

  const Series = {
    MAIN_DECK_SIZE,
    MAX_SIDE_SWAPS,
    createSeries,
    recordGameResult,
    validateSideboardAdjustments,
    applyLoserAdjustments,
    needsTurnOrderTiebreak,
    applyDrawTurnOrder,
    chooseAISideboardAdjustments
  };

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.Series = Series;
  if (typeof module === 'object' && module.exports) module.exports = Series;
})();
