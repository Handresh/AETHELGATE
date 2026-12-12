(() => {
  'use strict';
  let previous = null, previousBoard = null;
  const tails = new Map(), actors = new Set(), completions = new Set(), destinations = new Map();
  function syncDestinations() {
    for (const element of document.querySelectorAll('[data-motion-key]')) {
      element.style.visibility = destinations.has(element.dataset.motionKey) ? 'hidden' : '';
    }
  }
  function boardProjection(board) {
    if (!board) return null;
    const bounds = board.getBoundingClientRect();
    const style = getComputedStyle(board);
    const width = parseFloat(style.width), height = parseFloat(style.height);
    if (!(width > 0 && height > 0)) return null;

    const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform);
    const [originX, originY] = style.transformOrigin.split(' ').map(parseFloat);
    const project = (x, y) => {
      const point = matrix.transformPoint({ x: x - originX, y: y - originY });
      return { x: originX + point.x / point.w, y: originY + point.y / point.w };
    };
    // El rectángulo del navegador encierra la mesa inclinada. Sus esquinas proyectadas
    // permiten recuperar el origen de la mesa antes de aplicar la perspectiva.
    const corners = [project(0, 0), project(width, 0), project(0, height), project(width, height)];
    const left = bounds.left - Math.min(...corners.map(point => point.x));
    const top = bounds.top - Math.min(...corners.map(point => point.y));
    return card => {
      const x = card.x / 100 * width, y = card.y / 100 * height;
      const halfWidth = card.width / 200 * width;
      const center = project(x, y);
      return {
        x: left + center.x,
        y: top + center.y,
        width: project(x + halfWidth, y).x - project(x - halfWidth, y).x
      };
    };
  }
  function layoutDeckVolumes(board) {
    const tops = board?.querySelectorAll('[data-deck-zone]');
    if (!tops?.length) return;
    const style = getComputedStyle(board);
    const [originX, originY] = style.transformOrigin.split(' ').map(parseFloat);
    // Proyección 2D del plano de la mesa, conservando la componente de perspectiva w.
    const plane = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
    plane.m13 = plane.m23 = plane.m43 = plane.m31 = plane.m32 = plane.m34 = 0;
    plane.m33 = 1;
    const project = (matrix, point) => {
      const p = matrix.transformPoint(point);
      return { x: p.x / p.w, y: p.y / p.w };
    };
    for (const top of tops) {
      const depth = Number(top.dataset.deckDepth);
      const slot = top.parentElement;
      const slotStyle = getComputedStyle(slot);
      const [x, y, width, height] = ['left', 'top', 'width', 'height'].map(key => parseFloat(slotStyle[key]));
      if (!(width > 0 && height > 0)) continue;
      const radius = Math.min(width * .08, 11);
      top.style.setProperty('--deck-radius', `${radius}px`);
      if (!depth) continue;
      const localToScreen = new DOMMatrix().translate(originX, originY)
        .multiply(plane).translate(x - originX, y - originY);
      const screenToLocal = localToScreen.inverse();
      const lift = depth * width * .0504;
      // Desplaza la cara superior en Y de pantalla y traduce ese movimiento al plano de la mesa.
      const faceLift = screenToLocal.multiply(new DOMMatrix().translate(0, -lift)).multiply(localToScreen);
      top.style.setProperty('--deck-lift', faceLift.toString());
      // Los cantos repiten el contorno redondeado de la carta a distintas alturas.
      const corner = (cx, cy, startAngle) => Array.from({length: 9}, (_, index) => {
        const angle = startAngle + index * Math.PI / 16;
        return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
      });
      const contour = [
        {x: width / 2, y: 0},
        ...corner(width - radius, radius, -Math.PI / 2),
        ...corner(width - radius, height - radius, 0),
        ...corner(radius, height - radius, Math.PI / 2),
        ...corner(radius, radius, Math.PI),
        {x: width / 2, y: 0}
      ].map(point => project(localToScreen, point));
      const points = (edge, elevation) => edge.map(point => {
        const local = project(screenToLocal, { x: point.x, y: point.y - elevation });
        return `${local.x},${local.y}`;
      }).join(' ');
      const drawEdge = edge => {
        const surface = `<polygon class="deck-cant" points="${points(edge, 0)} ${points(edge.slice().reverse(), lift)}"/>`;
        const layers = Array.from({length: depth}, (_, index) => {
          const dy = lift * index / depth;
          return `<polyline class="deck-sheet-line" points="${points(edge, dy)}"/>`;
        }).join('');
        return surface + layers;
      };
      let edges = '', visible = [];
      for (let i = 1; i < contour.length; i++) {
        const a = contour[i - 1], b = contour[i];
        if (b.x < a.x) {
          if (!visible.length) visible.push(a);
          visible.push(b);
        } else if (visible.length) {
          edges += drawEdge(visible);
          visible = [];
        }
      }
      if (visible.length) edges += drawEdge(visible);
      slot.querySelector('.mat-deck-volume').innerHTML = edges;
    }
  }
  function reset() {
    for (const actor of actors) { for (const animation of actor.getAnimations()) animation.cancel(); actor.remove(); }
    actors.clear(); tails.clear(); destinations.clear(); syncDestinations(); previous = null; previousBoard = null;
  }
  const isPayment = (from, to) => from.zone.endsWith(':reserve') && to.zone.endsWith(':exhausted');
  const isEtherRefresh = (from, to) => from.zone.endsWith(':exhausted') && to.zone.endsWith(':reserve');
  function fly(from, to, oldBoard, board, stagger) {
    const toEther = from.zone.endsWith(':hand') && to.zone.endsWith(':reserve');
    const payment = isPayment(from, to);
    const refreshEther = isEtherRefresh(from, to);
    const etherRotation = payment || refreshEther;
    const rotationSlot = etherRotation && to.etherPosition?.slot;
    const landsOnField = to.zone.includes(':channel:') || to.zone.includes(':artifact:');
    const start = from.etherPosition || from.deckPosition || from.visiblePosition || oldBoard(from);
    const end = to.etherPosition || to.deckPosition || to.visiblePosition || board(to);
    const dx = end.x - start.x, dy = end.y - start.y;
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const distance = Math.hypot(dx, dy);
    const duration = reduced ? 180 : Math.min(1050, (toEther ? 760 : 580) + distance * .4);
    const now = Date.now(), delay = Math.max(stagger, (tails.get(to.key) || 0) - now);
    globalThis.AethelgateAudio?.play(payment ? 'payment' : toEther ? 'ether' : 'move', delay);
    const until = now + delay + duration;
    tails.set(to.key, until);
    destinations.set(to.key, (destinations.get(to.key) || 0) + 1);
    const actor = document.createElement('div');
    actor.className = 'card-transfer'; actor.setAttribute('aria-hidden', 'true');
    const startsAtCardSize = payment || toEther || Boolean(from.deckPosition);
    const width = refreshEther ? (start.height || end.width)
      : startsAtCardSize ? start.width : Math.max(34, Math.min(85, start.width));
    const height = refreshEther ? start.width
      : (startsAtCardSize && start.height) || width * 4 / 3;
    if (rotationSlot) actor.classList.add('mat-ether-spin');
    else Object.assign(actor.style, { left: `${start.x - width / 2}px`, top: `${start.y - height / 2}px`, width: `${width}px`, height: `${height}px` });
    // Una carta oculta solo se revela al llegar a una zona pública o a la mano propia.
    const showSource = !from.hidden, showDestination = !to.hidden;
    const back = document.createElement('div'); back.className = 'card-transfer-back'; back.textContent = '';
    const image = document.createElement('img'); image.alt = '';
    const faceSource = showSource ? from.image : showDestination ? to.image : '';
    if (faceSource) image.src = faceSource;
    const reveal = !showSource && showDestination;
    const flip = toEther && showSource && !reduced ? document.createElement('div') : null;
    if (flip) {
      flip.className = 'card-transfer-flip';
      flip.append(back, image);
      actor.appendChild(flip);
    } else {
      actor.appendChild(back);
      if (faceSource && !(toEther && reduced)) actor.appendChild(image);
    }
    image.style.opacity = showSource ? '1' : '0';
    actor.dataset.fromZone = from.zone;
    actor.dataset.toZone = to.zone;
    (rotationSlot || document.body).appendChild(actor); actors.add(actor);
    const endScale = Math.max(.55, Math.min(1.5, end.width / start.width));
    const lift = Math.min(24, distance * .045);
    const endWidth = end.width || width;
    const endHeight = end.height || endWidth * 4 / 3;
    const landingX = payment ? endHeight / width : endWidth / width;
    const landingY = payment ? endWidth / height : endHeight / height;
    const fitDestination = Boolean(to.etherPosition || to.deckPosition) || landsOnField;
    const facing = to.zone.startsWith('1:') ? 180 : 0;
    const landingAngle = facing + (payment ? 90 : 0);
    const landing = ` rotate(${landingAngle}deg)${fitDestination ? ` scale(${landingX}, ${landingY})` : ''}`;
    const initialAngle = facing + (refreshEther ? 90 : 0);
    const frames = rotationSlot ? [
      { transform: `rotate(${reduced ? landingAngle : initialAngle}deg)`, easing: 'ease-in-out' },
      { transform: `rotate(${landingAngle}deg)` }
    ] : reduced ? [
      { transform: `translate(${dx}px, ${dy}px)${landing}`, opacity: 0 },
      { transform: `translate(${dx}px, ${dy}px)${landing}`, opacity: 1, offset: .5 },
      { transform: `translate(${dx}px, ${dy}px)${landing}`, opacity: 0 }
    ] : Array.from({length: 41}, (_, index) => {
      const t = index / 40;
      // Aceleración y frenado continuos, sin cambios bruscos entre tramos.
      const progress = t * t * t * (t * (t * 6 - 15) + 10);
      const arc = index === 0 || index === 40 ? 0 : Math.sin(Math.PI * progress);
      const scaleX = 1 + ((fitDestination ? landingX : endScale) - 1) * progress + arc * .035;
      const scaleY = fitDestination ? 1 + (landingY - 1) * progress + arc * .035 : scaleX;
      const rotation = etherRotation ? initialAngle + (landingAngle - initialAngle) * progress
        : facing + arc * 1.5 * (dx < 0 ? -1 : 1);
      const fadeIn = from.deckPosition ? 1 : t / .06;
      return {offset: t, transform: `translate(${dx * progress}px, ${dy * progress - lift * arc}px) rotate(${rotation}deg) scale(${scaleX}, ${scaleY})`, opacity: etherRotation || toEther ? 1 : Math.max(0, Math.min(1, fadeIn, (1 - t) / .08))};
    });
    if (flip) flip.animate([
      { transform: 'perspective(450px) rotateY(0deg)', offset: 0 },
      { transform: 'perspective(450px) rotateY(0deg)', offset: .12, easing: 'ease-in-out' },
      { transform: 'perspective(450px) rotateY(180deg)', offset: .66 },
      { transform: 'perspective(450px) rotateY(180deg)', offset: 1 }
    ], { duration, delay, fill: 'both' });
    else if (faceSource && !(toEther && reduced) && (reveal || !showDestination)) image.animate([
      { opacity: showSource ? 1 : 0, offset: 0 },
      { opacity: showSource ? 1 : 0, offset: .72 },
      { opacity: showDestination ? 1 : 0, offset: .9 },
      { opacity: showDestination ? 1 : 0 }
    ], { duration, delay, fill: 'both' });
    const animation = actor.animate(frames, { duration, delay, easing: 'linear', fill: 'both' });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return; cleaned = true;
      actor.remove(); actors.delete(actor);
      if (tails.get(to.key) === until) tails.delete(to.key);
      const count = (destinations.get(to.key) || 1) - 1;
      if (count) destinations.set(to.key, count); else destinations.delete(to.key);
      syncDestinations();
    };
    let timer;
    const deadline = new Promise(resolve => {
      timer = setTimeout(resolve, delay + duration + 350);
    });
    const completed = Promise.race([animation.finished.catch(() => {}), deadline]).finally(() => {
      clearTimeout(timer);
      if (animation.playState !== 'finished') animation.cancel();
      cleanup();
      completions.delete(completed);
    });
    completions.add(completed);
    return until;
  }
  function update(cards, boardElement) {
    const board = boardProjection(boardElement);
    layoutDeckVolumes(boardElement);
    const current = new Map(cards.map(card => [card.key, card]));
    const etherPositions = new Map();
    const deckPositions = new Map();
    for (const face of boardElement?.parentElement?.querySelectorAll('[data-hand-key] > [data-motion-key], [data-ether-zone], [data-deck-zone], .mat-channel-card[data-motion-key], .mat-artifacts > [data-motion-key]') || []) {
      const {etherZone, deckZone, motionKey} = face.dataset;
      const {left, top, width, height} = face.getBoundingClientRect();
      if (!width) continue;
      const position = { x: left + width / 2, y: top + height / 2, width, height };
      if (etherZone) etherPositions.set(etherZone, { ...position, slot: face.parentElement });
      else if (deckZone) deckPositions.set(deckZone, position);
      else if (current.has(motionKey)) current.get(motionKey).visiblePosition = position;
    }
    // El render del tablero reemplaza la ranura; conserva el giro que sigue en curso.
    for (const actor of actors) {
      if (!actor.classList.contains('mat-ether-spin')) continue;
      const slot = etherPositions.get(actor.dataset.toZone)?.slot;
      if (slot && actor.parentElement !== slot) slot.appendChild(actor);
    }
    for (const card of cards) {
      card.etherPosition = etherPositions.get(card.zone);
      card.deckPosition = deckPositions.get(card.zone);
    }
    if (previous && previousBoard && board && Element.prototype.animate) {
      let index = 0, paymentEnd = Date.now();
      const moved = cards.filter(card => previous.has(card.key) && previous.get(card.key).zone !== card.zone);
      const paysEther = card => isPayment(previous.get(card.key), card);
      // También serializa pagos de habilidades que consumen varios recursos a la vez.
      for (const card of moved.filter(paysEther)) {
        paymentEnd = fly(previous.get(card.key), card, previousBoard, board, Math.max(0, paymentEnd - Date.now()));
      }
      for (const card of moved.filter(card => !paysEther(card))) {
        fly(previous.get(card.key), card, previousBoard, board, Math.max(0, paymentEnd - Date.now()) + Math.min(index++ * 45, 225));
      }
    }
    previous = current; previousBoard = board;
    syncDestinations();
  }
  function handPosition(slot) {
    const style = getComputedStyle(slot);
    const width = parseFloat(style.width);
    const transform = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform);
    return { x: parseFloat(style.left) + width / 2 + transform.m41, width: width * transform.m11 };
  }
  function handPositions() {
    return new Map(Array.from(document.querySelectorAll('[data-hand-key]'), slot =>
      [slot.dataset.handKey, handPosition(slot)]));
  }
  function settleHands(before) {
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    for (const slot of document.querySelectorAll('[data-hand-key]')) {
      const from = before.get(slot.dataset.handKey);
      if (!from?.width || !slot.animate) continue;
      const to = handPosition(slot);
      if (!to.width) continue;
      const dx = from.x - to.x;
      if (Math.abs(dx) < .5 && Math.abs(from.width - to.width) < .5) continue;
      slot.animate([
        { transform: `translateX(${dx}px) scaleX(${from.width / to.width})` },
        { transform: 'translateX(0) scaleX(1)' }
      ], { duration: 300, easing: 'cubic-bezier(.22, .61, .36, 1)' });
    }
  }
  const pendingMs = () => Math.max(0, ...Array.from(tails.values(), until => until - Date.now()));
  async function whenIdle() {
    while (completions.size) await Promise.all([...completions]);
  }
  globalThis.AethelgateCardMotion = { update, reset, pendingMs, whenIdle, handPositions, settleHands, boardProjection, layoutDeckVolumes };
})();
