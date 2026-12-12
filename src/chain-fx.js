(() => {
  'use strict';

  // Links arrive in resolution order. Keep presentation independent of game timers.
  let dismiss;
  async function playChain(links, { remote = false } = {}) {
    if (!links || links.length < 2 || typeof document === 'undefined' || document.hidden) return;
    dismiss?.();
    const { cardImage, cardTemplate, resTemplate } = globalThis.Aethelgate.Catalog;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scene = document.createElement('div');
    scene.className = 'lifo-scene' + (remote ? ' lifo-remote' : '');
    scene.setAttribute('role', 'status');
    function element(parent, tag, cls, text) {
      const node = document.createElement(tag);
      node.className = cls;
      if (text) node.textContent = text;
      parent.append(node);
      return node;
    }
    const stage = element(scene, 'div', 'lifo-stage');
    element(stage, 'div', 'lifo-seal');
    const title = element(stage, 'strong', 'lifo-title', 'Cadena LIFO');
    const row = element(stage, 'div', 'lifo-row');
    const caption = element(stage, 'div', 'lifo-caption');
    const status = element(caption, 'small', 'lifo-result');
    const label = element(caption, 'strong', 'lifo-name');
    const cards = links.map(({ cardId, cancelled, type }, i) => {
      const card = element(row, 'div', 'lifo-link' + (cancelled ? ' lifo-void' : ''));
      const name = (cardTemplate(cardId) || resTemplate(cardId))?.name || 'Acción';
      const image = element(card, 'img', 'lifo-art');
      image.alt = name;
      // Keep the seal visible until the full illustration has decoded on a cold cache.
      if (cardImage(cardId)) {
        image.src = cardImage(cardId);
        const reveal = () => card.classList.add('lifo-ready');
        if (image.decode) image.decode().then(reveal, () => {});
        else if (image.complete && image.naturalWidth) reveal();
        else image.onload = reveal;
      }
      element(card, 'span', 'lifo-number', String(links.length - i).padStart(2, '0'));
      return { card, cancelled, name: type === 'attack' ? 'Ataque · ' + name : name };
    });
    const sparks = element(row, 'div', 'lifo-sparks');
    if (!reduced) for (let i = 0; i < 24; i++) {
      const spark = element(sparks, 'i', '');
      spark.style.setProperty('--ray', (i * 137.5) + 'deg');
      spark.style.setProperty('--reach', (19 + i % 7 * 4) + 'dvh');
    }
    let timer, wake;
    const pause = ms => new Promise(resolve => { wake = resolve; timer = setTimeout(resolve, ms); });
    const stop = () => {
      clearTimeout(timer);
      scene.remove();
      wake?.();
      if (dismiss === stop) dismiss = null;
      document.removeEventListener('visibilitychange', stop);
      document.removeEventListener('pointerdown', stop, true);
    };
    dismiss = stop;
    const sound = cue => globalThis.AethelgateAudio?.play(cue);
    try {
      document.body.append(scene);
      document.addEventListener('visibilitychange', stop);
      document.addEventListener('pointerdown', stop, true);
      const beat = Math.min(remote ? 350 : 520, (remote ? 1450 : 2400) / cards.length);
      if (!reduced) {
        sound('windup');
        await pause(remote ? 160 : 290);
        for (const { card, name, cancelled } of cards) {
          if (!scene.isConnected) return;
          card.classList.add('lifo-active');
          stage.classList.toggle('lifo-break', !!cancelled);
          status.textContent = cancelled ? 'Cancelado' : 'Resuelto';
          label.textContent = name;
          sparks.style.left = (card.offsetLeft + card.offsetWidth / 2) + 'px';
          for (const animation of sparks.getAnimations?.({ subtree: true }) || []) animation.currentTime = 0;
          sound(cancelled ? 'chainBreak' : 'chainPulse');
          await pause(beat);
          card.classList.replace('lifo-active', 'lifo-done');
        }
      }
      if (!scene.isConnected) return;
      stage.classList.remove('lifo-break');
      stage.classList.add('lifo-finale');
      title.textContent = 'Cadena resuelta';
      status.textContent = 'LIFO';
      label.textContent = cards.map((c,i) => (links.length-i) + (c.cancelled ? ' ×' : ' ✓')).join('   ›   ');
      sound('chainFinal');
      await pause(reduced ? 850 : remote ? 440 : 660);
    } finally { stop(); }
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.playChain = playChain;
  if (typeof module === 'object' && module.exports) module.exports = playChain;
})();
