(() => {
  'use strict';

  function createChain(ctx = {}) {
    const S = () => (typeof ctx.state === 'function' ? ctx.state() : ctx.state);
    const stack = [];
    const interactiveWaiters = [];
    let priorityOwner = null;
    let consecutivePasses = 0;
    let resolving = false;
    let seq = 0;

    function getPlayers() {
      return S()?.players || [];
    }

    function nextPriorityFrom(player) {
      const players = getPlayers();
      if (players.length !== 2 || !player) return null;
      const idx = players.indexOf(player);
      return idx >= 0 ? players[1 - idx] : null;
    }

    function push(config = {}) {
      if (resolving) return null;
      const link = {
        id: config.id || `chain-${++seq}`,
        type: config.type || 'protocol',
        owner: config.owner || null,
        opponent: config.opponent || null,
        channeler: config.channeler || config.origin || null,
        origin: config.origin || config.channeler || null,
        card: config.card || null,
        cardId: config.cardId || config.card?.cardId || null,
        originalCardId: config.originalCardId || null,
        player: config.player || null,
        targets: config.targets || [],
        targetedArtifactAlly: Boolean(config.targetedArtifactAlly),
        permanent: Boolean(config.permanent),
        canCancel: config.canCancel !== false,
        cancelled: Boolean(config.cancelled),
        cancelReason: null,
        targetLinkId: config.targetLinkId || null,
        autoChannelCleanup: config.autoChannelCleanup !== false,
        resolve: config.resolve || null,
        onCancel: config.onCancel || null,
        onCleanup: config.onCleanup || null
      };

      if (link.channeler && link.card && !link.channeler.channel) {
        link.channeler.channel = { ...link.card };
      }

      stack.push(link);
      consecutivePasses = 0;
      priorityOwner = nextPriorityFrom(link.owner);
      const match = S();
      if (match) match.response = link;
      return link;
    }

    function findLink(target) {
      if (target === undefined || target === null) {
        return stack.at(-2) || stack.at(-1) || null;
      }
      if (typeof target === 'string') {
        return stack.find(link => link.id === target) || null;
      }
      return stack.find(link => link === target || (target.id && link.id === target.id)) || null;
    }

    function cancelLink(target, reason = 'cancelled') {
      const targetLink = findLink(target) || (typeof target === 'object' ? target : null);
      if (!targetLink || targetLink.canCancel === false) return false;
      targetLink.cancelled = true;
      targetLink.cancelReason = reason;
      return true;
    }

    function silenceResonant(resonant) {
      if (!resonant || resonant.dead) return false;
      resonant.silenced = true;

      for (const link of stack) {
        if (link.channeler === resonant && (link.type === 'protocol' || link.type === 'counter')) {
          link.cancelled = true;
          link.cancelReason = link.cancelReason || 'silenced';
        }
      }

      if (resonant.channel) {
        const channelUid = resonant.channel.uid;
        const pendingInStack = stack.some(link =>
          link.channeler === resonant && (!channelUid || !link.card?.uid || link.card.uid === channelUid)
        );
        if (!pendingInStack) {
          const owner = getPlayers().find(p => p.team?.includes(resonant));
          if (owner?.discard) {
            const alreadyDiscarded = channelUid && owner.discard.some(c => c.uid === channelUid);
            if (!alreadyDiscarded) owner.discard.push({ ...resonant.channel });
          }
          resonant.channel = null;
        }
      }

      return true;
    }

    async function resolveAll() {
      if (resolving || !stack.length) return [];
      resolving = true;
      const resolvedOrder = [];
      const match = S();

      try {
        while (stack.length > 0) {
          const link = stack.pop();
          if (link.channeler?.dead) {
            link.cancelled = true;
            link.cancelReason = link.cancelReason || 'defeated';
          }
          if (link.channeler?.silenced && (link.type === 'protocol' || link.type === 'counter')) {
            link.cancelled = true;
            link.cancelReason = link.cancelReason || 'silenced';
          }

          if (!link.cancelled) {
            if (link.targetLinkId && !link.resolve) {
              cancelLink(link.targetLinkId, 'cancelled');
            } else {
              await link.resolve?.(link);
            }
          }

          if (link.cancelled) {
            await link.onCancel?.(link, link.cancelReason);
          }

          resolvedOrder.push(link);
          if (ctx.checkVictory?.() || match?.screen === 'finished') break;
        }

        for (const link of resolvedOrder) {
          if (link.channeler && link.card && link.autoChannelCleanup !== false) {
            const keepPermanent = !link.cancelled && link.permanent && !link.channeler.dead && !link.channeler.silenced;
            if (!keepPermanent) {
              if (link.channeler.channel && (!link.card.uid || link.channeler.channel.uid === link.card.uid)) {
                link.channeler.channel = null;
              }
              if (link.owner?.discard && !link.owner.discard.some(c => c.uid && link.card.uid && c.uid === link.card.uid)) {
                link.owner.discard.push(link.card);
              }
            }
          }
          await link.onCleanup?.(link);
        }
      } finally {
        stack.length = 0;
        resolving = false;
        consecutivePasses = 0;
        priorityOwner = null;
        if (match && match.response && resolvedOrder.includes(match.response)) {
          match.response = null;
        }
      }

      return resolvedOrder;
    }

    function pass() {
      if (!stack.length || resolving) return Promise.resolve([]);
      consecutivePasses++;
      const players = getPlayers();
      if (players.length === 2 && priorityOwner) {
        priorityOwner = nextPriorityFrom(priorityOwner);
      }
      if (consecutivePasses >= 2) {
        return resolveAll();
      }
      return Promise.resolve(null);
    }

    function waitForResponse(pending) {
      const match = S();
      if (!match) return Promise.resolve(Boolean(pending?.cancelled));
      const previousResponse = match.response;
      const previousLock = match.effectSequence;
      if (!pending.id) pending.id = `chain-${++seq}`;
      stack.push(pending);

      return new Promise(resolve => {
        interactiveWaiters.push({
          match,
          pending,
          finish: () => {
            const idx = stack.lastIndexOf(pending);
            if (idx >= 0) stack.splice(idx, 1);
            if (match.response === pending) match.response = previousResponse;
            match.effectSequence = previousLock;
            resolve(Boolean(pending.cancelled));
          }
        });
        match.response = pending;
        match.effectSequence = 0;
        ctx.render?.();
        ctx.scheduleResponsePass?.();
      });
    }

    function completeInteractiveResponse() {
      const current = interactiveWaiters.at(-1);
      const match = S();
      if (!current || current.match !== match || match?.response !== current.pending) return false;
      interactiveWaiters.pop();
      current.finish();
      return true;
    }

    function recordResponse(cardId, cancelled = false) {
      const attack = S()?.response;
      if (attack?.type !== 'attack' || attack.resolving) return;
      (attack.links ||= []).push({ cardId, cancelled });
    }

    async function presentCounter(cardId, countered) {
      const links = [
        { cardId: 'interferencia', cancelled: countered },
        { cardId, cancelled: !countered }
      ];
      if (countered) links.unshift({ cardId: 'contrafase' });
      if (S()?.response?.type === 'attack') {
        for (const link of links.reverse()) recordResponse(link.cardId, !!link.cancelled);
      } else await ctx.presentChain?.(links);
    }

    return {
      recordResponse,
      presentCounter,
      push,
      pass,
      resolveAll,
      cancelLink,
      silenceResonant,
      waitForResponse,
      completeInteractiveResponse,
      top: () => stack.at(-1) || null,
      size: () => stack.length,
      isResolving: () => resolving,
      getPriorityOwner: () => priorityOwner,
      getStack: () => stack.slice()
    };
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.createChain = createChain;
  if (typeof module === 'object' && module.exports) module.exports = createChain;
})();
