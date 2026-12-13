(() => {
  'use strict';

  const Catalog = globalThis.Aethelgate?.Catalog || (typeof require === 'function' ? require('../data/catalog.js') : null);
  const DeckRules = globalThis.Aethelgate?.DeckRules || (typeof require === 'function' ? require('../engine/deck-rules.js') : null);

  function createAI(ctx = {}) {
    const S = () => (typeof ctx.state === 'function' ? ctx.state() : ctx.state);
    const BANNER = ctx.BANNER || Catalog?.BANNER;
    const cardTemplate = ctx.cardTemplate || Catalog?.cardTemplate;
    const artifactInfo = ctx.artifactInfo || Catalog?.artifactInfo;
    const equipChoices = ctx.equipChoices || DeckRules?.equipChoices;
    const canEquip = ctx.canEquip || DeckRules?.canEquip;
    const alive = ctx.alive || (p => p.team.filter(r => !r.dead));
    const ownArtifactResonants = ctx.ownArtifactResonants || (p => alive(p).filter(r => r.artifacts.length > 0));
    const availableEther = ctx.availableEther || (p => p.reserve.length);
    const atkNow = ctx.atkNow;
    const defNow = ctx.defNow;
    const effectiveCost = ctx.effectiveCost;
    const canEnterBattle = ctx.canEnterBattle;
    const ethari = ctx.ethari;
    const placeEther = ctx.placeEther;
    const equip = ctx.equip;
    const playCard = ctx.playCard;
    const activatePaidArtifact = ctx.activatePaidArtifact;
    const payThenPlay = ctx.payThenPlay;
    const removeFromHand = ctx.removeFromHand;
    const moveToDiscard = ctx.moveToDiscard || ((p, card) => p.discard.push(card));
    const finishProtocol = ctx.finishProtocol;
    const showResonantAbility = ctx.showResonantAbility;
    const showArtifactAbility = ctx.showArtifactAbility || (async () => true);
    const declareAttacker = ctx.declareAttacker;
    const endTurn = ctx.endTurn;
    const addLog = ctx.addLog || (() => {});
    const render = ctx.render || (() => {});
    const setResponseResolver = ctx.setResponseResolver || (() => {});
    const restoreIntegrity = ctx.restoreIntegrity || ((r, amount) => {
      const actual = Math.min(amount, Math.max(0, r.template.maxInt - r.int));
      r.int += actual;
      return actual;
    });

    const pause = ctx.pause || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    const fastMode = Boolean(ctx.fastMode);

    function opponentOf(p) {
      const match = S();
      const idx = match.players?.indexOf(p) ?? -1;
      return idx >= 0 ? match.players[1 - idx] : match.players?.[0];
    }

    function isCurrentAITurn(p) {
      const match = S();
      return Boolean(p) && match.screen === 'game' && match.players?.[match.activeIndex] === p && p.isAI;
    }

    function aiPause(minimum = 1050, variation = 550) {
      if (fastMode) return Promise.resolve();
      const movementWait = globalThis.AethelgateCardMotion?.pendingMs?.() || 0;
      return pause(Math.max(minimum + Math.random() * variation, Math.min(3000, movementWait + 180)));
    }

    function cardRetentionScore(p, card) {
      const budget = availableEther(p) + 1;
      const t = cardTemplate(card.cardId), cost = effectiveCost(p, t);
      const copies = p.hand.filter(c => c.cardId === card.cardId).length;
      const delayed = Math.max(0, cost - budget);
      const usefulArtifact = t.kind === 'artifact' && alive(p).some(r => canEquip(r, t.id)) && cost <= budget;
      return delayed * 2 + (copies - 1) * 2 - Number(usefulArtifact) * 3 - Number(Boolean(t.unique));
    }

    function chooseAIEther(p) {
      const hand = p.hand.slice();
      if (p.difficulty === 'easy') return hand.sort((a, b) => cardTemplate(a.cardId).cost - cardTemplate(b.cardId).cost)[0];
      return hand.sort((a, b) => cardRetentionScore(p, b) - cardRetentionScore(p, a))[0];
    }

    function chooseAIDiscard(p) {
      const hand = p.hand.slice();
      if (!hand.length) return null;
      return hand.sort((a, b) => cardRetentionScore(p, b) - cardRetentionScore(p, a))[0];
    }

    async function aiDefense(attacker, defender) {
      const match = S();
      const response = match.response;
      const ai = response?.defender?.owner || match.players.find(pl => pl.team.includes(defender)) || match.players[1];
      let r = response?.defender?.resonant || defender;
      const hammerBonus = () => attacker.artifacts.filter(a => a.cardId === 'martillo-ethari' && !a.used).length;
      const incomingDamage = () => {
        const diff = atkNow(attacker, r) - defNow(r);
        return diff > 0 ? diff + hammerBonus() : 0;
      };
      const isLethal = () => incomingDamage() >= r.int;
      const shouldDefend = () => ai.difficulty === 'easy' || incomingDamage() > 0;
      const stillActive = () => S() === match && match.screen === 'game' && (!response || (!response.cancelled && response === match.response));

      if (ai.difficulty !== 'easy' && response && stillActive()) {
        const thruster = r.artifacts.find(a => a.cardId === 'propulsor' && !a.used);
        if (thruster && ai.hand.length > 0 && availableEther(ai) >= ethari.tax(r)
          && (isLethal() || (ai.difficulty === 'hard' && incomingDamage() >= 3) || (incomingDamage() >= 2 && r.int <= 4))
          && ethari.payAction(ai, r, 0)) {
          if (!await showArtifactAbility(ai, r, thruster) || S() !== match || match.screen !== 'game') return false;
          const discard = chooseAIDiscard(ai);
          if (discard) {
            removeFromHand(ai, discard);
            moveToDiscard(ai, discard);
            thruster.used = true;
            response.cancelled = true;
            addLog(`La IA activa Propulsor Gravitatorio y descarta ${cardTemplate(discard.cardId).name} para cancelar el ataque.`, 'important');
            render();
            return true;
          }
        }
      }

      if (ai.difficulty !== 'easy' && response && stillActive() && incomingDamage() > 0) {
        const aethyr = alive(ai).find(ally => ally !== r && ally.template.id === 'aethyr' && !ally.abilityUsed && ethari.canAbility?.(ai, ally));
        if (aethyr) {
          const aethyrDef = Math.max(0, defNow(aethyr) - (response.nyraPenalty ? 1 : 0));
          const aethyrDiff = atkNow(attacker, aethyr) - aethyrDef;
          const aethyrDamage = aethyrDiff > 0 ? aethyrDiff + hammerBonus() : 0;
          if (aethyrDamage < incomingDamage() && (aethyrDamage < aethyr.int || isLethal())) {
            await ethari.ability(ai, aethyr);
            if (S() !== match || match.screen !== 'game') return false;
            r = match.response?.defender?.resonant || r;
          }
        }
      }

      const protector = alive(ai).find(ally => ally.template.id === 'darek' && !ally.stunnedUntil && !ethari.isFreezeLocked(ally) && !ally.abilityUsed);
      if (stillActive() && protector && shouldDefend() && ethari.payAction(ai, protector, 1)) {
        if (!await showResonantAbility(ai, protector) || S() !== match || match.screen !== 'game') return false;
        protector.abilityUsed = true;
        r.defCombat += r.artifacts.length ? 2 : 1;
        addLog(`Darek protege a ${r.template.name} con su habilidad defensiva.`);
      }

      if (stillActive()) {
        for (const a of r.artifacts) {
          if (a.cardId !== 'escudo-cinetico' || a.used || !shouldDefend() || availableEther(ai) < ethari.costAction(ai, r, 1)) continue;
          if (!await activatePaidArtifact(ai, r, a, 1, () => {
            a.used = true;
            r.defCombat += 1;
            addLog('La IA activa Escudo Cinético MK-02.');
          })) return false;
          break;
        }
      }

      if (ai.difficulty !== 'easy' && response && stillActive() && incomingDamage() > 0) {
        const barrier = ai.hand.find(c => c.cardId === 'barrera-convergencia');
        const barrierInfo = barrier && cardTemplate(barrier.cardId);
        if (barrier && barrierInfo && (isLethal() || incomingDamage() >= (ai.difficulty === 'hard' ? 2 : 3))
          && ethari.channels?.(ai, barrierInfo).includes(r)
          && ethari.cost(ai, barrierInfo, r) <= availableEther(ai)) {
          await ethari.play(ai, barrier, r);
          if (S() !== match || match.screen !== 'game') return false;
          r = match.response?.defender?.resonant || r;
        }
      }

      if (ai.difficulty !== 'easy' && response && stillActive() && incomingDamage() > 0) {
        const realityShift = ai.hand.find(c => c.cardId === 'desfase-realidad');
        const shiftInfo = realityShift && cardTemplate(realityShift.cardId);
        if (realityShift && shiftInfo && (isLethal() || incomingDamage() >= 2 || (ai.difficulty === 'hard' && !attacker.desfase))) {
          const ch = ethari.channels?.(ai, shiftInfo)
            .filter(x => ethari.cost(ai, shiftInfo, x, { targets: [attacker] }) <= availableEther(ai))
            .sort((a, b) => ethari.cost(ai, shiftInfo, a, { targets: [attacker] }) - ethari.cost(ai, shiftInfo, b, { targets: [attacker] }))[0];
          if (ch) {
            await ethari.play(ai, realityShift, ch);
            if (S() !== match || match.screen !== 'game') return false;
            r = match.response?.defender?.resonant || r;
          }
        }
      }

      if (ai.difficulty !== 'easy' && response && stillActive() && incomingDamage() > 0 && attacker.desfase) {
        const exhaust = ai.hand.find(c => c.cardId === 'agotamiento-desfase');
        const exhaustInfo = exhaust && cardTemplate(exhaust.cardId);
        if (exhaust && exhaustInfo && (isLethal() || incomingDamage() >= 2 || ai.difficulty === 'hard')) {
          const ch = ethari.channels?.(ai, exhaustInfo)
            ?.filter(x => ethari.cost(ai, exhaustInfo, x, { targets: [attacker] }) <= availableEther(ai))
            .sort((a, b) => ethari.cost(ai, exhaustInfo, a, { targets: [attacker] }) - ethari.cost(ai, exhaustInfo, b, { targets: [attacker] }))[0];
          if (ch) {
            await ethari.play(ai, exhaust, ch);
            if (S() !== match || match.screen !== 'game') return false;
            r = match.response?.defender?.resonant || r;
          }
        }
      }

      const tryPlayDefenseProtocol = async (cardId, shouldPlay = true) => {
        if (!shouldPlay || ai.difficulty === 'easy' || !response || !stillActive() || incomingDamage() <= 0) return false;
        const card = ai.hand.find(c => c.cardId === cardId);
        const info = card && cardTemplate(card.cardId);
        if (!card || !info) return false;
        const ch = alive(ai).find(x => ethari.canChannel(x) && effectiveCost(ai, info, x) <= availableEther(ai));
        if (!ch) return false;
        await playCard(ai, card);
        if (S() !== match || match.screen !== 'game') return 'aborted';
        r = match.response?.defender?.resonant || r;
        return true;
      };

      if (await tryPlayDefenseProtocol('barrera-de-escarcha', isLethal() || incomingDamage() >= 3) === 'aborted') return false;
      if (await tryPlayDefenseProtocol('respuesta-instintiva', r.template.faction === 'Drkónic' && (isLethal() || incomingDamage() >= 2 || ai.difficulty === 'hard')) === 'aborted') return false;
      const frostAttacker = response?.attacker?.resonant;
      const canWeakenAttacker = () => frostAttacker && (frostAttacker.frostCounters || 0) < 3;
      const needsDefense = () => isLethal() || incomingDamage() >= 2 || ai.difficulty === 'hard';
      if (await tryPlayDefenseProtocol('tormenta-de-escarcha', canWeakenAttacker() && needsDefense()
        && alive(opponentOf(ai)).filter(target => (target.frostCounters || 0) < 3).length >= 2) === 'aborted') return false;
      if (await tryPlayDefenseProtocol('carambano-de-hielo', canWeakenAttacker() && needsDefense()) === 'aborted') return false;
      if (await tryPlayDefenseProtocol('suelo-de-escarcha', isLethal() || incomingDamage() >= 2 || ai.difficulty === 'hard') === 'aborted') return false;
      if (await tryPlayDefenseProtocol('cobertura', isLethal() || incomingDamage() >= 2 || ai.difficulty === 'hard') === 'aborted') return false;
      if (await tryPlayDefenseProtocol('escudo-ultima', !(response.preventRemaining > 0) && (isLethal() || incomingDamage() >= 3 || (ai.difficulty === 'hard' && incomingDamage() >= 2 && r.artifacts.length >= 2))) === 'aborted') return false;

      return true;
    }

    function aiCombatScore(attacker, defender, power, nyra = false) {
      const margin = power - Math.max(0, defNow(defender) - Number(nyra));
      const hammer = r => Number(r.artifacts.some(a => a.cardId === 'martillo-ethari' && !a.used));
      if (margin < 0) {
        const damage = -margin + hammer(defender);
        return -damage - (damage >= attacker.int ? 10 : 0);
      }
      if (!margin) return 0;
      const damage = margin + hammer(attacker);
      const phaseBonus = !defender.desfase && attacker.artifacts.some(a => a.cardId === 'guanteletes-concentracion' && !a.used) ? .6 : 0;
      return Math.min(damage, defender.int) + (damage >= defender.int ? 10 : 0) + (atkNow(defender) + defender.artifacts.length) * .05 + phaseBonus;
    }

    function findAITarget(p, attacker, nyra) {
      // El ataque ya está declarado. Evalúa al defensor con el número de ataques anterior.
      const declared = { ...attacker, attackCount: attacker.attackCount - 1 };
      const targets = alive(opponentOf(p)).filter(r => ethari.canAttack(p, declared, r));
      if (p.difficulty === 'easy') return targets.sort((a, b) => (defNow(a) - defNow(b)) * .65 + (a.int - b.int) * .35)[0];
      const score = defender => aiCombatScore(attacker, defender, atkNow(attacker, defender), nyra);
      return targets.sort((a, b) => score(b) - score(a))[0];
    }

    function nextAIAttacker(p, attempted) {
      if (S().battleCancelledTurn === S().turnNumber) return null;
      const candidates = alive(p).filter(r => ethari.canAttack(p, r));
      const rival = opponentOf(p);
      if (p.difficulty === 'easy') return candidates.find(r => !attempted.has(r));
      if (p.difficulty === 'normal') {
        let best, bestScore = 0;
        const first = p.attacksDeclared === 0;
        for (const attacker of candidates) {
          if (attempted.has(attacker)) continue;
          const bonus = Number(first && p.banner?.id === BANNER.id)
            + attacker.artifacts.filter(a => first && a.cardId === 'karambit').length;
          for (const defender of alive(rival).filter(r => ethari.canAttack(p, attacker, r))) {
            const score = aiCombatScore(attacker, defender, atkNow(attacker, defender) + bonus);
            if (score > bestScore) { best = attacker; bestScore = score; }
          }
        }
        return best;
      }
      let best, bestScore = 0;
      for (const attacker of candidates) {
        const first = p.attacksDeclared === 0;
        const rifles = attacker.artifacts.filter(a => a.cardId === 'rifle' && !a.used).length;
        const rifleBonus = p.discard.map(c => cardTemplate(c.cardId)).filter(c => c.kind === 'artifact')
          .sort((a, b) => b.cost - a.cost).slice(0, rifles).reduce((sum, c) => sum + c.cost, 0);
        const bonus = Number(first && p.banner?.id === BANNER.id)
          + attacker.artifacts.filter(a => first && a.cardId === 'karambit').length
          + 2 * Math.min(p.deck.length, attacker.artifacts.filter(a => a.cardId === 'guanteletes').length) + rifleBonus;
        const nyra = attacker.template.id === 'nyra' && attacker.artifacts.length > 0 && !attacker.abilityUsed && availableEther(p) >= ethari.costAction(p, attacker, 1);
        for (const defender of alive(rival).filter(r => ethari.canAttack(p, attacker, r))) {
          const vaelBonus = Number(attacker.template.id === 'vaelthara' && !attacker.vaelUsed && defender.desfase && p.hand.length > 0);
          const thaelBonus = Number(attacker.template.id === 'thaelkora' && !attacker.thaelkoraUsed && defender.desfase && availableEther(p) >= ethari.costAction(p, attacker, 1));
          const power = atkNow(attacker, defender) + bonus + vaelBonus + thaelBonus;
          const score = aiCombatScore(attacker, defender, power, nyra);
          if (score > bestScore) { best = attacker; bestScore = score; }
        }
      }
      return best;
    }

    function aiPreparationBudget(p) {
      const ether = availableEther(p);
      if (p.difficulty === 'easy' || ether < 2) return ether;
      const defenders = alive(p);
      const hasBasicDefense = defenders.some(r => r.template.id === 'darek' || r.template.id === 'aethyr' || r.artifacts.some(a => a.cardId === 'escudo-cinetico'))
        || p.hand.some(c => c.cardId === 'cobertura' || c.cardId === 'suelo-de-escarcha')
        || (p.hand.some(c => c.cardId === 'barrera-convergencia') && Math.max(1, 3 - p.exhausted.length) <= 2);
      if (p.difficulty === 'normal') {
        if (ether < 3) return ether;
        const hasNormalDefense = hasBasicDefense
          || p.hand.some(c => c.cardId === 'desfase-realidad')
          || (p.hand.some(c => c.cardId === 'agotamiento-desfase') && alive(opponentOf(p)).some(r => r.desfase));
        return Math.max(0, ether - Number(hasNormalDefense));
      }
      let reserve = 0;
      if (ether >= 3 && ((p.hand.some(c => c.cardId === 'interferencia') && defenders.some(r => r.artifacts.length))
        || p.hand.some(c => c.cardId === 'desfase-realidad')
        || (p.hand.some(c => c.cardId === 'agotamiento-desfase') && alive(opponentOf(p)).some(r => r.desfase))
        || p.hand.some(c => c.cardId === 'barrera-de-escarcha')
        || (p.hand.some(c => c.cardId === 'respuesta-instintiva') && defenders.some(r => r.template.faction === 'Drkónic')))) {
        reserve = 2;
      }
      if (hasBasicDefense) {
        reserve = Math.max(reserve, 1);
      }
      if (ether >= 4 && p.hand.some(c => c.cardId === 'escudo-ultima') && defenders.some(r => r.int <= 5)) {
        reserve = Math.max(reserve, 2);
      }
      return Math.max(0, ether - Math.min(reserve, 2));
    }

    function chooseAIEquipment(p, budget) {
      const team = alive(p);
      const value = t => 1 + t.atk * 2 + t.def;
      let best;
      for (const card of p.hand) {
        const t = cardTemplate(card.cardId);
        if (t.kind !== 'artifact' || t.cost > budget) continue;
        for (const target of team) {
          for (const replaceUid of equipChoices(target, t.id)) {
            const old = replaceUid && artifactInfo(target.artifacts.find(a => a.uid === replaceUid));
            const gain = value(t) - (old ? value(old) : 0);
            if (p.difficulty !== 'easy' && gain <= 0) continue;
            const roleBias = p.difficulty === 'easy' ? 0
              : t.atk > t.def ? atkNow(target) * .45 - (target.template.atk <= 1 ? .6 : 0)
                : t.def > t.atk ? defNow(target) * .25 + (1 - target.int / target.template.maxInt) * .9 + (['aethyr', 'darek'].includes(target.template.id) ? .5 : 0)
                  : 0;
            const score = p.difficulty === 'easy' ? -target.artifacts.length : p.difficulty === 'hard'
              ? gain - t.cost * .35 + atkNow(target) * .2 + target.int / target.template.maxInt + roleBias
              : gain - target.artifacts.length * .25 + roleBias;
            if (!best || score > best.score) best = { card, target, replaceUid, cost: t.cost, score };
          }
        }
        if (best && p.difficulty === 'easy') break;
      }
      return best;
    }

    async function aiPlayPreparation(p) {
      const limit = p.difficulty === 'easy' ? 2 : p.difficulty === 'hard' ? 5 : 3;
      for (let actions = 0; actions < limit; actions++) {
        if (!isCurrentAITurn(p)) return;
        await aiPause();
        if (!isCurrentAITurn(p)) return;
        const budget = aiPreparationBudget(p);
        const kaira = alive(p).find(r => r.template.id === 'kaira' && !r.stunnedUntil && !ethari.isFreezeLocked(r) && r.artifacts.length && !r.abilityUsed);
        if (kaira && p.deck.length && p.hand.length < 6 && budget >= ethari.costAction(p, kaira, 1)) {
          ethari.payAction(p, kaira, 1);
          if (!await showResonantAbility(p, kaira)) return;
          kaira.abilityUsed = true;
          const top = p.deck.splice(0, 3);
          const chosen = top.filter(c => cardTemplate(c.cardId).kind === 'artifact').sort((a, b) => cardTemplate(b.cardId).cost - cardTemplate(a.cardId).cost)[0];
          if (chosen) p.hand.push(chosen);
          p.deck.push(...top.filter(c => c !== chosen));
          addLog(chosen ? `La IA activa a Kaira y añade ${cardTemplate(chosen.cardId).name} a su mano.` : 'Kaira no encuentra ningún Artefacto.', 'good');
          render();
          await ethari.afterResonantAbility(p, kaira);
          continue;
        }
        const droneOwner = alive(p).find(r => r.int < r.template.maxInt && r.artifacts.some(a => a.cardId === 'dron' && !a.used));
        const drone = droneOwner?.artifacts.find(a => a.cardId === 'dron' && !a.used);
        if (drone && budget >= ethari.costAction(p, droneOwner, 1)) {
          if (!await activatePaidArtifact(p, droneOwner, drone, 1, () => {
            drone.used = true;
            const healed = restoreIntegrity(droneOwner, 1);
            addLog(`La IA usa el Dron Médico: ${droneOwner.template.name} restaura ${healed} INT.`, 'good');
          })) return;
          continue;
        }
        const equipment = chooseAIEquipment(p, budget);
        if (equipment) {
          const { card, target, replaceUid, cost } = equipment;
          await payThenPlay(p, cost, () => equip(p, target, card, true, replaceUid));
          continue;
        }
        if (p.deckId === 'ethari' && p.difficulty !== 'easy' && alive(opponentOf(p)).some(r => !r.desfase)) {
          const caster = alive(p).find(r => r.template.id === 'aethlysiel' && budget >= ethari.costAction(p, r, 1) && ethari.canAbility(p, r));
          if (caster) { await ethari.ability(p, caster); continue; }
        }
        if (p.deckId === 'ethari' && await ethari.playAIPreparation(p, canEnterBattle(), budget)) continue;
        const fire = p.hand.find(c => c.cardId === 'fuego');
        const buffTarget = (p.difficulty === 'hard' ? alive(p) : ownArtifactResonants(p)).sort((a, b) => atkNow(b) + Number(b.artifacts.length > 0) - atkNow(a) - Number(a.artifacts.length > 0))[0];
        const fireChannel = alive(p).filter(ethari.canChannel).sort((a, b) => ethari.tax(a) - ethari.tax(b))[0];
        if (canEnterBattle() && fire && buffTarget && fireChannel && budget >= ethari.costAction(p, fireChannel, 1)) {
          await payThenPlay(p, ethari.costAction(p, fireChannel, 1), () => {
            if (ethari.tax(fireChannel)) fireChannel.desfasePaid = true;
            fireChannel.channel = { ...fire };
            removeFromHand(p, fire);
          }, () => {
            buffTarget.atkTurn += buffTarget.artifacts.length ? 2 : 1;
            finishProtocol(p, fire);
            addLog(`La IA juega Fuego Coordinado sobre ${buffTarget.template.name}.`);
          }, fireChannel);
          continue;
        }
        const tryPlayNormalProtocol = async (cardId, canUse, preferChannel) => {
          const card = p.hand.find(c => c.cardId === cardId);
          if (!card || !canUse()) return false;
          const info = cardTemplate(card.cardId);
          const channeler = alive(p).filter(ethari.canChannel)
            .sort((a, b) => (preferChannel ? preferChannel(a, b) : 0) || (effectiveCost(p, info, a) - effectiveCost(p, info, b)))[0];
          if (!channeler || budget < effectiveCost(p, info, channeler)) return false;
          await playCard(p, card);
          return true;
        };
        const preferResilient = (a, b) => (b.int + defNow(b)) - (a.int + defNow(a));
        if (await tryPlayNormalProtocol('juramento-a-veyrath', () => alive(p).some(r => r.template.faction === 'Drkónic'), preferResilient)) continue;
        if (await tryPlayNormalProtocol('cicatrices-de-guerra', () => alive(p).some(r => r.template.faction === 'Drkónic'), preferResilient)) continue;
        if (await tryPlayNormalProtocol('levantamiento-de-marea', () => alive(p).some(r => r.template.maxInt - r.int >= (p.difficulty === 'hard' ? 1 : 2)))) continue;
        if (await tryPlayNormalProtocol('herida-voluntaria', () => canEnterBattle() && alive(p).some(r => ethari.canChannel(r) && r.int >= 2), (a, b) => (Number(b.int > 1) - Number(a.int > 1)) || (b.int - a.int))) continue;
        const rivals = alive(opponentOf(p));
        if (await tryPlayNormalProtocol('congelacion-permanente', () => rivals.some(r => !ethari.isFreezeLocked(r)))) continue;
        if (await tryPlayNormalProtocol('embate-igneo', () => alive(opponentOf(p)).some(r => (r.burnCounters || 0) < 3))) continue;
        const update = p.hand.find(c => c.cardId === 'actualizacion' && budget >= effectiveCost(p, cardTemplate(c.cardId)) && p.hand.length < 5 && p.deck.length >= 2);
        if (update) { await playCard(p, update); continue; }
        break;
      }
    }

    async function runAITurn() {
      const match = S(), p = match.players?.[match.activeIndex];
      if (!isCurrentAITurn(p) || match.response) return;
      if (match.phase === 'final') {
        await endTurn(p);
        return;
      }
      match.busy = true;
      render();
      if (match.phase === 'inicio') {
        await aiPause();
        if (!isCurrentAITurn(p)) return;
        if (!p.placedEther && p.hand.length) placeEther(p, chooseAIEther(p));
        await aiPause();
        if (!isCurrentAITurn(p)) return;
        match.phase = 'preparacion';
        render();
      }
      if (match.phase === 'preparacion') {
        await aiPlayPreparation(p);
        if (!isCurrentAITurn(p)) return;
        await aiPause();
        if (!isCurrentAITurn(p)) return;
        if (canEnterBattle()) {
          match.phase = 'batalla';
          render();
        }
      }
      if (match.phase === 'batalla') {
        await aiPause();
        if (!isCurrentAITurn(p)) return;
        const attempted = new Set(p.team.filter(r => r.attackCount > 0));
        let r;
        while ((r = nextAIAttacker(p, attempted))) {
          attempted.add(r);
          const attackCount = r.attackCount || 0;
          match.aiDeclaringAttack = true;
          try {
            await declareAttacker(p, r);
          } finally {
            match.aiDeclaringAttack = false;
            if (isCurrentAITurn(p)) render();
          }
          if (!isCurrentAITurn(p)) return;
          if (S().battleCancelledTurn === S().turnNumber) break;
          if ((r.attackCount || 0) === attackCount) break;
          await aiPause(2300, 400);
          if (!isCurrentAITurn(p)) return;
        }
        match.phase = 'recuperacion';
        render();
      }
      if (match.phase === 'recuperacion') {
        await aiPause();
        if (!isCurrentAITurn(p)) return;
      }
      const rival = opponentOf(p);
      if (rival?.isAI) {
        match.phase = 'final';
        match.busy = false;
        match.response = null;
        render();
        endTurn(p);
        return;
      }
      match.phase = 'final';
      match.busy = false;
      match.response = { type: 'final' };
      addLog('Fase Final de la IA: puedes jugar una Acción Rápida válida o terminar el turno.');
      const responseDone = new Promise(resolve => { setResponseResolver(resolve); });
      render();
      await responseDone;
      if (!isCurrentAITurn(p)) return;
      match.response = null;
      setResponseResolver(null);
      endTurn(p);
    }

    return {
      aiDefense, aiCombatScore, findAITarget, nextAIAttacker,
      runAITurn, isCurrentAITurn, aiPause, chooseAIEther, chooseAIDiscard,
      aiPreparationBudget, chooseAIEquipment, aiPlayPreparation
    };
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.createAI = createAI;
  if (typeof module === 'object' && module.exports) module.exports = createAI;
})();
