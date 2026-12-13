(() => {
  'use strict';

  const Catalog = globalThis.Aethelgate?.Catalog || (typeof require === 'function' ? require('../data/catalog.js') : null);
  if (!Catalog) throw new Error('Aethelgate.Catalog debe cargarse antes de deck-rules.js.');

  const { ETHARI_BANNER, MAX_DECK_BANNERS, deckStorageKey, cardTemplate } = Catalog;
  const SIDE_DECK_SIZE = 10;
  const MAX_SIDE_SWAPS = 5;

  function defaultSideDeck(deck, mainCounts) {
    const ids = [...(deck?.artifacts || []), ...(deck?.protocols || [])];
    const side = {};
    if (!deck?.ready || !ids.length) return side;
    const baseCounts = mainCounts || (() => {
      const c = {};
      for (const id of deck.artifacts) {
        const t = cardTemplate(id);
        c[id] = t.defaultCopies ?? (id === 'escudo-cinetico' ? 2 : t.copies);
      }
      for (const id of deck.protocols) {
        const t = cardTemplate(id);
        c[id] = t.defaultCopies ?? (deck.id === 'ethari' ? (t.unique ? 1 : id === 'sello-desfase' ? 3 : 2) : t.copies);
      }
      return c;
    })();
    const preferred = deck.id === 'ethari'
      ? ['espada-pesada', 'defensa-desfasada', 'desfase-temporal-protocolo', 'eleccion-arcana', 'agotamiento-desfase', 'barrera-convergencia', 'desfase-realidad']
      : deck.id === 'humanos'
        ? ['escudo-cinetico', 'cobertura', 'interferencia', 'reparacion', 'sabotaje', 'restauracion', 'dron', 'propulsor', 'visor', 'fuego']
        : [];
    const ordered = [...preferred.filter(id => ids.includes(id)), ...ids.filter(id => !preferred.includes(id))];
    for (const id of ids) side[id] = 0;

    let total = 0;
    const addCopy = (id, maxPerCard) => {
      if (total >= SIDE_DECK_SIZE) return false;
      if ((side[id] || 0) >= maxPerCard) return false;
      side[id] = (side[id] || 0) + 1;
      total += 1;
      return true;
    };

    const preferredList = ordered.slice(0, preferred.length || ordered.length);
    let progressed = true;
    while (total < SIDE_DECK_SIZE && progressed) {
      progressed = false;
      for (const id of preferredList) {
        const t = cardTemplate(id);
        const limit = t.unique ? 1 : 3;
        const headroom = Math.max(0, limit - (baseCounts[id] || 0));
        if (addCopy(id, Math.min(limit, headroom))) progressed = true;
        if (total >= SIDE_DECK_SIZE) break;
      }
    }

    progressed = true;
    while (total < SIDE_DECK_SIZE && progressed) {
      progressed = false;
      for (const id of ordered) {
        const t = cardTemplate(id);
        const limit = t.unique ? 1 : 3;
        const headroom = Math.max(0, limit - (baseCounts[id] || 0));
        if (addCopy(id, Math.min(limit, headroom))) progressed = true;
        if (total >= SIDE_DECK_SIZE) break;
      }
    }

    progressed = true;
    while (total < SIDE_DECK_SIZE && progressed) {
      progressed = false;
      for (const id of ordered) {
        const limit = cardTemplate(id).unique ? 1 : 3;
        if (addCopy(id, limit)) progressed = true;
        if (total >= SIDE_DECK_SIZE) break;
      }
    }

    return Object.fromEntries(Object.entries(side).filter(([, count]) => count > 0));
  }

  function isValidSideDeck(deck, sideDeck) {
    if (!deck?.ready || !sideDeck || typeof sideDeck !== 'object' || Array.isArray(sideDeck)) return false;
    const validIds = new Set([...deck.artifacts, ...deck.protocols]);
    let total = 0;
    for (const [id, n] of Object.entries(sideDeck)) {
      if (!validIds.has(id) || !Number.isInteger(n) || n < 0) return false;
      const limit = cardTemplate(id)?.unique ? 1 : 3;
      if (n > limit) return false;
      total += n;
    }
    return total === SIDE_DECK_SIZE;
  }

  function defaultDeckConfig(deck) {
    const counts = {};
    for (const id of deck.artifacts) {
      const c = cardTemplate(id);
      counts[id] = c.defaultCopies ?? (id === 'escudo-cinetico' ? 2 : c.copies);
    }
    for (const id of deck.protocols) {
      const c = cardTemplate(id);
      counts[id] = c.defaultCopies ?? (deck.id === 'ethari' ? (c.unique ? 1 : id === 'sello-desfase' ? 3 : 2) : c.copies);
    }
    return {
      counts,
      resonants: deck.resonants.slice(-5),
      banners: deck.banners.slice(0, MAX_DECK_BANNERS),
      sideDeck: defaultSideDeck(deck, counts),
      temporalBannerAdded: true,
      aethyrAdded: true
    };
  }

  function deckErrors(deck, config, options = {}) {
    const errors = [], ids = [...deck.artifacts, ...deck.protocols];
    const minResonants = options.minResonants ?? 5;
    const maxResonants = options.maxResonants ?? 5;
    let total = 0;
    for (const id of ids) {
      const n = config?.counts?.[id], c = cardTemplate(id);
      if (!Number.isInteger(n) || n < 0 || n > (c.unique ? 1 : 3)) errors.push('Cantidad inválida: ' + c.name);
      else total += n;
    }
    if (total !== 50) errors.push('La Memoria de Datos debe tener 50 cartas (actualmente ' + total + ').');
    if (!Array.isArray(config?.resonants) || new Set(config.resonants).size !== config.resonants.length || config.resonants.length < minResonants || config.resonants.length > maxResonants || config.resonants.some(id => !deck.resonants.includes(id))) {
      errors.push(minResonants === maxResonants && maxResonants === 5
        ? 'Incluye cinco Resonantes distintos de esta raza.'
        : `Incluye entre ${minResonants} y ${maxResonants} Resonantes distintos de esta raza.`);
    }
    if (!Array.isArray(config?.banners) || config.banners.length > MAX_DECK_BANNERS ||
      new Set(config.banners).size !== config.banners.length || config.banners.some(id => !deck.banners.includes(id))) {
      errors.push('Incluye hasta tres Estandartes distintos de esta raza.');
    }
    return errors;
  }

  function savedDeckConfig(deck, options = {}) {
    try {
      const saved = JSON.parse(globalThis.localStorage?.getItem(deckStorageKey) || '{}')[deck.id];
      if (saved) {
        for (const id of deck.artifacts) {
          if (saved.counts && cardTemplate(id).defaultCopies === 0 && !Object.hasOwn(saved.counts, id)) saved.counts[id] = 0;
        }
        for (const id of deck.protocols) {
          if (saved.counts && cardTemplate(id).defaultCopies === 0 && !Object.hasOwn(saved.counts, id)) saved.counts[id] = 0;
        }
        if (saved.counts && deck.id === 'drkonic') {
          for (const id of ['congelacion-permanente', 'tormenta-de-escarcha', 'carambano-de-hielo']) {
            if (!Object.hasOwn(saved.counts, id)) saved.counts[id] = 0;
          }
        }
        if (!('banners' in saved)) {
          saved.banners = deck.id === 'ethari' && !saved.temporalBannerAdded
            ? [ETHARI_BANNER.id]
            : saved.banner ? [saved.banner] : [];
          saved.temporalBannerAdded = true;
          delete saved.banner;
        }
        if (deck.id === 'ethari' && !saved.aethyrAdded && Array.isArray(saved.resonants)) {
          if (saved.resonants.length === 4 && !saved.resonants.includes('aethyr')) saved.resonants.push('aethyr');
          saved.aethyrAdded = true;
        }
        if (!isValidSideDeck(deck, saved.sideDeck)) {
          saved.sideDeck = defaultSideDeck(deck, saved.counts);
        }
        if (!deckErrors(deck, saved, options).length) return saved;
      }
    } catch {}
    return defaultDeckConfig(deck);
  }

  function deckQuantity(config, kind, id) {
    return kind === 'resonants' ? Number(config.resonants.includes(id))
      : kind === 'banner' ? Number(config.banners.includes(id))
      : (config.counts[id] || 0);
  }

  function deckCardLimit(kind, id) {
    return kind === 'resonants' || kind === 'banner' ? 1 : cardTemplate(id).unique ? 1 : 3;
  }

  const canEquip = (r, cardId) => r.artifacts.length < Math.min(2, 1 + ((cardId === 'arnes' || cardId === 'propulsor' || r.artifacts.some(a => a.cardId === 'arnes' || a.cardId === 'propulsor')) ? 1 : 0));

  const replacementChoices = (r, cardId) => r.artifacts.filter(old => {
    const remaining = r.artifacts.filter(a => a.uid !== old.uid);
    const capacity = Math.min(2, 1 + ((cardId === 'arnes' || cardId === 'propulsor' || remaining.some(a => a.cardId === 'arnes' || a.cardId === 'propulsor')) ? 1 : 0));
    return remaining.length < capacity;
  }).map(a => a.uid);

  const equipChoices = (r, cardId) => [...(canEquip(r, cardId) ? [null] : []), ...replacementChoices(r, cardId)];

  const DeckRules = {
    SIDE_DECK_SIZE, MAX_SIDE_SWAPS,
    defaultSideDeck, defaultDeckConfig, deckErrors, savedDeckConfig, deckQuantity, deckCardLimit,
    canEquip, replacementChoices, equipChoices
  };

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.DeckRules = DeckRules;
  if (typeof module === 'object' && module.exports) module.exports = DeckRules;
})();
