'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const Catalog = require('./src/data/catalog.js');
const DeckRules = require('./src/engine/deck-rules.js');

const INITIAL_ETHERUM = 500;
const WELCOME_PACK_COUNT = 5;
const WELCOME_PACK_SIZE = 5;
const SHOP_PRICES = {
  pack: 100,
  normal: 40,
  unique: 120,
  resonant: 150,
  banner: 150
};
const MATCH_REWARDS = {
  easy: 40,
  normal: 60,
  hard: 100
};
const STARTER_RESONANTS = {
  humanos: ['astra', 'darek', 'kaira'],
  ethari: ['aethyr', 'aethlysiel', 'vaelthara']
};

class StoreError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizeUsername(username) {
  return String(username || '').trim().replace(/\s+/g, ' ');
}

function isValidUsername(username) {
  return /^[a-zA-Z0-9À-ÿ _.-]{3,24}$/.test(username);
}

function createAccountStore(options = {}) {
  const getFilePath = () => options.filePath || process.env.AETHELGATE_ACCOUNTS_FILE || path.join(__dirname, '.aethelgate-accounts.json');
  let activePath = null;
  let db = { version: 1, users: [], sessions: {} };

  function loadIfNeeded() {
    const filePath = getFilePath();
    if (activePath === filePath && db) return;
    activePath = filePath;
    if (!fs.existsSync(filePath)) {
      db = { version: 1, users: [], sessions: {} };
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      db = {
        version: 1,
        users: Array.isArray(parsed?.users) ? parsed.users : [],
        sessions: parsed?.sessions && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions) ? parsed.sessions : {}
      };
    } catch {
      db = { version: 1, users: [], sessions: {} };
    }
  }

  function persist() {
    const filePath = getFilePath();
    activePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  function sanitizeUser(user) {
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      provider: user.provider,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      starterFaction: user.starterFaction || null,
      wallet: {
        etherum: Math.max(0, Number(user.wallet?.etherum) || 0)
      },
      inventory: {
        cards: { ...(user.inventory?.cards || {}) },
        resonants: [...(user.inventory?.resonants || [])],
        banners: [...(user.inventory?.banners || [])]
      },
      packs: (user.packs || []).map(p => ({ ...p })),
      decks: JSON.parse(JSON.stringify(user.decks || {})),
      deckProfiles: JSON.parse(JSON.stringify(user.deckProfiles || {})),
      ledger: (user.ledger || []).slice(-30).map(e => ({ ...e }))
    };
  }

  function issueSession(user) {
    const token = crypto.randomBytes(24).toString('hex');
    db.sessions[token] = { userId: user.id, createdAt: new Date().toISOString() };
    user.lastLoginAt = new Date().toISOString();
    persist();
    return { token, account: sanitizeUser(user) };
  }

  function requireUser(token) {
    loadIfNeeded();
    if (!token || typeof token !== 'string') throw new StoreError(401, 'UNAUTHORIZED', 'Sesión no iniciada.');
    const session = db.sessions[token];
    if (!session) throw new StoreError(401, 'UNAUTHORIZED', 'La sesión expiró o no es válida.');
    const user = db.users.find(u => u.id === session.userId);
    if (!user) {
      delete db.sessions[token];
      persist();
      throw new StoreError(401, 'UNAUTHORIZED', 'La cuenta asociada ya no existe.');
    }
    return user;
  }

  function ensureUniqueAccount(email, username) {
    if (db.users.some(u => u.email === email)) {
      throw new StoreError(409, 'EMAIL_EXISTS', 'Ya existe una cuenta registrada con ese correo.');
    }
    if (db.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
      throw new StoreError(409, 'USERNAME_EXISTS', 'Ese nombre de duelista ya está en uso.');
    }
  }

  function createUserRecord({ email, username, provider, passwordHash = null, passwordSalt = null }) {
    const now = new Date().toISOString();
    return {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      email,
      username,
      provider,
      passwordHash,
      passwordSalt,
      createdAt: now,
      lastLoginAt: now,
      starterFaction: null,
      wallet: { etherum: 0 },
      inventory: { cards: {}, resonants: [], banners: [] },
      packs: [],
      decks: {},
      ledger: []
    };
  }

  function register({ email, password, username }) {
    loadIfNeeded();
    const cleanEmail = normalizeEmail(email);
    const cleanUsername = normalizeUsername(username);
    const pass = String(password || '');
    if (!isValidEmail(cleanEmail)) throw new StoreError(400, 'INVALID_EMAIL', 'Ingresa un correo electrónico válido.');
    if (pass.length < 6) throw new StoreError(400, 'WEAK_PASSWORD', 'La contraseña debe tener al menos 6 caracteres.');
    if (!isValidUsername(cleanUsername)) throw new StoreError(400, 'INVALID_USERNAME', 'El nombre de duelista debe tener entre 3 y 24 caracteres válidos.');
    ensureUniqueAccount(cleanEmail, cleanUsername);

    const { salt, hash } = hashPassword(pass);
    const user = createUserRecord({
      email: cleanEmail,
      username: cleanUsername,
      provider: 'email',
      passwordHash: hash,
      passwordSalt: salt
    });
    db.users.push(user);
    return issueSession(user);
  }

  function login({ email, password }) {
    loadIfNeeded();
    const cleanEmail = normalizeEmail(email);
    const pass = String(password || '');
    if (!isValidEmail(cleanEmail) || !pass) {
      throw new StoreError(400, 'INVALID_CREDENTIALS', 'Ingresa correo y contraseña.');
    }
    const user = db.users.find(u => u.email === cleanEmail);
    if (!user || user.provider !== 'email' || !verifyPassword(pass, user.passwordSalt, user.passwordHash)) {
      throw new StoreError(401, 'INVALID_CREDENTIALS', 'Correo o contraseña incorrectos.');
    }
    return issueSession(user);
  }

  function loginGoogle({ email, username }) {
    loadIfNeeded();
    const cleanEmail = normalizeEmail(email);
    if (!isValidEmail(cleanEmail)) throw new StoreError(400, 'INVALID_EMAIL', 'Ingresa un correo de Google válido.');
    const existing = db.users.find(u => u.email === cleanEmail);
    if (existing) return issueSession(existing);

    const cleanUsername = normalizeUsername(username);
    if (!cleanUsername) {
      return { needsUsername: true, email: cleanEmail };
    }
    if (!isValidUsername(cleanUsername)) {
      throw new StoreError(400, 'INVALID_USERNAME', 'El nombre de duelista debe tener entre 3 y 24 caracteres válidos.');
    }
    if (db.users.some(u => u.username.toLowerCase() === cleanUsername.toLowerCase())) {
      throw new StoreError(409, 'USERNAME_EXISTS', 'Ese nombre de duelista ya está en uso.');
    }
    const user = createUserRecord({
      email: cleanEmail,
      username: cleanUsername,
      provider: 'google'
    });
    db.users.push(user);
    return issueSession(user);
  }

  function getSessionAccount(token) {
    const user = requireUser(token);
    return sanitizeUser(user);
  }

  function logout(token) {
    loadIfNeeded();
    if (token && db.sessions[token]) {
      delete db.sessions[token];
      persist();
    }
    return { ok: true };
  }

  function deleteAccount(token) {
    const user = requireUser(token);
    db.users = db.users.filter(u => u.id !== user.id);
    for (const [sessToken, sess] of Object.entries(db.sessions)) {
      if (sess.userId === user.id) delete db.sessions[sessToken];
    }
    persist();
    return { ok: true };
  }

  function chooseStarterFaction(token, factionId) {
    const user = requireUser(token);
    if (user.starterFaction) {
      throw new StoreError(409, 'STARTER_ALREADY_CHOSEN', 'Tu cuenta ya eligió su facción inicial.');
    }
    const deck = Catalog.DECKS.find(d => d.id === factionId && d.ready && !d.localOnly);
    const starterResonants = STARTER_RESONANTS[factionId];
    if (!deck || !starterResonants || starterResonants.length !== 3) {
      throw new StoreError(400, 'INVALID_FACTION', 'La facción elegida aún no está disponible como deck inicial.');
    }

    const base = DeckRules.defaultDeckConfig(deck);
    const starterBanner = deck.banners[0] || null;
    const starterCards = {};
    for (const [cardId, count] of Object.entries(base.counts)) {
      if (count > 0) starterCards[cardId] = count;
    }

    user.starterFaction = factionId;
    user.inventory = {
      cards: { ...starterCards },
      resonants: [...starterResonants],
      banners: starterBanner ? [starterBanner] : []
    };
    user.decks[factionId] = {
      counts: { ...base.counts },
      resonants: [...starterResonants],
      banners: starterBanner ? [starterBanner] : [],
      sideDeck: { ...base.sideDeck },
      temporalBannerAdded: true,
      aethyrAdded: true
    };
    user.wallet.etherum = (Number(user.wallet.etherum) || 0) + INITIAL_ETHERUM;

    const now = new Date().toISOString();
    user.packs = Array.from({ length: WELCOME_PACK_COUNT }, () => ({
      id: `pack_${crypto.randomBytes(6).toString('hex')}`,
      faction: factionId,
      cardCount: WELCOME_PACK_SIZE,
      label: `Sobre de bienvenida · ${deck.name}`,
      createdAt: now
    }));
    user.ledger.push(
      { id: `led_${crypto.randomBytes(5).toString('hex')}`, type: 'starter_deck', faction: factionId, detail: `Deck básico ${deck.name} (50 cartas, 1 estandarte, 3 Resonantes)`, createdAt: now },
      { id: `led_${crypto.randomBytes(5).toString('hex')}`, type: 'welcome_etherum', deltaEtherum: INITIAL_ETHERUM, detail: 'Bono de bienvenida', createdAt: now },
      { id: `led_${crypto.randomBytes(5).toString('hex')}`, type: 'welcome_packs', count: WELCOME_PACK_COUNT, faction: factionId, detail: '5 sobres de bienvenida', createdAt: now }
    );

    persist();
    return sanitizeUser(user);
  }

  function openPack(token, packId) {
    const user = requireUser(token);
    const packIndex = packId
      ? user.packs.findIndex(p => p.id === packId)
      : 0;
    if (packIndex < 0 || !user.packs.length) {
      throw new StoreError(404, 'PACK_NOT_FOUND', 'No tienes ese sobre disponible para abrir.');
    }

    const pack = user.packs[packIndex];
    const deck = Catalog.DECKS.find(d => d.id === pack.faction);
    if (!deck) throw new StoreError(400, 'INVALID_PACK', 'Facción de sobre inválida.');

    const rng = options.rng || (() => crypto.randomInt(0, 1_000_000) / 1_000_000);
    const pick = list => list[Math.floor(rng() * list.length)];
    const packSize = Math.max(1, Number(pack.cardCount) || WELCOME_PACK_SIZE);
    const allCardIds = [...deck.artifacts, ...deck.protocols];
    const highCostIds = allCardIds.filter(id => (Catalog.cardTemplate(id)?.cost || 0) >= 2);
    const pulled = [];

    const missingResonants = deck.resonants.filter(id => !user.inventory.resonants.includes(id));
    if (missingResonants.length > 0) {
      pulled.push({ id: pick(missingResonants), kind: 'resonant' });
    } else if (highCostIds.length > 0) {
      const id = pick(highCostIds);
      pulled.push({ id, kind: Catalog.cardTemplate(id).kind });
    }

    if (pulled.length < packSize && highCostIds.length > 0) {
      const id = pick(highCostIds);
      pulled.push({ id, kind: Catalog.cardTemplate(id).kind });
    }

    while (pulled.length < packSize) {
      const nonCapped = allCardIds.filter(id => {
        const t = Catalog.cardTemplate(id);
        const alreadyInPack = pulled.filter(x => x.id === id).length;
        return !(t?.unique && ((user.inventory.cards[id] || 0) + alreadyInPack) >= 1);
      });
      const pool = nonCapped.length ? nonCapped : allCardIds;
      const id = pick(pool);
      pulled.push({ id, kind: Catalog.cardTemplate(id).kind });
    }

    const pulledCards = pulled.map(entry => {
      if (entry.kind === 'resonant') {
        const res = Catalog.resTemplate(entry.id);
        const prev = user.inventory.resonants.includes(entry.id) ? 1 : 0;
        if (!prev) user.inventory.resonants.push(entry.id);
        return {
          id: entry.id,
          kind: 'resonant',
          name: res?.name || entry.id,
          faction: deck.name,
          image: Catalog.cardImage(entry.id),
          isNew: prev === 0,
          ownedCount: 1
        };
      }
      const tmpl = Catalog.cardTemplate(entry.id);
      const prev = Number(user.inventory.cards[entry.id]) || 0;
      user.inventory.cards[entry.id] = prev + 1;
      return {
        id: entry.id,
        kind: tmpl?.kind || entry.kind,
        name: tmpl?.name || entry.id,
        faction: deck.name,
        cost: tmpl?.cost ?? 0,
        image: Catalog.cardImage(entry.id),
        isNew: prev === 0,
        ownedCount: prev + 1
      };
    });

    user.packs.splice(packIndex, 1);
    user.ledger.push({
      id: `led_${crypto.randomBytes(5).toString('hex')}`,
      type: 'pack_open',
      packId: pack.id,
      faction: pack.faction,
      cards: pulledCards.map(c => c.id),
      createdAt: new Date().toISOString()
    });
    persist();

    return {
      pack,
      pulledCards,
      account: sanitizeUser(user)
    };
  }

  function saveDeck(token, deckId, deckConfig) {
    const user = requireUser(token);
    const deck = Catalog.DECKS.find(d => d.id === deckId && d.ready && !d.localOnly);
    if (!deck) throw new StoreError(400, 'INVALID_DECK', 'Facción inválida o aún no disponible.');
    if (!deckConfig || typeof deckConfig !== 'object' || Array.isArray(deckConfig)) {
      throw new StoreError(400, 'INVALID_DECK', 'Configuración de deck inválida.');
    }

    const ownedResonants = deck.resonants.filter(id => user.inventory.resonants.includes(id));
    if (ownedResonants.length < 3) {
      throw new StoreError(400, 'MISSING_RESONANTS', 'Necesitas al menos 3 Resonantes de esta facción en tu colección.');
    }
    const minResonants = ownedResonants.length < 5 ? 3 : 5;
    const errors = DeckRules.deckErrors(deck, deckConfig, { minResonants });
    if (errors.length) {
      throw new StoreError(400, 'INVALID_DECK', errors.join(' '));
    }

    for (const rId of deckConfig.resonants) {
      if (!user.inventory.resonants.includes(rId)) {
        throw new StoreError(400, 'CARD_NOT_OWNED', `No posees el Resonante ${rId} en tu colección.`);
      }
    }
    for (const bId of deckConfig.banners) {
      if (!user.inventory.banners.includes(bId)) {
        throw new StoreError(400, 'CARD_NOT_OWNED', `No posees el Estandarte ${bId} en tu colección.`);
      }
    }
    for (const [cId, qty] of Object.entries(deckConfig.counts || {})) {
      if (qty > (user.inventory.cards[cId] || 0)) {
        const name = Catalog.cardTemplate(cId)?.name || cId;
        throw new StoreError(400, 'CARD_NOT_OWNED', `No tienes suficientes copias de ${name} en tu colección.`);
      }
    }

    const cleanCounts = {};
    for (const id of [...deck.artifacts, ...deck.protocols]) {
      cleanCounts[id] = Number(deckConfig.counts?.[id]) || 0;
    }

    const config = {
      counts: cleanCounts,
      resonants: [...deckConfig.resonants],
      banners: [...deckConfig.banners],
      sideDeck: DeckRules.defaultSideDeck(deck, cleanCounts),
      temporalBannerAdded: true,
      aethyrAdded: true
    };
    if (Object.hasOwn(deckConfig, 'profile')) {
      const { id, name } = deckConfig.profile || {};
      if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
        typeof name !== 'string' || !name.trim() || name.trim().length > 60) {
        throw new StoreError(400, 'INVALID_DECK_NAME', 'Introduce un nombre de deck de hasta 60 caracteres.');
      }
      const profiles = (user.deckProfiles ||= {});
      const entries = (profiles[deckId] ||= []);
      const cleanName = name.trim();
      if (entries.some(entry => entry.id !== id && entry.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())) {
        throw new StoreError(409, 'DUPLICATE_DECK_NAME', 'Ya existe un deck de esta raza con ese nombre.');
      }
      const entry = { id, name: cleanName, config, updatedAt: Date.now() };
      const index = entries.findIndex(saved => saved.id === id);
      if (index === -1) entries.push(entry);
      else entries[index] = entry;
    } else {
      user.decks[deckId] = config;
    }
    persist();
    return sanitizeUser(user);
  }

  function buildShopCatalog() {
    const readyDecks = Catalog.DECKS.filter(d => d.ready && !d.localOnly);
    const packs = readyDecks.map(deck => ({
      id: deck.id,
      faction: deck.id,
      name: `Sobre de ${deck.name}`,
      factionName: deck.name,
      cardCount: WELCOME_PACK_SIZE,
      price: SHOP_PRICES.pack,
      description: `Incluye ${WELCOME_PACK_SIZE} cartas de ${deck.name} (prioriza Resonantes faltantes y cartas de coste 2+).`,
      image: deck.cover || ''
    }));
    const cards = [];
    for (const deck of readyDecks) {
      for (const id of deck.resonants) {
        const res = Catalog.resTemplate(id);
        if (!res) continue;
        cards.push({
          id,
          faction: deck.id,
          factionName: deck.name,
          kind: 'resonant',
          name: res.name,
          role: res.role || '',
          atk: res.atk,
          def: res.def,
          maxInt: res.maxInt,
          cost: null,
          unique: true,
          price: SHOP_PRICES.resonant,
          maxOwned: 1,
          image: Catalog.cardImage(id)
        });
      }
      for (const id of deck.banners) {
        const banner = Catalog.bannerTemplate(id);
        if (!banner) continue;
        cards.push({
          id,
          faction: deck.id,
          factionName: deck.name,
          kind: 'banner',
          name: banner.name,
          text: banner.text || '',
          cost: null,
          unique: true,
          price: SHOP_PRICES.banner,
          maxOwned: 1,
          image: Catalog.cardImage(id)
        });
      }
      for (const id of [...deck.artifacts, ...deck.protocols]) {
        const tmpl = Catalog.cardTemplate(id);
        if (!tmpl) continue;
        const unique = Boolean(tmpl.unique);
        cards.push({
          id,
          faction: deck.id,
          factionName: deck.name,
          kind: tmpl.kind,
          name: tmpl.name,
          speed: tmpl.speed || null,
          cost: tmpl.cost ?? 0,
          atk: tmpl.atk ?? null,
          def: tmpl.def ?? null,
          unique,
          price: unique ? SHOP_PRICES.unique : SHOP_PRICES.normal,
          maxOwned: unique ? 1 : 3,
          image: Catalog.cardImage(id)
        });
      }
    }
    return {
      prices: { ...SHOP_PRICES },
      rewards: { ...MATCH_REWARDS },
      packs,
      cards
    };
  }

  function getShopCatalog() {
    return buildShopCatalog();
  }

  function buyPack(token, factionId) {
    const user = requireUser(token);
    const deck = Catalog.DECKS.find(d => d.id === factionId && d.ready && !d.localOnly);
    if (!deck) {
      throw new StoreError(400, 'INVALID_FACTION', 'La facción elegida no tiene sobres disponibles en la tienda.');
    }
    const balance = Math.max(0, Number(user.wallet?.etherum) || 0);
    if (balance < SHOP_PRICES.pack) {
      throw new StoreError(400, 'INSUFFICIENT_ETHERUM', `Necesitas ${SHOP_PRICES.pack} Etherum para comprar este sobre.`);
    }
    const now = new Date().toISOString();
    const pack = {
      id: `pack_${crypto.randomBytes(6).toString('hex')}`,
      faction: factionId,
      cardCount: WELCOME_PACK_SIZE,
      label: `Sobre de tienda · ${deck.name}`,
      createdAt: now
    };
    user.wallet.etherum = balance - SHOP_PRICES.pack;
    user.packs.unshift(pack);
    user.ledger.push({
      id: `led_${crypto.randomBytes(5).toString('hex')}`,
      type: 'shop_buy_pack',
      deltaEtherum: -SHOP_PRICES.pack,
      faction: factionId,
      packId: pack.id,
      detail: `Compra de sobre · ${deck.name}`,
      createdAt: now
    });
    persist();
    return {
      pack: { ...pack },
      cost: SHOP_PRICES.pack,
      account: sanitizeUser(user)
    };
  }

  function buyCard(token, cardId) {
    const user = requireUser(token);
    const catalog = buildShopCatalog();
    const item = catalog.cards.find(c => c.id === cardId);
    if (!item) {
      throw new StoreError(400, 'INVALID_CARD', 'La carta seleccionada no está disponible en la tienda.');
    }
    let prev = 0;
    if (item.kind === 'resonant') {
      if (user.inventory.resonants.includes(cardId)) {
        throw new StoreError(409, 'ALREADY_OWNED', `Ya posees a ${item.name} en tu colección.`);
      }
    } else if (item.kind === 'banner') {
      if (user.inventory.banners.includes(cardId)) {
        throw new StoreError(409, 'ALREADY_OWNED', `Ya posees el estandarte ${item.name} en tu colección.`);
      }
    } else {
      prev = Math.max(0, Number(user.inventory.cards[cardId]) || 0);
      if (prev >= item.maxOwned) {
        throw new StoreError(409, 'MAX_OWNED', `Ya alcanzaste el máximo de copias permitidas (${item.maxOwned}) para ${item.name}.`);
      }
    }

    const balance = Math.max(0, Number(user.wallet?.etherum) || 0);
    if (balance < item.price) {
      throw new StoreError(400, 'INSUFFICIENT_ETHERUM', `Necesitas ${item.price} Etherum para comprar ${item.name}.`);
    }

    user.wallet.etherum = balance - item.price;
    let ownedCount = 1;
    if (item.kind === 'resonant') {
      user.inventory.resonants.push(cardId);
    } else if (item.kind === 'banner') {
      user.inventory.banners.push(cardId);
    } else {
      ownedCount = prev + 1;
      user.inventory.cards[cardId] = ownedCount;
    }

    const now = new Date().toISOString();
    user.ledger.push({
      id: `led_${crypto.randomBytes(5).toString('hex')}`,
      type: 'shop_buy_card',
      deltaEtherum: -item.price,
      cardId,
      kind: item.kind,
      faction: item.faction,
      detail: `Compra de carta · ${item.name}`,
      createdAt: now
    });
    persist();
    return {
      item: { ...item },
      cost: item.price,
      ownedCount,
      isNew: prev === 0,
      account: sanitizeUser(user)
    };
  }

  function claimMatchReward(token, payload = {}) {
    const user = requireUser(token);
    const { result, difficulty, format, turns, deckId, aiDeckId } = payload || {};
    if (!Object.hasOwn(MATCH_REWARDS, difficulty)) {
      throw new StoreError(400, 'INVALID_DIFFICULTY', 'Dificultad de IA inválida.');
    }
    const cleanFormat = format === 'bo3' ? 'bo3' : 'bo1';
    if (result !== 'win') {
      return {
        awarded: 0,
        difficulty,
        format: cleanFormat,
        account: sanitizeUser(user)
      };
    }
    const awarded = MATCH_REWARDS[difficulty];
    const now = new Date().toISOString();
    user.wallet.etherum = (Number(user.wallet?.etherum) || 0) + awarded;
    user.ledger.push({
      id: `led_${crypto.randomBytes(5).toString('hex')}`,
      type: 'match_reward',
      deltaEtherum: awarded,
      difficulty,
      format: cleanFormat,
      turns: Math.max(0, Number(turns) || 0),
      deckId: deckId ? String(deckId) : null,
      aiDeckId: aiDeckId ? String(aiDeckId) : null,
      detail: `Victoria vs IA (${difficulty} · ${cleanFormat.toUpperCase()})`,
      createdAt: now
    });
    persist();
    return {
      awarded,
      difficulty,
      format: cleanFormat,
      account: sanitizeUser(user)
    };
  }

  return {
    INITIAL_ETHERUM,
    WELCOME_PACK_COUNT,
    WELCOME_PACK_SIZE,
    SHOP_PRICES,
    MATCH_REWARDS,
    STARTER_RESONANTS,
    StoreError,
    register,
    login,
    loginGoogle,
    getSessionAccount,
    logout,
    deleteAccount,
    chooseStarterFaction,
    openPack,
    saveDeck,
    getShopCatalog,
    buyPack,
    buyCard,
    claimMatchReward
  };
}

module.exports = { createAccountStore, StoreError, INITIAL_ETHERUM, WELCOME_PACK_COUNT, WELCOME_PACK_SIZE, SHOP_PRICES, MATCH_REWARDS, STARTER_RESONANTS };
