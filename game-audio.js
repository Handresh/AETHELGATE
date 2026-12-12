(() => {
  'use strict';
  const storageKey = 'aethelgate-sound-muted';
  const musicKey = 'aethelgate-music-muted';
  let muted = false, musicMuted = false, inDuel = false, context, master, impactNoise;
  let musicBus, musicTimer, nextBeat, step, drumNoise;
  try {
    muted = localStorage.getItem(storageKey) === 'true';
    musicMuted = localStorage.getItem(musicKey) === 'true';
  } catch {}

  const cues = {
    move:       [{ frequency: 350, end: 220, length: .09, volume: .045 }],
    ether:      [{ frequency: 330, end: 550, length: .17, volume: .075 }],
    payment:    [{ frequency: 480, end: 300, length: .12, volume: .065 }],
    phase:      [{ frequency: 440, length: .10, volume: .06 }, { frequency: 660, delay: .07, length: .15, volume: .06 }],
    ability:    [{ frequency: 392, length: .24, volume: .07 }, { frequency: 587, delay: .08, length: .28, volume: .065 }, { frequency: 784, delay: .16, length: .32, volume: .055 }],
    hit:        [{ frequency: 140, end: 45, length: .20, volume: .16, wave: 'triangle' }],
    equip:      [{ frequency: 280, end: 410, length: .08, volume: .06, wave: 'triangle' }, { frequency: 520, end: 760, delay: .055, length: .11, volume: .065, wave: 'triangle' }],
    heal:       [{ frequency: 523.25, length: .13, volume: .055 }, { frequency: 659.25, delay: .07, length: .15, volume: .055 }, { frequency: 783.99, delay: .14, length: .22, volume: .06 }],
    shield:     [{ frequency: 310, end: 240, length: .18, volume: .11, wave: 'triangle' }, { frequency: 620, end: 740, delay: .02, length: .20, volume: .075, wave: 'sine' }],
    defeat:     [{ frequency: 175, end: 58, length: .38, volume: .16, wave: 'sawtooth', attack: .01 }, { frequency: 110, end: 42, delay: .08, length: .44, volume: .15, wave: 'triangle' }],
    burn:       [{ frequency: 240, end: 95, length: .21, volume: .085, wave: 'sawtooth', attack: .008 }],
    frost:      [{ frequency: 1180, end: 1760, length: .15, volume: .055, wave: 'sine', attack: .005 }, { frequency: 1560, end: 2090, delay: .045, length: .14, volume: .045, wave: 'triangle' }],
    phaseShift: [{ frequency: 495, end: 295, length: .24, volume: .065, wave: 'sine' }, { frequency: 742, end: 1080, delay: .04, length: .26, volume: .05, wave: 'triangle' }],
    victory:    [{ frequency: 523.25, length: .14, volume: .08, wave: 'triangle' }, { frequency: 659.25, delay: .10, length: .14, volume: .08, wave: 'triangle' }, { frequency: 783.99, delay: .20, length: .16, volume: .085, wave: 'triangle' }, { frequency: 1046.5, delay: .31, length: .36, volume: .095, wave: 'sine' }],
    loss:       [{ frequency: 311.13, end: 290, length: .20, volume: .08, wave: 'triangle' }, { frequency: 261.63, end: 230, delay: .16, length: .24, volume: .08, wave: 'triangle' }, { frequency: 196.0, end: 145, delay: .34, length: .42, volume: .09, wave: 'sine' }],
    strike: [
      { frequency: 126, end: 34, length: .32, volume: .32, attack: .003, wave: 'triangle' },
      { frequency: 71, end: 31, delay: .012, length: .28, volume: .23, attack: .004 },
      { frequency: 937, end: 520, delay: .004, length: .14, volume: .085, attack: .002, wave: 'triangle' },
      { frequency: 1471, end: 1090, delay: .012, length: .18, volume: .055, attack: .002 },
      { frequency: 2310, end: 1880, delay: .017, length: .11, volume: .039, attack: .002 }
    ]
  };

  function unlock() {
    if (muted && musicMuted) return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        master = context.createGain();
        master.gain.value = muted ? 0 : .65;
        master.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().then(syncMusic).catch(() => {});
      else syncMusic();
    } catch {}
  }

  function setMuted(value) {
    muted = value;
    try { localStorage.setItem(storageKey, String(muted)); } catch {}
    if (master) master.gain.setTargetAtTime(muted ? 0 : .65, context.currentTime, .015);
    if (!muted) unlock();
  }

  function setMusicMuted(value) {
    musicMuted = value;
    try { localStorage.setItem(musicKey, String(value)); } catch {}
    if (!value) unlock();
    syncMusic();
  }

  function setDuelMusic(active) {
    inDuel = active;
    syncMusic();
  }

  const beat = 60 / 136;
  const chords = [
    [38, 62, 65, 69], [38, 62, 65, 69], [34, 58, 65, 69], [36, 60, 64, 67],
    [38, 62, 65, 69], [41, 60, 65, 69], [34, 62, 65, 70], [36, 60, 64, 67]
  ];
  const bassPattern = [0, 0, 0, 12, 0, 0, 7, 0];
  const leadPattern = [0, 2, 1, 2, 0, 1, 2, 1];
  const hz = midi => 440 * 2 ** ((midi - 69) / 12);

  function musicVoice(source, start, length, level, attack, filterHz, filterType = 'lowpass') {
    const filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterHz;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.linearRampToValueAtTime(level, start + attack);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(musicBus);
    source.onended = () => { source.disconnect(); filter.disconnect(); envelope.disconnect(); };
    source.start(start);
    source.stop(start + length);
  }

  function musicTone(start, frequency, length, level, wave, cutoff, end = frequency, attack = .006) {
    const oscillator = context.createOscillator();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + length);
    musicVoice(oscillator, start, length, level, attack, cutoff);
  }

  function musicDrum(start, length, level, cutoff) {
    if (!drumNoise) {
      drumNoise = context.createBuffer(1, Math.ceil(context.sampleRate * .2), context.sampleRate);
      const samples = drumNoise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const noise = context.createBufferSource();
    noise.buffer = drumNoise;
    musicVoice(noise, start, length, level, .003, cutoff, 'highpass');
  }

  function scheduleMusic() {
    const now = context.currentTime;
    // Tras una pausa del navegador, retoma el ritmo sin acumular notas atrasadas.
    if (nextBeat < now) nextBeat = now + .015;
    while (nextBeat < now + .15) {
      const bar = Math.floor(step / 16) % chords.length;
      const tick = step % 16;
      const [root, ...notes] = chords[bar];
      const drive = bar % 4 !== 2;
      if (tick % 4 === 0) musicTone(nextBeat, 145, .19, .49, 'sine', 900, 43, .003);
      if (tick % 8 === 4) {
        musicDrum(nextBeat, .13, .22, 1250);
        musicTone(nextBeat, 190, .095, .10, 'triangle', 1200, 105);
      }
      if (tick % 2 === 0) {
        musicDrum(nextBeat, tick % 4 === 2 ? .085 : .035, tick % 4 === 2 ? .105 : .05, 6800);
        const bass = hz(root + bassPattern[tick / 2]);
        musicTone(nextBeat + .025, bass, beat * .48, .24, 'sawtooth', 460);
      }
      if (tick % 2 === (drive ? 1 : 0)) {
        const note = notes[leadPattern[tick >> 1]] + (bar >= 4 ? 12 : 0);
        musicTone(nextBeat, hz(note), .22, .11, 'triangle', 2900);
        musicTone(nextBeat + beat * .75, hz(note), .18, .038, 'sine', 2100);
      }
      if (tick === 0) for (const note of notes) {
        musicTone(nextBeat, hz(note - 12), beat * 3.9, .05, 'triangle', 950, hz(note - 12), .14);
      }
      step++;
      nextBeat += beat / 4;
    }
  }

  function syncMusic() {
    if (!inDuel || musicMuted || context?.state !== 'running') {
      if (musicTimer === undefined) return;
      clearInterval(musicTimer);
      musicTimer = undefined;
      const oldBus = musicBus;
      oldBus.gain.setTargetAtTime(0, context.currentTime, .025);
      setTimeout(() => oldBus.disconnect(), 150);
      return;
    }
    if (musicTimer !== undefined) return;
    musicBus = context.createGain();
    musicBus.gain.setValueAtTime(.0001, context.currentTime);
    musicBus.gain.setTargetAtTime(.20, context.currentTime, .1);
    musicBus.connect(context.destination);
    nextBeat = context.currentTime + .035;
    step = 0;
    musicTimer = setInterval(scheduleMusic, 40);
    scheduleMusic();
  }

  function play(cue, delay = 0) {
    if (muted || context?.state !== 'running' || !Object.hasOwn(cues, cue)) return;
    const launch = context.currentTime + Math.max(0, delay) / 1000;
    if (cue === 'strike') playImpactNoise(launch);
    for (const note of cues[cue]) {
      const start = launch + (note.delay || 0);
      const stop = start + note.length;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = note.wave || 'sine';
      oscillator.frequency.setValueAtTime(note.frequency, start);
      if (note.end) oscillator.frequency.exponentialRampToValueAtTime(note.end, stop);
      envelope.gain.setValueAtTime(.001, start);
      envelope.gain.exponentialRampToValueAtTime(note.volume, start + (note.attack || .012));
      envelope.gain.exponentialRampToValueAtTime(.001, stop);
      oscillator.connect(envelope);
      envelope.connect(master);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
      oscillator.start(start);
      oscillator.stop(stop);
    }
  }

  function playImpactNoise(start) {
    if (!impactNoise) {
      impactNoise = context.createBuffer(1, Math.ceil(context.sampleRate * .17), context.sampleRate);
      const samples = impactNoise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const burst = context.createBufferSource();
    burst.buffer = impactNoise;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(5800, start);
    filter.frequency.exponentialRampToValueAtTime(380, start + .16);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(.48, start + .003);
    envelope.gain.exponentialRampToValueAtTime(.001, start + .17);
    burst.connect(filter);
    filter.connect(envelope);
    envelope.connect(master);
    burst.onended = () => { burst.disconnect(); filter.disconnect(); envelope.disconnect(); };
    burst.start(start);
  }

  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock);
  globalThis.AethelgateAudio = {
    play, setMuted, setMusicMuted, setDuelMusic,
    cues: Object.freeze(Object.keys(cues)),
    get muted() { return muted; },
    get musicMuted() { return musicMuted; }
  };
})();
