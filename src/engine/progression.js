(() => {
  'use strict';

  const STATS_STORAGE_KEY = 'aethelgate-stats-v1';
  const SCHEMA_VERSION = 1;
  const MAX_HISTORY = 20;

  function createProgression(ctx = {}) {
    const getStorage = () => ctx.storage || globalThis.localStorage;

    function defaultData() {
      return {
        version: SCHEMA_VERSION,
        played: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        currentStreak: 0,
        bestStreak: 0,
        totalDurationMs: 0,
        totalTurns: 0,
        byFaction: {},
        byDifficulty: {},
        series: { played: 0, wins: 0, losses: 0 },
        history: []
      };
    }

    function normalizeBucket(bucket) {
      return {
        played: Math.max(0, Number(bucket?.played) || 0),
        wins: Math.max(0, Number(bucket?.wins) || 0),
        losses: Math.max(0, Number(bucket?.losses) || 0),
        draws: Math.max(0, Number(bucket?.draws) || 0)
      };
    }

    function normalizeData(raw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== SCHEMA_VERSION) {
        return null;
      }
      const data = defaultData();
      data.played = Math.max(0, Number(raw.played) || 0);
      data.wins = Math.max(0, Number(raw.wins) || 0);
      data.losses = Math.max(0, Number(raw.losses) || 0);
      data.draws = Math.max(0, Number(raw.draws) || 0);
      data.currentStreak = Math.max(0, Number(raw.currentStreak) || 0);
      data.bestStreak = Math.max(data.currentStreak, Number(raw.bestStreak) || 0);
      data.totalDurationMs = Math.max(0, Number(raw.totalDurationMs) || 0);
      data.totalTurns = Math.max(0, Number(raw.totalTurns) || 0);

      if (raw.byFaction && typeof raw.byFaction === 'object' && !Array.isArray(raw.byFaction)) {
        for (const [key, value] of Object.entries(raw.byFaction)) {
          data.byFaction[key] = normalizeBucket(value);
        }
      }
      if (raw.byDifficulty && typeof raw.byDifficulty === 'object' && !Array.isArray(raw.byDifficulty)) {
        for (const [key, value] of Object.entries(raw.byDifficulty)) {
          data.byDifficulty[key] = normalizeBucket(value);
        }
      }
      if (raw.series && typeof raw.series === 'object') {
        data.series = {
          played: Math.max(0, Number(raw.series.played) || 0),
          wins: Math.max(0, Number(raw.series.wins) || 0),
          losses: Math.max(0, Number(raw.series.losses) || 0)
        };
      }
      if (Array.isArray(raw.history)) {
        data.history = raw.history.slice(0, MAX_HISTORY).map(entry => ({
          result: ['win', 'loss', 'draw'].includes(entry?.result) ? entry.result : 'draw',
          deckId: entry?.deckId || null,
          aiDeckId: entry?.aiDeckId || null,
          difficulty: entry?.difficulty || 'normal',
          format: entry?.format === 'bo3' ? 'bo3' : 'bo1',
          turns: Math.max(0, Number(entry?.turns) || 0),
          durationMs: Math.max(0, Number(entry?.durationMs) || 0),
          reason: typeof entry?.reason === 'string' ? entry.reason : '',
          finishedAt: Number(entry?.finishedAt) || 0
        }));
      }
      return data;
    }

    function clear() {
      try {
        getStorage()?.removeItem(STATS_STORAGE_KEY);
      } catch {}
      return defaultData();
    }

    function load() {
      try {
        const storage = getStorage();
        if (!storage) return defaultData();
        const raw = storage.getItem(STATS_STORAGE_KEY);
        if (!raw) return defaultData();
        const parsed = normalizeData(JSON.parse(raw));
        if (!parsed) {
          clear();
          return defaultData();
        }
        return parsed;
      } catch {
        clear();
        return defaultData();
      }
    }

    function save(data) {
      try {
        const storage = getStorage();
        if (!storage) return false;
        storage.setItem(STATS_STORAGE_KEY, JSON.stringify(data));
        return true;
      } catch {
        return false;
      }
    }

    function toSummary(data) {
      const played = data.played;
      const winRate = played ? Number(((data.wins / played) * 100).toFixed(1)) : 0;
      const avgDurationMs = played ? Math.round(data.totalDurationMs / played) : 0;
      const avgTurns = played ? Number((data.totalTurns / played).toFixed(1)) : 0;
      return {
        version: data.version,
        played: data.played,
        wins: data.wins,
        losses: data.losses,
        draws: data.draws,
        winRate,
        currentStreak: data.currentStreak,
        bestStreak: data.bestStreak,
        totalDurationMs: data.totalDurationMs,
        totalTurns: data.totalTurns,
        avgDurationMs,
        avgTurns,
        byFaction: JSON.parse(JSON.stringify(data.byFaction)),
        byDifficulty: JSON.parse(JSON.stringify(data.byDifficulty)),
        series: { ...data.series },
        history: data.history.map(item => ({ ...item }))
      };
    }

    function getSummary() {
      return toSummary(load());
    }

    function incrementBucket(map, key, result) {
      if (!key) return;
      if (!map[key]) map[key] = normalizeBucket();
      map[key].played += 1;
      if (result === 'win') map[key].wins += 1;
      else if (result === 'loss') map[key].losses += 1;
      else map[key].draws += 1;
    }

    function recordMatch({
      result = 'draw',
      deckId = null,
      aiDeckId = null,
      difficulty = 'normal',
      format = 'bo1',
      turns = 0,
      durationMs = 0,
      reason = '',
      finishedAt = Date.now()
    } = {}) {
      const outcome = ['win', 'loss', 'draw'].includes(result) ? result : 'draw';
      const data = load();
      const safeTurns = Math.max(0, Number(turns) || 0);
      const safeDuration = Math.max(0, Number(durationMs) || 0);

      data.played += 1;
      if (outcome === 'win') {
        data.wins += 1;
        data.currentStreak += 1;
        data.bestStreak = Math.max(data.bestStreak, data.currentStreak);
      } else if (outcome === 'loss') {
        data.losses += 1;
        data.currentStreak = 0;
      } else {
        data.draws += 1;
        data.currentStreak = 0;
      }

      data.totalTurns += safeTurns;
      data.totalDurationMs += safeDuration;
      incrementBucket(data.byFaction, deckId, outcome);
      incrementBucket(data.byDifficulty, difficulty, outcome);

      data.history.unshift({
        result: outcome,
        deckId,
        aiDeckId,
        difficulty,
        format: format === 'bo3' ? 'bo3' : 'bo1',
        turns: safeTurns,
        durationMs: safeDuration,
        reason: typeof reason === 'string' ? reason : '',
        finishedAt: Number(finishedAt) || Date.now()
      });
      if (data.history.length > MAX_HISTORY) data.history.length = MAX_HISTORY;

      save(data);
      return toSummary(data);
    }

    function recordSeries({ result = 'loss', deckId = null, aiDeckId = null, difficulty = 'normal', score = null } = {}) {
      const data = load();
      data.series.played += 1;
      if (result === 'win') data.series.wins += 1;
      else if (result === 'loss') data.series.losses += 1;
      if (data.history.length && score && deckId) {
        const latest = data.history[0];
        if (latest.deckId === deckId && latest.aiDeckId === aiDeckId && latest.difficulty === difficulty && latest.format === 'bo3') {
          latest.seriesScore = Array.isArray(score) ? score.slice(0, 2) : score;
        }
      }
      save(data);
      return toSummary(data);
    }

    return {
      STATS_STORAGE_KEY,
      SCHEMA_VERSION,
      MAX_HISTORY,
      defaultData,
      load,
      save,
      getSummary,
      recordMatch,
      recordSeries,
      clear
    };
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.createProgression = createProgression;
  if (typeof module === 'object' && module.exports) module.exports = createProgression;
})();
