(() => {
  'use strict';

  const MATCH_STORAGE_KEY = 'aethelgate-match-v1';
  const SCHEMA_VERSION = 1;

  function createPersistence(ctx = {}) {
    const Catalog = ctx.Catalog || globalThis.Aethelgate?.Catalog || (typeof require === 'function' ? require('../data/catalog.js') : null);
    if (!Catalog) throw new Error('Aethelgate.Catalog debe cargarse antes de persistence.js.');
    const getStorage = () => ctx.storage || globalThis.localStorage;

    function cloneCard(c) {
      if (!c) return null;
      const copy = { uid: c.uid, cardId: c.cardId };
      if (c.isResonant) copy.isResonant = true;
      return copy;
    }

    function maxNumericUid(players, currentSeq = 0) {
      let maxId = Number.isInteger(currentSeq) ? currentSeq : 0;
      const scan = uid => {
        if (typeof uid !== 'string') return;
        const m = /^c(\d+)$/.exec(uid);
        if (m) maxId = Math.max(maxId, Number(m[1]));
      };
      for (const p of players || []) {
        for (const list of [p.deck, p.hand, p.discard, p.removed, p.reserve, p.exhausted]) {
          for (const c of list || []) scan(c?.uid);
        }
        for (const r of p.team || []) {
          if (r.channel) scan(r.channel.uid);
          for (const a of r.artifacts || []) scan(a.uid);
        }
      }
      return maxId;
    }

    function canSave(state, opts = {}) {
      if (!state || state.screen !== 'game') return false;
      if (!Array.isArray(state.players) || state.players.length !== 2) return false;
      if (state.cardSequence || state.effectSequence || state.responseChoicePending) return false;
      if (opts.modalOpen || opts.resonantSelectionActive) return false;
      if (state.aiDeclaringAttack && state.response?.type !== 'attack') return false;
      if (state.response?.preparing || state.response?.resolving) return false;
      if (state.response && ['protocol', 'counter'].includes(state.response.type)) return false;
      return true;
    }

    function serializeResponse(response, players) {
      if (!response) return null;
      if (response.type === 'final') return { type: 'final' };
      if (response.type === 'attack') {
        const attackerSide = players.indexOf(response.attacker?.owner);
        const defenderSide = players.indexOf(response.defender?.owner);
        if (attackerSide < 0 || defenderSide < 0) return null;
        const phasedDefense = [];
        if (response.phasedDefense instanceof Map) {
          for (const [res, delta] of response.phasedDefense.entries()) {
            const side = players.findIndex(p => p.team.includes(res));
            if (side >= 0 && res?.template?.id) phasedDefense.push([side, res.template.id, delta]);
          }
        }
        return {
          type: 'attack',
          attackerSide,
          attackerId: response.attacker.resonant?.template?.id,
          defenderSide,
          defenderId: response.defender.resonant?.template?.id,
          preventRemaining: response.preventRemaining || 0,
          cancelled: Boolean(response.cancelled),
          nyraPenalty: Boolean(response.nyraPenalty),
          links: response.links,
          phasedDefense
        };
      }
      return null;
    }

    function serialize(state, opts = {}) {
      const idSequence = maxNumericUid(state.players, opts.idSequence);
      const players = state.players.map(p => ({
        name: p.name,
        isAI: Boolean(p.isAI),
        difficulty: p.difficulty || null,
        deckId: p.deckId,
        bannerId: p.banner?.id || null,
        bannerAtkTurn: p.bannerAtkTurn ?? null,
        bannerDefTurn: p.bannerDefTurn ?? null,
        placedEther: Boolean(p.placedEther),
        attacksDeclared: p.attacksDeclared || 0,
        firstTurn: Boolean(p.firstTurn),
        nextDiscount: p.nextDiscount || 0,
        deck: (p.deck || []).map(cloneCard),
        hand: (p.hand || []).map(cloneCard),
        discard: (p.discard || []).map(cloneCard),
        removed: (p.removed || []).map(cloneCard),
        reserve: (p.reserve || []).map(cloneCard),
        exhausted: (p.exhausted || []).map(cloneCard),
        team: (p.team || []).map(r => ({
          id: r.template?.id,
          int: r.int,
          dead: Boolean(r.dead),
          attacked: Boolean(r.attacked),
          attackCount: r.attackCount || 0,
          combatsTurn: r.combatsTurn || 0,
          defendedCount: r.defendedCount || 0,
          atkTurn: r.atkTurn || 0,
          atkCombat: r.atkCombat || 0,
          atkUntilCombatEnds: r.atkUntilCombatEnds || 0,
          overloadBurn: r.overloadBurn || 0,
          kryssaraAtk: r.kryssaraAtk || 0,
          defTurn: r.defTurn || 0,
          defCombat: r.defCombat || 0,
          defUntilCombatEnds: r.defUntilCombatEnds || 0,
          abilityUsed: Boolean(r.abilityUsed),
          damageThisTurn: r.damageThisTurn || 0,
          tookDamageLastTurn: Boolean(r.tookDamageLastTurn),
          bleedCounters: r.bleedCounters || 0,
          stunnedUntil: r.stunnedUntil || 0,
          freezeLockedUntil: r.freezeLockedUntil || 0,
          doubleAttack: Boolean(r.doubleAttack),
          extraAttack: r.extraAttack || 0,
          nextDiscount: r.nextDiscount || 0,
          mantoDiscount: r.mantoDiscount || 0,
          desfase: Boolean(r.desfase),
          desfasePaid: Boolean(r.desfasePaid),
          desfaseExpires: r.desfaseExpires ?? null,
          provocation: Boolean(r.provocation),
          silenced: Boolean(r.silenced),
          burnCounters: r.burnCounters || 0,
          frostCounters: r.frostCounters || 0,
          frostExpiresOn: Array.isArray(r.frostExpiresOn) ? r.frostExpiresOn.slice(0, 3) : [],
          vaelUsed: Boolean(r.vaelUsed),
          thaelkoraUsed: Boolean(r.thaelkoraUsed),
          convergenceUsed: Boolean(r.convergenceUsed),
          legacyUsed: Boolean(r.legacyUsed),
          nurenUsedTurn: r.nurenUsedTurn ?? null,
          nyrakUsedTurn: r.nyrakUsedTurn ?? null,
          vekarUsedTurn: r.vekarUsedTurn ?? null,
          noBattleDamageTurn: r.noBattleDamageTurn ?? null,
          cicatricesDef: r.cicatricesDef || 0,
          juramentoAtk: r.juramentoAtk || 0,
          archivoLegacyAttackLockTurn: r.archivoLegacyAttackLockTurn ?? null,
          channel: cloneCard(r.channel),
          artifacts: (r.artifacts || []).map(a => ({
            uid: a.uid,
            cardId: a.cardId,
            used: Boolean(a.used),
            drkonicUsedTurn: a.drkonicUsedTurn ?? null,
            recoveryUsed: Boolean(a.recoveryUsed),
            discountUsed: Boolean(a.discountUsed)
          }))
        }))
      }));

      return {
        schemaVersion: SCHEMA_VERSION,
        savedAt: Date.now(),
        idSequence,
        deckId: state.deckId || null,
        aiDeckId: state.aiDeckId || null,
        aiDifficulty: state.aiDifficulty || 'normal',
        matchFormat: state.matchFormat === 'bo3' ? 'bo3' : 'bo1',
        series: state.series ? JSON.parse(JSON.stringify(state.series)) : null,
        selected: Array.isArray(state.selected) ? state.selected.slice() : [],
        selectedBanner: state.selectedBanner || null,
        firstPlayer: state.firstPlayer ?? 0,
        activeIndex: state.activeIndex ?? 0,
        turnNumber: state.turnNumber ?? 0,
        turn: state.turn ?? state.turnNumber ?? 0,
        phase: state.phase || 'inicio',
        battleCancelledTurn: state.battleCancelledTurn ?? null,
        mulliganUsed: Boolean(state.mulliganUsed),
        matchStartedAt: state.matchStartedAt || Date.now(),
        logs: Array.isArray(state.logs) ? state.logs.slice(0, 30) : [],
        matFocus: state.matFocus ? JSON.parse(JSON.stringify(state.matFocus)) : null,
        players,
        response: serializeResponse(state.response, state.players)
      };
    }

    function deserialize(snapshot) {
      if (!snapshot || typeof snapshot !== 'object' || snapshot.schemaVersion !== SCHEMA_VERSION) return null;
      if (!Array.isArray(snapshot.players) || snapshot.players.length !== 2) return null;

      const players = [];
      for (const sp of snapshot.players) {
        if (!Array.isArray(sp?.team) || !sp.team.length) return null;
        const team = [];
        for (const sr of sp.team) {
          const tpl = Catalog.resTemplate(sr?.id);
          if (!tpl) return null;
          team.push({
            template: JSON.parse(JSON.stringify(tpl)),
            int: Number.isFinite(sr.int) ? sr.int : tpl.maxInt,
            dead: Boolean(sr.dead),
            attacked: Boolean(sr.attacked),
            attackCount: sr.attackCount || 0,
            combatsTurn: sr.combatsTurn || 0,
            defendedCount: sr.defendedCount || 0,
            atkTurn: sr.atkTurn || 0,
            atkCombat: sr.atkCombat || 0,
            atkUntilCombatEnds: sr.atkUntilCombatEnds || 0,
            overloadBurn: sr.overloadBurn || 0,
            kryssaraAtk: sr.kryssaraAtk || 0,
            defTurn: sr.defTurn || 0,
            defCombat: sr.defCombat || 0,
            defUntilCombatEnds: sr.defUntilCombatEnds || 0,
            abilityUsed: Boolean(sr.abilityUsed),
            damageThisTurn: sr.damageThisTurn || 0,
            tookDamageLastTurn: Boolean(sr.tookDamageLastTurn),
            bleedCounters: sr.bleedCounters || 0,
            stunnedUntil: sr.stunnedUntil || 0,
            freezeLockedUntil: sr.freezeLockedUntil || 0,
            doubleAttack: Boolean(sr.doubleAttack),
            extraAttack: sr.extraAttack || 0,
            nextDiscount: sr.nextDiscount || 0,
            mantoDiscount: sr.mantoDiscount || 0,
            desfase: Boolean(sr.desfase),
            desfasePaid: Boolean(sr.desfasePaid),
            desfaseExpires: sr.desfaseExpires ?? null,
            provocation: Boolean(sr.provocation),
            silenced: Boolean(sr.silenced),
            burnCounters: sr.burnCounters || 0,
            frostCounters: sr.frostCounters || 0,
            frostExpiresOn: Array.isArray(sr.frostExpiresOn) ? sr.frostExpiresOn.slice(0, 3) : [],
            vaelUsed: Boolean(sr.vaelUsed),
            thaelkoraUsed: Boolean(sr.thaelkoraUsed),
            convergenceUsed: Boolean(sr.convergenceUsed),
            legacyUsed: Boolean(sr.legacyUsed),
            nurenUsedTurn: sr.nurenUsedTurn ?? null,
            nyrakUsedTurn: sr.nyrakUsedTurn ?? null,
            vekarUsedTurn: sr.vekarUsedTurn ?? null,
            noBattleDamageTurn: sr.noBattleDamageTurn ?? null,
            cicatricesDef: sr.cicatricesDef || 0,
            juramentoAtk: sr.juramentoAtk || 0,
            archivoLegacyAttackLockTurn: sr.archivoLegacyAttackLockTurn ?? null,
            channel: cloneCard(sr.channel),
            artifacts: Array.isArray(sr.artifacts) ? sr.artifacts.map(a => ({
              uid: a.uid,
              cardId: a.cardId,
              used: Boolean(a.used),
              drkonicUsedTurn: a.drkonicUsedTurn ?? null,
              recoveryUsed: Boolean(a.recoveryUsed),
              discountUsed: Boolean(a.discountUsed)
            })) : []
          });
        }

        const banner = sp.bannerId ? Catalog.bannerTemplate(sp.bannerId) : null;
        players.push({
          name: sp.name,
          isAI: Boolean(sp.isAI),
          ...(sp.difficulty ? { difficulty: sp.difficulty } : {}),
          deckId: sp.deckId,
          team,
          deck: Array.isArray(sp.deck) ? sp.deck.map(cloneCard) : [],
          hand: Array.isArray(sp.hand) ? sp.hand.map(cloneCard) : [],
          discard: Array.isArray(sp.discard) ? sp.discard.map(cloneCard) : [],
          removed: Array.isArray(sp.removed) ? sp.removed.map(cloneCard) : [],
          reserve: Array.isArray(sp.reserve) ? sp.reserve.map(cloneCard) : [],
          exhausted: Array.isArray(sp.exhausted) ? sp.exhausted.map(cloneCard) : [],
          banner: banner ? JSON.parse(JSON.stringify(banner)) : null,
          ...(sp.bannerAtkTurn != null ? { bannerAtkTurn: sp.bannerAtkTurn } : {}),
          ...(sp.bannerDefTurn != null ? { bannerDefTurn: sp.bannerDefTurn } : {}),
          placedEther: Boolean(sp.placedEther),
          attacksDeclared: sp.attacksDeclared || 0,
          firstTurn: Boolean(sp.firstTurn),
          nextDiscount: sp.nextDiscount || 0
        });
      }

      let response = null;
      if (snapshot.response?.type === 'final') {
        response = { type: 'final' };
      } else if (snapshot.response?.type === 'attack') {
        const sr = snapshot.response;
        const attackerOwner = players[sr.attackerSide];
        const defenderOwner = players[sr.defenderSide];
        const attackerRes = attackerOwner?.team.find(r => r.template.id === sr.attackerId);
        const defenderRes = defenderOwner?.team.find(r => r.template.id === sr.defenderId);
        if (attackerOwner && defenderOwner && attackerRes && defenderRes) {
          const phasedDefense = new Map();
          for (const [side, resId, delta] of sr.phasedDefense || []) {
            const target = players[side]?.team.find(r => r.template.id === resId);
            if (target) phasedDefense.set(target, delta);
          }
          response = {
            type: 'attack',
            attacker: { owner: attackerOwner, resonant: attackerRes },
            defender: { owner: defenderOwner, resonant: defenderRes },
            preventRemaining: sr.preventRemaining || 0,
            cancelled: Boolean(sr.cancelled),
            nyraPenalty: Boolean(sr.nyraPenalty),
            links: Array.isArray(sr.links) ? sr.links.filter(link => typeof link?.cardId === 'string') : [],
            ...(phasedDefense.size ? { phasedDefense } : {})
          };
        }
      }

      const state = {
        screen: 'game',
        deckId: snapshot.deckId || players[0].deckId,
        aiDeckId: snapshot.aiDeckId || players[1].deckId,
        aiDifficulty: snapshot.aiDifficulty || 'normal',
        matchFormat: snapshot.matchFormat === 'bo3' ? 'bo3' : (snapshot.series?.format === 'bo3' ? 'bo3' : 'bo1'),
        series: snapshot.series && typeof snapshot.series === 'object' ? JSON.parse(JSON.stringify(snapshot.series)) : null,
        selected: Array.isArray(snapshot.selected) ? snapshot.selected.slice() : players[0].team.map(r => r.template.id),
        selectedBanner: snapshot.selectedBanner || null,
        firstPlayer: snapshot.firstPlayer ?? 0,
        activeIndex: snapshot.activeIndex ?? 0,
        turnNumber: snapshot.turnNumber ?? 1,
        turn: snapshot.turn ?? snapshot.turnNumber ?? 1,
        phase: snapshot.phase || 'inicio',
        battleCancelledTurn: snapshot.battleCancelledTurn ?? null,
        mulliganUsed: Boolean(snapshot.mulliganUsed),
        matchStartedAt: snapshot.matchStartedAt || Date.now(),
        matchFinishedAt: null,
        finishedStatsOpen: false,
        logs: Array.isArray(snapshot.logs) ? snapshot.logs.slice(0, 30) : [],
        matFocus: snapshot.matFocus || null,
        busy: false,
        cardSequence: false,
        effectSequence: 0,
        responseChoicePending: false,
        handMenu: null,
        fieldAbilityMenu: null,
        players,
        response
      };

      const computedSeq = maxNumericUid(players, snapshot.idSequence || 0);
      return { state, idSequence: computedSeq };
    }

    function clear() {
      try {
        getStorage()?.removeItem(MATCH_STORAGE_KEY);
      } catch {}
    }

    function save(state, opts = {}) {
      if (!canSave(state, opts)) return false;
      try {
        const storage = getStorage();
        if (!storage) return false;
        storage.setItem(MATCH_STORAGE_KEY, JSON.stringify(serialize(state, opts)));
        return true;
      } catch {
        return false;
      }
    }

    function readRawSnapshot() {
      try {
        const storage = getStorage();
        if (!storage) return null;
        const raw = storage.getItem(MATCH_STORAGE_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
      } catch {
        clear();
        return null;
      }
    }

    function load() {
      const raw = readRawSnapshot();
      if (!raw) return null;
      const restored = deserialize(raw);
      if (!restored) {
        clear();
        return null;
      }
      return restored;
    }

    function peekSummary() {
      const raw = readRawSnapshot();
      if (!raw) return null;
      const restored = deserialize(raw);
      if (!restored) {
        clear();
        return null;
      }
      return {
        turnNumber: restored.state.turnNumber,
        phase: restored.state.phase,
        playerDeckId: restored.state.players[0].deckId,
        aiDeckId: restored.state.players[1].deckId,
        savedAt: raw.savedAt || null
      };
    }

    function hasSavedMatch() {
      return Boolean(peekSummary());
    }

    return {
      MATCH_STORAGE_KEY,
      SCHEMA_VERSION,
      canSave,
      serialize,
      deserialize,
      save,
      load,
      peekSummary,
      hasSavedMatch,
      clear
    };
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.createPersistence = createPersistence;
  if (typeof module === 'object' && module.exports) module.exports = createPersistence;
})();
