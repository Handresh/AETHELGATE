(() => {
  'use strict';

  const Catalog = globalThis.Aethelgate?.Catalog || (typeof require === 'function' ? require('../data/catalog.js') : null);
  const DeckRules = globalThis.Aethelgate?.DeckRules || (typeof require === 'function' ? require('./deck-rules.js') : null);

  const PROTOCOL_VERSION = 1;

  const ACTION_TYPES = Object.freeze({
    RPS_MOVE: 'RPS_MOVE',
    CHOOSE_FIRST_PLAYER: 'CHOOSE_FIRST_PLAYER',
    CONFIRM_MULLIGAN: 'CONFIRM_MULLIGAN',
    PLACE_ETHER: 'PLACE_ETHER',
    PLAY_CARD: 'PLAY_CARD',
    NEXT_PHASE: 'NEXT_PHASE',
    DECLARE_ATTACK: 'DECLARE_ATTACK',
    ACTIVATE_ABILITY: 'ACTIVATE_ABILITY',
    ACTIVATE_ARTIFACT: 'ACTIVATE_ARTIFACT',
    RETIRE_PERMANENT: 'RETIRE_PERMANENT',
    RESPOND_ABILITY: 'RESPOND_ABILITY',
    PASS_RESPONSE: 'PASS_RESPONSE',
    CHOOSE_TARGET: 'CHOOSE_TARGET',
    CHOOSE_MODAL_OPTION: 'CHOOSE_MODAL_OPTION',
    APPLY_SIDEBOARD: 'APPLY_SIDEBOARD',
    NEXT_SERIES_GAME: 'NEXT_SERIES_GAME',
    CONCEDE: 'CONCEDE'
  });

  const VALID_ACTION_SET = new Set(Object.values(ACTION_TYPES));
  const RPS_MOVES = Catalog?.TURN_ORDER_MOVES || ['Piedra', 'Papel', 'Tijeras'];
  const cardTemplate = id => Catalog?.cardTemplate?.(id) || null;

  function normalizeViewer(viewerIndex) {
    return viewerIndex === 1 ? 1 : 0;
  }

  function createAction(type, payload = {}) {
    return {
      protocolVersion: PROTOCOL_VERSION,
      type,
      ...(payload && typeof payload === 'object' ? payload : {})
    };
  }

  function toVisualSide(actualSide, viewerIndex = 0) {
    return normalizeViewer(viewerIndex) === 1 ? 1 - actualSide : actualSide;
  }

  function toActualSide(visualSide, viewerIndex = 0) {
    return normalizeViewer(viewerIndex) === 1 ? 1 - visualSide : visualSide;
  }

  function getPerspective(state, viewerIndex = 0) {
    const vi = normalizeViewer(viewerIndex);
    return {
      viewerIndex: vi,
      opponentIndex: 1 - vi,
      isLocalTurn: state?.activeIndex === vi,
      localPlayer: state?.players?.[vi] || null,
      opponentPlayer: state?.players?.[1 - vi] || null
    };
  }

  function clonePublicCard(card) {
    if (!card || typeof card !== 'object') return null;
    const copy = { uid: card.uid, cardId: card.cardId };
    if (card.isResonant) copy.isResonant = true;
    return copy;
  }

  function cloneHiddenCard(card) {
    if (!card || typeof card !== 'object') return { uid: null, hidden: true };
    return { uid: card.uid, hidden: true };
  }

  function cloneEtherCard(card) {
    if (!card || typeof card !== 'object') return { uid: null, hidden: true };
    if (card.isResonant && card.cardId) return clonePublicCard(card);
    return cloneHiddenCard(card);
  }

  function cloneResonant(r) {
    if (!r || typeof r !== 'object') return null;
    return {
      ...r,
      template: r.template ? { ...r.template } : null,
      frostExpiresOn: Array.isArray(r.frostExpiresOn) ? r.frostExpiresOn.slice() : [],
      channel: r.channel ? clonePublicCard(r.channel) : null,
      artifacts: Array.isArray(r.artifacts) ? r.artifacts.map(a => ({ ...a })) : []
    };
  }

  function clonePlayerForViewer(p, index, viewerIndex) {
    if (!p || typeof p !== 'object') return null;
    const isOwner = index === viewerIndex;
    return {
      ...p,
      banner: p.banner ? { ...p.banner } : null,
      team: Array.isArray(p.team) ? p.team.map(cloneResonant) : [],
      hand: Array.isArray(p.hand) ? p.hand.map(c => (isOwner ? clonePublicCard(c) : cloneHiddenCard(c))) : [],
      deck: Array.isArray(p.deck) ? p.deck.map(cloneHiddenCard) : [],
      discard: Array.isArray(p.discard) ? p.discard.map(clonePublicCard) : [],
      removed: Array.isArray(p.removed) ? p.removed.map(clonePublicCard) : [],
      reserve: Array.isArray(p.reserve) ? p.reserve.map(cloneEtherCard) : [],
      exhausted: Array.isArray(p.exhausted) ? p.exhausted.map(cloneEtherCard) : []
    };
  }

  function rebindRef(sourceRes, sourcePlayers, clonedPlayers) {
    if (!sourceRes || !Array.isArray(sourcePlayers) || !Array.isArray(clonedPlayers)) return null;
    const side = sourcePlayers.findIndex(pl => Array.isArray(pl?.team) && pl.team.includes(sourceRes));
    if (side < 0) return null;
    const resIdx = sourcePlayers[side].team.indexOf(sourceRes);
    return {
      side,
      owner: clonedPlayers[side] || null,
      resonant: clonedPlayers[side]?.team?.[resIdx] || null
    };
  }

  function sanitizeResponse(response, sourcePlayers, clonedPlayers) {
    if (!response || typeof response !== 'object') return null;
    const copy = {
      type: response.type,
      cardId: response.cardId,
      originalCardId: response.originalCardId,
      cancelled: Boolean(response.cancelled),
      preventRemaining: response.preventRemaining || 0,
      targetedArtifactAlly: Boolean(response.targetedArtifactAlly),
      nyraPenalty: Boolean(response.nyraPenalty)
    };
    if (response.type === 'attack') {
      if (Number.isInteger(response.prioritySeat)) copy.prioritySeat = response.prioritySeat;
      const att = rebindRef(response.attacker?.resonant, sourcePlayers, clonedPlayers);
      const def = rebindRef(response.defender?.resonant, sourcePlayers, clonedPlayers);
      copy.attacker = att || { owner: null, resonant: null };
      copy.defender = def || { owner: null, resonant: null };
      if (response.phasedDefense instanceof Map) {
        const mapped = new Map();
        for (const [res, delta] of response.phasedDefense.entries()) {
          const ref = rebindRef(res, sourcePlayers, clonedPlayers);
          if (ref?.resonant) mapped.set(ref.resonant, delta);
        }
        copy.phasedDefense = mapped;
      }
    }
    if (response.owner && Array.isArray(sourcePlayers)) {
      const idx = sourcePlayers.indexOf(response.owner);
      if (idx >= 0) copy.owner = clonedPlayers[idx] || null;
    }
    if (response.opponent && Array.isArray(sourcePlayers)) {
      const idx = sourcePlayers.indexOf(response.opponent);
      if (idx >= 0) copy.opponent = clonedPlayers[idx] || null;
    }
    if (response.origin) {
      const originRef = rebindRef(response.origin, sourcePlayers, clonedPlayers);
      if (originRef?.resonant) copy.origin = originRef.resonant;
    }
    return copy;
  }

  function sanitizeTurnOrder(order) {
    if (!order || typeof order !== 'object') return null;
    const copy = {
      winner: order.winner ?? null,
      firstPlayer: order.firstPlayer ?? null,
      revealing: Boolean(order.revealing),
      aiDifficulty: order.aiDifficulty || 'normal',
      aiDeck: order.aiDeck ? { id: order.aiDeck.id, name: order.aiDeck.name } : null,
      resumeSeries: Boolean(order.resumeSeries),
      move: order.move || null,
      rival: order.rival || null
    };
    const rivalHiddenPending = !copy.revealing && copy.winner === null && Boolean(order.aiMove) && !order.playerMove;
    if (rivalHiddenPending) {
      copy.rival = null;
    } else if (order.aiMove && !copy.rival && order.playerMove) {
      copy.rival = order.aiMove;
    }
    return copy;
  }

  function sanitizeStateForPlayer(state, viewerIndex = 0) {
    if (!state || typeof state !== 'object') return null;
    const vi = normalizeViewer(viewerIndex);
    const sourcePlayers = Array.isArray(state.players) ? state.players : null;
    const clonedPlayers = sourcePlayers ? sourcePlayers.map((p, i) => clonePlayerForViewer(p, i, vi)) : null;

    let sanitizedFocus = state.matFocus ? { ...state.matFocus } : null;
    if (sanitizedFocus && sanitizedFocus.type === 'hand' && sanitizedFocus.side !== undefined && sanitizedFocus.side !== vi) {
      sanitizedFocus = null;
    }

    return {
      protocolVersion: PROTOCOL_VERSION,
      viewerIndex: vi,
      screen: state.screen,
      deckId: state.deckId || null,
      aiDeckId: state.aiDeckId || null,
      aiDifficulty: state.aiDifficulty || 'normal',
      matchFormat: state.matchFormat === 'bo3' ? 'bo3' : 'bo1',
      selected: Array.isArray(state.selected) ? state.selected.slice() : [],
      selectedBanner: state.selectedBanner || null,
      firstPlayer: state.firstPlayer ?? 0,
      activeIndex: state.activeIndex ?? 0,
      turnNumber: state.turnNumber ?? 0,
      turn: state.turn ?? state.turnNumber ?? 0,
      phase: state.phase || 'inicio',
      battleCancelledTurn: state.battleCancelledTurn ?? null,
      winner: state.winner ?? null,
      finishMessage: state.finishMessage || '',
      matchStartedAt: state.matchStartedAt ?? null,
      matchFinishedAt: state.matchFinishedAt ?? null,
      finishedStatsOpen: Boolean(state.finishedStatsOpen),
      matchReward: state.matchReward ? { ...state.matchReward } : null,
      busy: Boolean(state.busy),
      mulliganUsed: Boolean(state.mulliganUsed),
      mulliganSelected: state.mulliganSelected instanceof Set
        ? new Set(state.mulliganSelected)
        : Array.isArray(state.mulliganSelected) ? new Set(state.mulliganSelected) : new Set(),
      series: state.series ? JSON.parse(JSON.stringify(state.series)) : null,
      turnOrder: sanitizeTurnOrder(state.turnOrder),
      logs: Array.isArray(state.logs) ? state.logs.map(entry => ({ ...entry })) : [],
      opponentRevealedUids: Array.isArray(state.opponentRevealedUids) ? state.opponentRevealedUids.slice() : [],
      matFocus: sanitizedFocus,
      handMenu: null,
      fieldAbilityMenu: null,
      players: clonedPlayers,
      response: clonedPlayers ? sanitizeResponse(state.response, sourcePlayers, clonedPlayers) : null
    };
  }

  function fail(code, reason) {
    return { ok: false, code, reason };
  }

  function canPlayPvpAttackResponse(response, player, cardId) {
    if (!response || response.cancelled) return false;
    return ['sello-desfase', 'barrera-convergencia', 'defensa-desfasada'].includes(cardId) ||
      (response.defender?.owner === player && (cardId === 'cobertura' || cardId === 'escudo-ultima'));
  }

  function validateAction(state, actorIndex, action) {
    if (actorIndex !== 0 && actorIndex !== 1) return fail('INVALID_ACTOR', 'Jugador inválido.');
    if (!state || typeof state !== 'object') return fail('INVALID_STATE', 'Estado de partida no disponible.');
    if (!action || typeof action !== 'object' || !VALID_ACTION_SET.has(action.type)) {
      return fail('UNKNOWN_ACTION', 'Acción no reconocida.');
    }

    const type = action.type;
    if (type === ACTION_TYPES.CONCEDE) {
      if (!['game', 'mulligan', 'turn-order', 'sideboard'].includes(state.screen)) {
        return fail('INVALID_SCREEN', 'No hay una partida activa para conceder.');
      }
      return { ok: true };
    }

    if (type === ACTION_TYPES.RPS_MOVE) {
      if (state.screen !== 'turn-order' || !state.turnOrder) return fail('INVALID_SCREEN', 'No estás en selección de orden inicial.');
      if (state.turnOrder.revealing || state.turnOrder.winner !== null) return fail('ROUND_LOCKED', 'La ronda de orden inicial ya está resuelta.');
      if (!RPS_MOVES.includes(action.move)) return fail('INVALID_MOVE', 'Jugada inválida en Piedra, Papel o Tijeras.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.CHOOSE_FIRST_PLAYER) {
      if (state.screen !== 'turn-order' || !state.turnOrder) return fail('INVALID_SCREEN', 'No estás en selección de primer jugador.');
      const order = state.turnOrder;
      if (order.winner === null) return fail('ROUND_PENDING', 'Primero debe resolverse Piedra, Papel o Tijeras.');
      if (order.winner === actorIndex) {
        if (action.choice !== 'start' && action.choice !== 'cede') return fail('INVALID_CHOICE', 'Elección de inicio inválida.');
        return { ok: true };
      }
      if (action.choice !== 'continue') return fail('NOT_WINNER', 'Solo quien ganó la ronda elige quién comienza.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.CONFIRM_MULLIGAN) {
      if (state.screen !== 'mulligan') return fail('INVALID_SCREEN', 'No estás en fase de mulligan.');
      const player = state.players?.[actorIndex];
      if (!player) return fail('MISSING_PLAYER', 'Jugador no encontrado en la partida.');
      if (state.mulliganUsed) return fail('ALREADY_DONE', 'El mulligan ya fue confirmado.');
      if (Array.isArray(action.cardUids)) {
        const handSet = new Set((player.hand || []).map(c => c.uid));
        if (action.cardUids.some(uid => !handSet.has(uid))) {
          return fail('INVALID_CARD', 'Algunas cartas seleccionadas para mulligan no están en tu mano.');
        }
      }
      return { ok: true };
    }

    if (type === ACTION_TYPES.APPLY_SIDEBOARD) {
      if (state.screen !== 'sideboard') return fail('INVALID_SCREEN', 'No estás en pantalla de Side Deck.');
      if (!state.series || state.series.format !== 'bo3' || state.series.winner !== null) {
        return fail('SERIES_CLOSED', 'La serie no admite ajustes de Side Deck.');
      }
      if (state.series.lastLoser !== actorIndex) {
        return fail('NOT_LOSER', 'Solo quien perdió la partida anterior puede ajustar Banca y Side Deck.');
      }
      return { ok: true };
    }

    if (type === ACTION_TYPES.NEXT_SERIES_GAME) {
      if (state.screen !== 'finished') return fail('INVALID_SCREEN', 'La partida actual aún no ha terminado.');
      if (!state.series || state.series.format !== 'bo3' || state.series.winner !== null) {
        return fail('SERIES_CLOSED', 'La serie ya finalizó.');
      }
      if (state.series.lastLoser === actorIndex) {
        return fail('REQUIRES_SIDEBOARD', 'Quien perdió debe pasar primero por los ajustes de Banca y Side Deck.');
      }
      return { ok: true };
    }

    if (state.screen !== 'game' || !Array.isArray(state.players) || !state.players[actorIndex]) {
      return fail('INVALID_SCREEN', 'La partida no está activa en mesa.');
    }

    const actor = state.players[actorIndex];
    const isActorTurn = state.activeIndex === actorIndex;
    const responsePriority = state.response?.prioritySeat;
    if (Number.isInteger(responsePriority) && responsePriority !== actorIndex &&
        [ACTION_TYPES.PLAY_CARD, ACTION_TYPES.RESPOND_ABILITY, ACTION_TYPES.PASS_RESPONSE].includes(type)) {
      return fail('NOT_RESPONSE_PRIORITY', 'El rival tiene la prioridad de respuesta.');
    }

    if (type === ACTION_TYPES.PLACE_ETHER) {
      if (!isActorTurn) return fail('NOT_YOUR_TURN', 'Solo puedes colocar Ether en tu turno.');
      if (state.response || state.busy) return fail('ACTION_BLOCKED', 'Hay una respuesta o secuencia en curso.');
      if (state.phase !== 'inicio') return fail('INVALID_PHASE', 'Solo puedes colocar Ether durante la fase de Inicio.');
      if (actor.placedEther) return fail('ETHER_LIMIT', 'Ya colocaste 1 carta como Ether este turno.');
      if (!actor.hand?.some(c => c.uid === action.uid)) return fail('INVALID_CARD', 'La carta indicada no está en tu mano.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.NEXT_PHASE) {
      if (!isActorTurn) return fail('NOT_YOUR_TURN', 'Solo el jugador activo puede avanzar de fase.');
      if (state.response || state.busy) return fail('ACTION_BLOCKED', 'Resuelve la respuesta actual antes de cambiar de fase.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.DECLARE_ATTACK) {
      if (!isActorTurn) return fail('NOT_YOUR_TURN', 'Solo puedes declarar ataques en tu turno.');
      if (state.response || state.busy) return fail('ACTION_BLOCKED', 'Hay una respuesta pendiente.');
      if (state.phase !== 'batalla') return fail('INVALID_PHASE', 'Solo puedes atacar durante la fase de Batalla.');
      if ((state.turnNumber || 0) <= 1 || state.battleCancelledTurn === state.turnNumber) {
        return fail('BATTLE_UNAVAILABLE', 'La Batalla no está disponible en este turno.');
      }
      const resonant = actor.team?.find(r => r.template?.id === action.resonantId);
      if (!resonant || resonant.dead) return fail('INVALID_RESONANT', 'Resonante atacante no válido.');
      if (resonant.attacked && !resonant.doubleAttack && !(resonant.extraAttack > 0)) {
        return fail('ALREADY_ATTACKED', 'Ese Resonante ya atacó este turno.');
      }
      return { ok: true };
    }

    if (type === ACTION_TYPES.PLAY_CARD) {
      if (state.busy) return fail('BUSY', 'Espera a que termine la secuencia actual.');
      const card = actor.hand?.find(c => c.uid === action.uid);
      if (!card) return fail('INVALID_CARD', 'La carta no se encuentra en tu mano.');
      const tpl = cardTemplate(card.cardId);
      if (!tpl) return fail('UNKNOWN_CARD', 'Plantilla de carta desconocida.');
      if (state.response) {
        if (tpl.speed !== 'Rápido') return fail('INVALID_SPEED', 'En respuesta solo puedes jugar Protocolos Rápidos.');
        if (Number.isInteger(responsePriority) && !canPlayPvpAttackResponse(state.response, actor, tpl.id)) {
          return fail('INVALID_RESPONSE_CARD', 'Esta carta no está disponible en esta ventana de respuesta.');
        }
        return { ok: true };
      }
      if (['barrera-convergencia', 'defensa-desfasada'].includes(tpl.id)) {
        if (!isActorTurn) return fail('NOT_YOUR_TURN', 'Espera a tener la prioridad para canalizar este Protocolo.');
        if (state.phase === 'inicio') return fail('INVALID_PHASE', 'No puedes canalizar Protocolos en Inicio.');
      } else if (tpl.speed !== 'Rápido') {
        if (!isActorTurn) return fail('NOT_YOUR_TURN', 'Solo puedes jugar esa carta en tu turno.');
        if (state.phase !== 'preparacion' && state.phase !== 'recuperacion') {
          return fail('INVALID_PHASE', 'Solo puedes jugar esta carta en Preparación o Recuperación.');
        }
      }
      if (tpl.kind === 'artifact' && DeckRules?.equipChoices) {
        const aliveRes = (actor.team || []).filter(r => !r.dead);
        if (!aliveRes.some(r => DeckRules.equipChoices(r, tpl.id).length > 0)) {
          return fail('NO_EQUIP_SLOT', 'No hay Resonantes disponibles para equipar este Artefacto.');
        }
      }
      return { ok: true };
    }

    if (type === ACTION_TYPES.ACTIVATE_ABILITY) {
      if (state.busy || state.response) return fail('ACTION_BLOCKED', 'No puedes activar esa habilidad ahora.');
      const resonant = actor.team?.find(r => r.template?.id === action.resonantId);
      if (!resonant || resonant.dead) return fail('INVALID_RESONANT', 'Resonante inválido para activar habilidad.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.ACTIVATE_ARTIFACT) {
      if (state.busy || state.response) return fail('ACTION_BLOCKED', 'No puedes activar ese Artefacto ahora.');
      const resonant = actor.team?.find(r => r.template?.id === action.resonantId);
      if (!resonant || resonant.dead) return fail('INVALID_RESONANT', 'Resonante portador inválido.');
      const artifact = resonant.artifacts?.find(a =>
        (action.uid ? a.uid === action.uid : a.cardId === action.cardId) && !a.used
      );
      if (!artifact) return fail('INVALID_ARTIFACT', 'Artefacto no disponible para activar.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.RETIRE_PERMANENT) {
      if (!isActorTurn) return fail('NOT_YOUR_TURN', 'Solo puedes retirar Permanentes en tu turno.');
      if (state.busy || state.response) return fail('ACTION_BLOCKED', 'No puedes retirar el Permanente en este momento.');
      if (state.phase !== 'preparacion' && state.phase !== 'recuperacion') {
        return fail('INVALID_PHASE', 'Solo puedes retirar un Permanente en Preparación o Recuperación.');
      }
      const resonant = actor.team?.find(r => r.template?.id === action.resonantId);
      if (!resonant || resonant.dead || !resonant.channel || cardTemplate(resonant.channel.cardId)?.speed !== 'Permanente') {
        return fail('NO_PERMANENT', 'Ese Resonante no tiene un Protocolo Permanente activo.');
      }
      return { ok: true };
    }

    if (type === ACTION_TYPES.RESPOND_ABILITY) {
      if (!state.response) return fail('NO_RESPONSE', 'No hay ninguna ventana de respuesta abierta.');
      if (state.response.cancelled) return fail('RESPONSE_CANCELLED', 'La acción actual ya fue cancelada.');
      if (!action.kind) return fail('INVALID_RESPONSE_KIND', 'Falta el tipo de respuesta a activar.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.PASS_RESPONSE) {
      if (!state.response) return fail('NO_RESPONSE', 'No hay ninguna ventana de respuesta para resolver.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.CHOOSE_TARGET) {
      const targetSide = action.side === 0 || action.side === 1 ? action.side : null;
      if (targetSide === null) return fail('INVALID_SIDE', 'Lado de objetivo inválido.');
      const target = state.players[targetSide]?.team?.find(r => r.template?.id === action.resonantId);
      if (!target || target.dead) return fail('INVALID_TARGET', 'El Resonante objetivo no es válido.');
      return { ok: true };
    }

    if (type === ACTION_TYPES.CHOOSE_MODAL_OPTION) {
      if (!Number.isInteger(action.optionIndex) || action.optionIndex < 0) {
        return fail('INVALID_OPTION', 'Opción de selector inválida.');
      }
      return { ok: true };
    }

    return fail('UNKNOWN_ACTION', 'Acción no soportada.');
  }

  function createLocalTransport(executor) {
    if (typeof executor !== 'function') throw new Error('createLocalTransport requiere una función ejecutora.');
    return {
      mode: 'local',
      dispatch(action) {
        return executor(action);
      }
    };
  }

  const NetProtocol = {
    PROTOCOL_VERSION,
    ACTION_TYPES,
    createAction,
    toVisualSide,
    toActualSide,
    getPerspective,
    sanitizeStateForPlayer,
    canPlayPvpAttackResponse,
    validateAction,
    createLocalTransport
  };

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.NetProtocol = NetProtocol;
  if (typeof module === 'object' && module.exports) module.exports = NetProtocol;
})();
