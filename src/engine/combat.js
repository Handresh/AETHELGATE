(() => {
  'use strict';

  const Catalog = globalThis.Aethelgate?.Catalog || (typeof require === 'function' ? require('../data/catalog.js') : null);

  function createCombat(ctx = {}) {
    const S = () => (typeof ctx.state === 'function' ? ctx.state() : ctx.state);
    const BANNER = ctx.BANNER || Catalog?.BANNER;
    const cardTemplate = ctx.cardTemplate || Catalog?.cardTemplate;
    const ethari = ctx.ethari || {};
    const alive = ctx.alive || (p => p.team.filter(r => !r.dead));
    const atkNow = ctx.atkNow || (r => Math.max(0, r.template.atk + (r.atkTurn || 0) + (r.atkCombat || 0) + (r.atkUntilCombatEnds || 0) + (r.kryssaraAtk || 0)));
    const defNow = ctx.defNow || (r => Math.max(0, r.template.def + (r.defTurn || 0) + (r.defCombat || 0) + (r.defUntilCombatEnds || 0)));
    const availableEther = ctx.availableEther || (p => p.reserve.length);
    const combatRef = ctx.combatRef || (resonant => ({ side: S().players.findIndex(p => p.team.includes(resonant)), id: resonant.template.id }));
    const addCombatFX = ctx.addCombatFX || (() => {});
    const playAudio = ctx.playAudio || (() => {});
    const render = ctx.render || (() => {});
    const addLog = ctx.addLog || (() => {});
    const ask = ctx.ask || (() => {});
    const chooseResonant = ctx.chooseResonant || (() => {});
    const findAITarget = ctx.findAITarget || (() => null);
    const aiDefense = ctx.aiDefense || (async () => true);
    const showResonantAbility = ctx.showResonantAbility || (async () => true);
    const showArtifactAbility = ctx.showArtifactAbility || (async () => true);
    const showBannerAbility = ctx.showBannerAbility || (async () => true);
    const payThenPlay = ctx.payThenPlay || (async (_p, _c, deploy, resolve) => { await deploy?.(); await resolve?.(); return true; });
    const animateAttack = ctx.animateAttack || (async () => false);
    const applyDamage = ctx.applyDamage || (() => {});
    const offerLethalInterception = ctx.offerLethalInterception || null;
    const checkVictory = ctx.checkVictory || (() => false);
    const setResponseResolver = ctx.setResponseResolver || (() => {});

    const MAX_BURN_COUNTERS = 3;
    const MAX_FROST_COUNTERS = 3;
    const burnCount = r => r.burnCounters ?? 0;
    const frostCount = r => Math.min(MAX_FROST_COUNTERS, r.frostCounters ?? 0);
    const isFrozen = r => Boolean(r && !r.dead && frostCount(r) >= 1);

    function drkoniaSwordBonus(holder, opponent) {
      const template = opponent?.template;
      if (!template) return 0;
      const qualifies = template.faction === 'Ethari' || template.faction === 'Humano' ||
        (!template.faction && Catalog.RESONANTS.some(r => r.id === template.id));
      return qualifies ? 2 * (holder.artifacts || []).filter(a => a.cardId === 'espada-de-drkonia').length : 0;
    }

    function reportDrkoniaSword(holder, opponent) {
      const bonus = drkoniaSwordBonus(holder, opponent);
      if (bonus) addLog(`Espada de Drkonia: ${holder.template.name} obtiene +${bonus} ATK durante este combate.`, 'good');
    }

    function addBurnCounter(r) {
      if (r.dead || burnCount(r) >= MAX_BURN_COUNTERS) return;
      r.burnCounters = burnCount(r) + 1;
      playAudio('burn');
      addLog(`${r.template.name} recibe un contador de Quemadura (${r.burnCounters}/${MAX_BURN_COUNTERS}).`, 'important');
    }

    function stunResonant(r, expiresOn, sourceName) {
      if (r.dead) return;
      r.stunnedUntil = Math.max(r.stunnedUntil || 0, expiresOn);
      addCombatFX('stun', { target: combatRef(r) }, 450);
      addLog(`${sourceName} aturde a ${r.template.name}.`, 'important');
    }

    function frostExpiryTurns(r, currentTurn) {
      // Old saves preserve their original expiry when they lack per-counter data.
      return Array.from({ length: frostCount(r) }, (_, index) => {
        const expiry = r.frostExpiresOn?.[index];
        return Number.isInteger(expiry) ? expiry : currentTurn;
      });
    }

    function addFrostCounter(r, amount = 1) {
      const before = frostCount(r);
      const after = Math.min(MAX_FROST_COUNTERS, before + amount);
      if (r.dead || before >= after) return;
      const added = after - before;
      const turn = S().turnNumber;
      r.frostExpiresOn = frostExpiryTurns(r, turn).concat(Array(added).fill(turn + 1));
      r.frostCounters = after;
      playAudio('frost');
      addLog(`${r.template.name} recibe ${added} ${added === 1 ? "contador" : "contadores"} de Escarcha (${r.frostCounters}/${MAX_FROST_COUNTERS}) con vigencia hasta el final del turno ${turn + 1}.`, 'important');
    }

    function dispelFrost(removeExpiredOnly = false) {
      const { players, turnNumber } = S();
      let cleared = 0;
      for (const owner of players) {
        for (const r of owner.team) {
          const count = frostCount(r);
          if (!count) continue;
          const remaining = removeExpiredOnly
            ? frostExpiryTurns(r, turnNumber).filter(expiry => expiry > turnNumber)
            : [];
          const removed = count - remaining.length;
          r.frostExpiresOn = remaining;
          r.frostCounters = remaining.length;
          if (!removed) continue;
          cleared += removed;
          addLog(`Se disipan ${removed} de Escarcha de ${r.template.name}.`, 'good');
        }
      }
      return cleared;
    }

    const clearEndTurnFrost = () => dispelFrost(true);

    function resolveEndTurnBurns(active) {
      const match = S();
      const opponent = match.players[1 - match.players.indexOf(active)];
      for (const owner of [active, opponent]) {
        for (const r of alive(owner)) {
          const count = burnCount(r);
          if (!count) continue;
          r.burnCounters = 0;
          addLog(`${r.template.name}: se disipa la Quemadura e inflige ${count} de daño directo.`, 'important');
          applyDamage(r, count, owner);
          if (match.screen !== 'game') return;
        }
      }
    }

    function declareAttacker(p, attacker) {
      if (!ethari.canAttack(p, attacker) || !ethari.payAction(p, attacker, 0)) return;
      const match = S();
      const defenderOwner = match.players[1 - match.players.indexOf(p)];
      if (!alive(defenderOwner).some(r => r.defendedCount < 2) || ctx.resolveBleeding?.(attacker) === false) return;
      attacker.attackCount = (attacker.attackCount || 0) + 1;
      attacker.attacked = !ethari.canAttack(p, attacker);
      const first = p.attacksDeclared === 0;
      p.attacksDeclared++;
      addCombatFX('declare', { attacker: combatRef(attacker) }, 1600);
      render();
      addLog(`${attacker.template.name} es declarado atacante. Sus efectos se resuelven antes de elegir defensor.`, 'important');
      const options = { guantelets: [], rifles: [], visorBottom: [], activateNyra: false };
      const finish = () => resolveAttackTriggers(p, attacker, first, options);

      const applyNyra = async () => {
        options.activateNyra = ethari.payAction(p, attacker, 1);
        if (options.activateNyra) {
          if (!await showResonantAbility(p, attacker)) return finish();
          attacker.abilityUsed = true;
          addLog(`${attacker.template.name} activa su habilidad de ataque.`);
        }
        return finish();
      };

      const nyraChoice = () => {
        if (attacker.template.id !== 'nyra' || attacker.abilityUsed || !attacker.artifacts.length || !availableEther(p)) return finish();
        if (p.isAI) return applyNyra();
        ask('Nyra: ¿reducir DEF?', [
          { label: 'No activar', detail: 'Conserva tu Ether.' },
          { label: 'Pagar 1 Ether', detail: 'El Resonante que elijas como defensor obtendrá −1 DEF este combate.' }
        ], i => { if (i === 1) applyNyra(); else finish(); }, attacker.template.id);
      };

      const visorCardFor = visor => {
        const deck = p.deck.slice();
        for (const artifact of attacker.artifacts) {
          if (artifact.uid === visor.uid) break;
          if (artifact.cardId === 'guanteletes' && options.guantelets.includes(artifact.uid)) deck.shift();
          if (artifact.cardId === 'visor') {
            const choice = options.visorBottom.find(x => x.artifactUid === artifact.uid);
            if (choice) {
              const cardIndex = deck.findIndex(card => card.uid === choice.cardUid);
              if (cardIndex >= 0) deck.push(...deck.splice(cardIndex, 1));
            }
          }
        }
        return deck[0] || null;
      };

      const visorChoice = (index = 0) => {
        const visors = attacker.artifacts.filter(a => a.cardId === 'visor');
        if (index >= visors.length || !p.deck.length) return nyraChoice();
        const visor = visors[index], seen = visorCardFor(visor);
        if (!seen) return visorChoice(index + 1);
        const top = cardTemplate(seen.cardId);
        if (p.isAI) {
          if (top.kind === 'protocol' && top.cost >= 3) options.visorBottom.push({ artifactUid: visor.uid, cardUid: seen.uid });
          return visorChoice(index + 1);
        }
        ask(`Visor Térmico: ${top.name}`, [
          { cardId: top.id, label: 'Dejar arriba', detail: 'La carta seguirá siendo la próxima en robarse.' },
          { cardId: top.id, label: 'Poner al fondo', detail: 'La carta se coloca al final de tu Memoria de Datos.' }
        ], i => {
          if (i === 1) options.visorBottom.push({ artifactUid: visor.uid, cardUid: seen.uid });
          visorChoice(index + 1);
        }, visor.cardId);
      };

      const rifleChoice = (index = 0, used = new Set()) => {
        const rifles = attacker.artifacts.filter(a => a.cardId === 'rifle' && !a.used);
        if (index >= rifles.length) return visorChoice();
        const rifle = rifles[index], available = p.discard.filter(c => cardTemplate(c.cardId).kind === 'artifact' && !used.has(c.uid));
        if (!available.length) return rifleChoice(index + 1, used);
        if (p.isAI) {
          const chosen = available.slice().sort((a, b) => cardTemplate(b.cardId).cost - cardTemplate(a.cardId).cost)[0];
          options.rifles.push({ artifactUid: rifle.uid, discardUid: chosen.uid });
          used.add(chosen.uid);
          return rifleChoice(index + 1, used);
        }
        ask('Rifle de Plasma: puedes remover un Artefacto del Descarte', [
          { label: 'No activar', detail: 'Conserva el Artefacto en tu Descarte.' },
          ...available.map(c => ({ cardId: c.cardId, label: cardTemplate(c.cardId).name, detail: `Remover · coste ${cardTemplate(c.cardId).cost} · +${cardTemplate(c.cardId).cost} ATK` }))
        ], i => {
          if (i > 0) {
            const chosen = available[i - 1];
            options.rifles.push({ artifactUid: rifle.uid, discardUid: chosen.uid });
            used.add(chosen.uid);
          }
          rifleChoice(index + 1, used);
        }, rifle.cardId);
      };

      const guanteletChoice = (index = 0) => {
        const gloves = attacker.artifacts.filter(a => a.cardId === 'guanteletes');
        if (index >= gloves.length || !p.deck.length) return rifleChoice();
        const glove = gloves[index];
        if (p.isAI) { options.guantelets.push(glove.uid); return guanteletChoice(index + 1); }
        ask('Guanteletes Gravitatorios: ¿enviar la carta superior?', [
          { label: 'No activar', detail: 'Deja la Memoria de Datos intacta.' },
          { label: 'Sí, enviarla al Descarte', detail: 'Obtén +2 ATK durante este combate.' }
        ], i => { if (i === 1) options.guantelets.push(glove.uid); guanteletChoice(index + 1); }, glove.cardId);
      };

      const nurenChoice = async () => {
        for (const nuren of alive(defenderOwner)) {
          if (frostCount(attacker) >= MAX_FROST_COUNTERS) break;
          if (nuren.template.id !== 'nuren' || nuren.dead || ethari.isFreezeLocked?.(nuren) || nuren.stunnedUntil || nuren.nurenUsedTurn === match.turnNumber) continue;
          const cost = ethari.costAction(defenderOwner, nuren, 1);
          if (availableEther(defenderOwner) < cost) continue;
          const activate = defenderOwner.isAI || await new Promise(resolve => ask('Nuren: ¿aplicar Escarcha al atacante?', [
            { label: 'No activar', detail: 'Conserva tu Ether.' },
            { label: `Pagar ${cost} Ether`, detail: `El atacante recibe Escarcha y pierde 1 ATK hasta el final del turno siguiente (máximo ${MAX_FROST_COUNTERS}).` }
          ], choice => resolve(choice === 1), nuren.template.id));
          if (S() !== match || (match.screen && match.screen !== 'game') || attacker.dead) return;
          if (!activate || !ethari.payAction(defenderOwner, nuren, 1)) continue;
          nuren.nurenUsedTurn = match.turnNumber;
          const applied = await showResonantAbility(defenderOwner, nuren, { triggered: true });
          if (S() !== match || (match.screen && match.screen !== 'game') || attacker.dead) return;
          if (applied) {
            addFrostCounter(attacker);
            render();
          }
        }
        return guanteletChoice();
      };

      return nurenChoice();
    }

    async function resolveAttackTriggers(p, attacker, first, options) {
      const match = S();
      if (first && p.banner?.id === BANNER.id) {
        if (!await showBannerAbility(p)) return;
        attacker.atkCombat += 1;
        addLog(`${p.banner.name}: ${attacker.template.name} obtiene +1 ATK.`);
      }
      for (const a of attacker.artifacts) {
        if (a.cardId === 'karambit' && first) {
          if (!await showArtifactAbility(p, attacker, a)) return;
          attacker.atkCombat += 1;
        }
        if (a.cardId === 'guanteletes' && options.guantelets.includes(a.uid) && p.deck.length) {
          if (!await showArtifactAbility(p, attacker, a)) return;
          if (!await payThenPlay(p, 0, () => p.discard.push(p.deck.shift()), () => {
            attacker.atkCombat += 2;
            addLog('Guanteletes: se envía la carta superior del mazo al Descarte; +2 ATK.');
          })) return;
        }
        if (a.cardId === 'rifle' && !a.used) {
          const selection = options.rifles.find(x => x.artifactUid === a.uid);
          const ix = selection ? p.discard.findIndex(c => c.uid === selection.discardUid) : -1;
          if (ix >= 0) {
            if (!await showArtifactAbility(p, attacker, a)) return;
            const info = cardTemplate(p.discard[ix].cardId);
            if (!await payThenPlay(p, 0, () => p.removed.push(p.discard.splice(ix, 1)[0]), () => {
              attacker.atkCombat += info.cost;
              a.used = true;
              addLog(`Rifle: se remueve ${info.name}; +${info.cost} ATK.`);
            })) return;
          }
        }
        if (a.cardId === 'visor' && p.deck.length) {
          if (!await showArtifactAbility(p, attacker, a)) return;
          const choice = options.visorBottom.find(x => x.artifactUid === a.uid);
          const cardIndex = choice ? p.deck.findIndex(card => card.uid === choice.cardUid) : -1;
          const seen = cardIndex >= 0 ? p.deck[cardIndex] : p.deck[0];
          const top = cardTemplate(seen.cardId);
          if (choice && cardIndex >= 0) {
            const [selected] = p.deck.splice(cardIndex, 1);
            p.deck.push(selected);
            addLog(`Visor: se coloca ${top.name} al fondo de la Memoria de Datos.`);
          } else {
            addLog(`Visor: se mira ${top.name} y se deja arriba.`);
          }
        }
      }

      if (!p.isAI) {
        const defenderOwner = match.players[1 - match.players.indexOf(p)];
        const targets = alive(defenderOwner).filter(r => ethari.canAttack(p, { ...attacker, attackCount: (attacker.attackCount || 1) - 1 }, r));
        if (!targets.length) {
          addLog('No hay un Resonante rival disponible para defender este ataque.');
          render();
          return;
        }
        chooseResonant('Ahora elige al Resonante defensor', targets, defender => { if (defender) resolveAttackArtifact(defender); }, false, {
          kind: 'attack-target',
          attacker,
          nyraPenalty: Boolean(options.activateNyra && attacker.template.id === 'nyra' && attacker.artifacts.length)
        });
      } else {
        const defender = findAITarget(p, attacker, options.activateNyra);
        if (defender) return resolveAttackArtifact(defender);
      }

      function resolveAttackArtifact(defender) {
        const sword = attacker.artifacts.find(a => a.cardId === 'espada-pesada' && !a.used);
        const cards = defender.desfase ? p.discard.slice() : [];
        if (!sword || !cards.length) return resolveAttackTarget(p, attacker, defender, options);
        if (p.isAI) {
          const baseDamage = Math.max(0, atkNow(attacker, defender) - defNow(defender));
          const shouldUse = baseDamage === 0 || baseDamage + 1 >= defender.int;
          if (!shouldUse) return resolveAttackTarget(p, attacker, defender, options);
          const chosen = cards.slice().sort((a, b) => cardTemplate(b.cardId).cost - cardTemplate(a.cardId).cost)[0];
          return applyHeavySword(chosen);
        }
        ask('Espada Pesada: puedes remover una carta del Descarte', [
          { label: 'No activar', detail: 'Conserva las cartas de tu Descarte.' },
          ...cards.map(c => ({ cardId: c.cardId, label: cardTemplate(c.cardId).name, detail: `Remover del Descarte · coste ${cardTemplate(c.cardId).cost}` }))
        ], i => {
          if (i === 0) return resolveAttackTarget(p, attacker, defender, options);
          if (cards[i - 1]) applyHeavySword(cards[i - 1]);
        }, sword.cardId);

        async function applyHeavySword(card) {
          const index = p.discard.findIndex(c => c.uid === card.uid);
          if (index < 0 || sword.used || !defender.desfase) return resolveAttackTarget(p, attacker, defender, options);
          if (!await showArtifactAbility(p, attacker, sword)) return;
          if (!await payThenPlay(p, 0, () => { p.removed.push(p.discard.splice(index, 1)[0]); sword.used = true; }, () => {
            attacker.atkCombat += 1;
            addLog(`Espada Pesada: se remueve ${cardTemplate(card.cardId).name}; ${attacker.template.name} obtiene +1 ATK hasta el final del combate.`, 'good');
          })) return;
          return resolveAttackTarget(p, attacker, defender, options);
        }
      }
    }

    async function resolveAttackTarget(p, attacker, defender, options) {
      const match = S();
      const defenderOwner = match.players[1 - match.players.indexOf(p)];
      defender.defendedCount++;
      if (!await ethari.targeted(attacker, defender)) return;
      if (options.activateNyra && attacker.template.id === 'nyra' && attacker.artifacts.length) {
        defender.defCombat -= 1;
        addLog(`${defender.template.name} pierde 1 DEF por Nyra.`);
      }
      match.response = {
        type: 'attack',
        attacker: { owner: p, resonant: attacker },
        defender: { owner: defenderOwner, resonant: defender },
        preventRemaining: 0,
        cancelled: false,
        preparing: Boolean(defenderOwner.isAI),
        nyraPenalty: Boolean(options.activateNyra && attacker.template.id === 'nyra' && attacker.artifacts.length)
      };
      if (defenderOwner.isAI && !await aiDefense(attacker, defender)) {
        if (match.response) match.response.preparing = false;
        if (S() === match && match.screen === 'game') match.response = null;
        render();
        return;
      }
      if (match.response) match.response.preparing = false;
      const activeDefender = match.response?.defender?.resonant || defender;
      if (p.isAI && defenderOwner.isAI) {
        return resolveCombat(attacker, activeDefender);
      }
      addLog(`${attacker.template.name} ataca a ${activeDefender.template.name}. Elige tus respuestas y pulsa «Resolver combate».`, 'important');
      return new Promise(resolve => { setResponseResolver(resolve); render(); });
    }

    async function redirectAttack(r) {
      const combat = S().response;
      if (combat?.type !== 'attack' || combat.cancelled || combat.defender.resonant === r) return;
      const old = combat.defender.resonant;
      old.defendedCount = Math.max(0, old.defendedCount - 1);
      r.defendedCount++;
      if (combat.nyraPenalty) r.defCombat--;
      old.atkCombat = 0;
      old.defCombat = 0;
      combat.defender.resonant = r;
      combat.preventRemaining = 0;
      r.provocation = true;
      if (!await ethari.targeted(combat.attacker.resonant, r)) return;
      addLog(r.template.name + ' obtiene Provocación y recibe el ataque dirigido a ' + old.template.name + '.', 'important');
    }

    async function applyNyrakPrevention(target, damage, owner) {
      if (!target || damage <= 0 || !owner) return damage;
      const match = S();
      const nyrak = alive(owner).find(r => r.template.id === 'nyrak' && !ethari.isFreezeLocked?.(r) && !r.stunnedUntil && r.nyrakUsedTurn !== match.turnNumber);
      if (!nyrak) return damage;
      const prevented = Math.min(2, damage);
      const activate = owner.isAI
        ? nyrak.int > 1 && (damage >= 2 || damage >= target.int)
        : await new Promise(resolve => ask('Nyrak: ¿reducir el daño de combate?', [
          { label: 'No activar' },
          { label: 'Activar Nyrak', detail: `Autoinflige 1 daño para reducir ${prevented} de daño a ${target.template.name}.` }
        ], i => resolve(i === 1), nyrak.template.id));
      if (!activate || S() !== match || match.screen !== 'game') return damage;
      if (!await showResonantAbility(owner, nyrak, { triggered: true }) || S() !== match || match.screen !== 'game') return damage;
      nyrak.nyrakUsedTurn = match.turnNumber;
      applyDamage(nyrak, 1, owner);
      if (S() !== match || match.screen !== 'game') return damage;
      addLog(`Nyrak autoinflige 1 de daño y reduce en ${prevented} el daño de combate a ${target.template.name}.`, 'good');
      return damage - prevented;
    }

    async function resolveBattleDamageHit({ target, source, damage, owner, impactPlayed, match }) {
      if (!target || damage <= 0 || target.dead) return { target, damage: 0 };
      if (target.noBattleDamageTurn === match.turnNumber) {
        addLog(`${target.template.name} no recibe daño por batalla este turno.`, 'good');
        return { target, damage: 0 };
      }
      damage = await applyNyrakPrevention(target, damage, owner);
      if (S() !== match || match.screen !== 'game') return null;

      let finalTarget = target;
      if (!target.dead && damage >= target.int && typeof offerLethalInterception === 'function') {
        const intercepted = await offerLethalInterception(target, damage, owner, match);
        if (S() !== match || match.screen !== 'game') return null;
        if (intercepted) {
          finalTarget = intercepted.target;
          damage = intercepted.damage;
          if (finalTarget !== target && finalTarget.noBattleDamageTurn === match.turnNumber) {
            addLog(`${finalTarget.template.name} no recibe daño por batalla este turno.`, 'good');
            damage = 0;
          }
        }
      }

      if (!finalTarget.dead && damage > 0) {
        applyDamage(finalTarget, damage, owner, !impactPlayed);
        if (match.screen !== 'game') return null;
        if (!finalTarget.dead && !source.dead && !owner.team.includes(source)) {
          if (source.overloadBurn) {
            for (let i = 0; i < source.overloadBurn; i++) addBurnCounter(finalTarget);
            source.overloadBurn = 0;
          }
          for (const artifact of source.artifacts || []) {
            if (artifact.drkonicUsedTurn === match.turnNumber) continue;
            switch (artifact.cardId) {
              case 'dagas-dobles':
                finalTarget.bleedCounters = (finalTarget.bleedCounters || 0) + 1;
                addLog(`Dagas Dobles aplica Sangrado a ${finalTarget.template.name}.`,'important');
                break;
              case 'lanza-llameante':
                if (burnCount(finalTarget) >= MAX_BURN_COUNTERS) continue;
                addBurnCounter(finalTarget);
                break;
              case 'gran-martillo-de-guerra':
                stunResonant(finalTarget, match.turnNumber + 1, 'Gran Martillo de Guerra');
                break;
              default: continue;
            }
            artifact.drkonicUsedTurn = match.turnNumber;
          }
        }
        await ethari.battleDamage?.(source, finalTarget, damage);
        if (S() !== match || match.screen !== 'game') return null;
      }
      return { target: finalTarget, damage };
    }

    async function resolveCombat(attacker, defender) {
      const match = S(), response = match.response;
      const cancelled = response?.cancelled;
      const prevEffectSeq = match.effectSequence || 0;
      match.effectSequence = prevEffectSeq + 1;
      if (response) response.resolving = true;
      try {
        if (!cancelled) {
          match.cardSequence = true;
          let impactPlayed = false;
          try { impactPlayed = await animateAttack(attacker, defender); }
          finally { match.cardSequence = false; }
          if (S() !== match || match.screen !== 'game') return;
          reportDrkoniaSword(attacker, defender);
          reportDrkoniaSword(defender, attacker);
          const a = atkNow(attacker, defender), d = defNow(defender);
          let damage = 0, target = null;
          if (a > d) { damage = await ethari.damage(attacker, a - d); target = defender; }
          else if (d > a) { damage = await ethari.damage(defender, d - a); target = attacker; }
          if (S() !== match || match.screen !== 'game') return;
          if (target === defender && response?.preventRemaining) {
            const prevented = Math.min(damage, response.preventRemaining);
            damage -= prevented;
            addLog(`Se previenen ${prevented} puntos de daño.`);
            if (damage === 0) {
              addCombatFX('block', { target: combatRef(defender), label: 'BLOQUEADO' }, 1400);
              playAudio('shield');
            }
          }
          if (a === d) {
            addCombatFX('block', { target: combatRef(defender), label: '0 DAÑO' }, 1400);
            if (!impactPlayed) playAudio('shield');
          }
          let appliedDamage = 0, damagedTarget = target;
          if (target && damage > 0) {
            const owner = match.players.find(player => player.team.includes(target));
            const outcome = await resolveBattleDamageHit({
              target,
              source: target === defender ? attacker : defender,
              damage,
              owner,
              impactPlayed,
              match
            });
            if (!outcome) return;
            damagedTarget = outcome.target;
            appliedDamage = outcome.damage;
          }
          attacker.kryssaraAtk = 0;
          defender.kryssaraAtk = 0;
          addLog(a === d ? `Combate: ATK ${a} y DEF ${d}; no hay daño.` : `Combate: ATK ${a} contra DEF ${d}.`);
          if (damagedTarget === defender && defender.template.id === 'rhazak' && appliedDamage > 0 && !defender.dead && !attacker.dead && match.battleCancelledTurn !== match.turnNumber) {
            await offerRhazakCounterattack(defender, attacker, match);
            if (S() !== match || match.screen !== 'game') return;
          }
        } else {
          addCombatFX('block', { target: combatRef(defender), label: 'CANCELADO' }, 1400);
          playAudio('shield');
          addLog(match.battleCancelledTurn === match.turnNumber
            ? 'La Fase de Batalla se cancela por Barrera de Escarcha.'
            : 'El ataque se cancela; el Resonante ya consumió su ataque del turno.', 'important');
        }
        ethari.endCombat(attacker, defender);
        for (const player of match.players || []) {
          for (const resonant of player.team || []) {
            resonant.atkCombat = 0;
            resonant.defCombat = 0;
            if (!cancelled) {
              resonant.atkUntilCombatEnds = 0;
              resonant.defUntilCombatEnds = 0;
              resonant.overloadBurn = 0;
            }
          }
        }
        match.response = null;
        checkVictory();
      } finally {
        if (S() === match) match.effectSequence = prevEffectSeq;
      }
    }

    async function offerRhazakCounterattack(rhazak, target, match) {
      const owner = match.players.find(p => p.team.includes(rhazak));
      if (!owner || rhazak.dead || ethari.isFreezeLocked?.(rhazak) || rhazak.stunnedUntil || target.dead || match.battleCancelledTurn === match.turnNumber) return;
      const activate = owner.isAI
        ? atkNow(rhazak, target) > defNow(target)
        : await new Promise(resolve => ask('Rhazak: ¿contraatacar?', [
          { label: 'No activar' },
          { label: 'Contraatacar', detail: `Rhazak atacará a ${target.template.name}; no consume su ataque normal.` }
        ], i => resolve(i === 1), 'rhazak'));
      if (!activate || S() !== match || match.screen !== 'game' || rhazak.dead || target.dead) return;
      if (!await showResonantAbility(owner, rhazak, { triggered: true }) || S() !== match || match.screen !== 'game') return;
      addLog(`Rhazak contraataca a ${target.template.name}.`, 'important');
      addCombatFX('declare', { attacker: combatRef(rhazak) }, 1600);
      render();
      match.cardSequence = true;
      let impactPlayed = false;
      try { impactPlayed = await animateAttack(rhazak, target); }
      finally { match.cardSequence = false; }
      if (S() !== match || match.screen !== 'game' || rhazak.dead || target.dead) return;
      reportDrkoniaSword(rhazak, target);
      reportDrkoniaSword(target, rhazak);
      const attack = atkNow(rhazak, target), defense = defNow(target);
      let damage = 0, source = null, recipient = null;
      if (attack > defense) { damage = await ethari.damage(rhazak, attack - defense); source = rhazak; recipient = target; }
      else if (defense > attack) { damage = await ethari.damage(target, defense - attack); source = target; recipient = rhazak; }
      if (S() !== match || match.screen !== 'game') return;
      if (recipient && damage > 0) {
        const recipientOwner = match.players.find(p => p.team.includes(recipient));
        const outcome = await resolveBattleDamageHit({
          target: recipient,
          source,
          damage,
          owner: recipientOwner,
          impactPlayed,
          match
        });
        if (!outcome) return;
      }
      if (attack === defense) {
        addCombatFX('block', { target: combatRef(target), label: '0 DAÑO' }, 1400);
        if (!impactPlayed) playAudio('shield');
      }
      addLog(attack === defense ? `Contraataque de Rhazak: ATK ${attack} y DEF ${defense}; no hay daño.` : `Contraataque de Rhazak: ATK ${attack} contra DEF ${defense}.`);
    }

    function previewCombat(attacker, defender, opts = {}) {
      const attack = atkNow(attacker, defender);
      const defense = Math.max(0, defNow(defender) - (opts.nyraPenalty ? 1 : 0));
      const hammerBonus = r => (r.artifacts || []).filter(a => a.cardId === 'martillo-ethari' && !a.used).length;
      if (attack > defense) {
        const damage = (attack - defense) + hammerBonus(attacker);
        return { attack, defense, target: 'defender', damage, lethal: damage >= defender.int };
      }
      if (defense > attack) {
        const damage = (defense - attack) + hammerBonus(defender);
        return { attack, defense, target: 'attacker', damage, lethal: damage >= attacker.int };
      }
      return { attack, defense, target: 'none', damage: 0, lethal: false };
    }

    return {
      MAX_BURN_COUNTERS, MAX_FROST_COUNTERS, burnCount, frostCount, isFrozen,
      addBurnCounter, stunResonant, addFrostCounter, clearEndTurnFrost, dispelFrost, resolveEndTurnBurns,
      declareAttacker, resolveAttackTriggers, resolveAttackTarget, redirectAttack,
      applyNyrakPrevention, resolveCombat, offerRhazakCounterattack, previewCombat, drkoniaSwordBonus
    };
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.createCombat = createCombat;
  if (typeof module === 'object' && module.exports) module.exports = createCombat;
})();
