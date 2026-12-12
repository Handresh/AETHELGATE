(() => {
  'use strict';
  const storageKey = 'aethelgate-sound-muted';
  const musicKey = 'aethelgate-music-muted';
  let muted = false, musicMuted = false, inDuel = false, context, master, noiseBuffer;
  let musicBus, musicTimer, nextBeat, step, output, ambience, musicLevel;
  const levels = { effects: 80, music: 60 };
  const effectsGain = () => muted ? 0 : levels.effects * .008;
  const musicGain = () => levels.music * .0025;
  try {
    muted = localStorage.getItem(storageKey) === 'true';
    musicMuted = localStorage.getItem(musicKey) === 'true';
    for (const channel of Object.keys(levels)) {
      const saved = localStorage.getItem('aethelgate-volume-' + channel);
      if (saved !== null && Number(saved) >= 0 && Number(saved) <= 100) levels[channel] = Number(saved);
    }
  } catch {}

  const cues = {
    chainPulse: [{ frequency: 147, end: 74, length: .21, volume: .14, wave: 'triangle' }, { frequency: 587, end: 880, length: .17, volume: .07 }, { frequency: 1175, delay: .06, length: .32, volume: .04 }],
    chainBreak: [{ frequency: 740, end: 92, length: .28, volume: .085, wave: 'triangle' }, { frequency: 1245, end: 185, length: .19, volume: .05 }],
    chainFinal: [{ frequency: 125, end: 37, length: .64, volume: .19, wave: 'triangle' }, ...[294,440,587,880,1175].map((frequency,i) => ({ frequency, delay: i*.036, length: .74, volume: .065/(1+i*.4) }))],
    select:     [{ frequency: 740, end: 587, length: .085, volume: .055, attack: .003 }, { frequency: 294, length: .12, volume: .05, wave: 'triangle' }],
    move:       [{ frequency: 240, end: 132, length: .085, volume: .038, wave: 'triangle' }],
    ether:      [{ frequency: 440, end: 587, length: .22, volume: .078 }, { frequency: 880, length: .34, volume: .038, delay: .062 }, { frequency: 1318, length: .4, volume: .022, delay: .09 }],
    payment:    [{ frequency: 587, end: 294, length: .15, volume: .066 }, { frequency: 147, end: 110, length: .2, volume: .07, wave: 'triangle' }],
    phase:      [{ frequency: 294, length: .17, volume: .07 }, { frequency: 440, delay: .065, length: .26, volume: .05 }],
    turn:       [{ frequency: 147, length: .52, volume: .11, wave: 'triangle' }, { frequency: 440, delay: .06, length: .33, volume: .06 }, { frequency: 587, delay: .15, length: .48, volume: .07 }],
    windup:     [{ frequency: 95, end: 390, length: .39, attack: .29, volume: .08, wave: 'triangle' }],
    ability:    [{ frequency: 392, length: .24, volume: .07 }, { frequency: 587, delay: .08, length: .28, volume: .065 }, { frequency: 784, delay: .16, length: .32, volume: .055 }],
    hit:        [{ frequency: 140, end: 45, length: .20, volume: .16, wave: 'triangle' }],
    equip:      [{ frequency: 280, end: 410, length: .08, volume: .06, wave: 'triangle' }, { frequency: 520, end: 760, delay: .055, length: .11, volume: .065, wave: 'triangle' }],
    heal:       [{ frequency: 523.25, length: .13, volume: .055 }, { frequency: 659.25, delay: .07, length: .15, volume: .055 }, { frequency: 783.99, delay: .14, length: .22, volume: .06 }],
    shield:     [{ frequency: 310, end: 240, length: .18, volume: .11, wave: 'triangle' }, { frequency: 620, end: 740, delay: .02, length: .20, volume: .075, wave: 'sine' }],
    defeat:     [{ frequency: 175, end: 58, length: .38, volume: .16, wave: 'triangle', attack: .01 }, { frequency: 110, end: 42, delay: .08, length: .64, volume: .19 }, { frequency: 880, end: 220, length: .54, volume: .038 }],
    burn:       [{ frequency: 240, end: 95, length: .21, volume: .085, wave: 'triangle', attack: .008 }],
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

  // Duración, volumen, barrido de frecuencias y ataque del ruido filtrado.
  const textures = {
    chainPulse: [.18,.22,5400,620,.006], chainBreak: [.32,.32,7400,390,.005], chainFinal: [.68,.38,4100,160,.015],
    move: [.135,.082,4800,850,.025], select: [.045,.075,3100,1400,.002],
    windup: [.425,.17,270,3800,.32], strike: [.23,.51,5600,290,.003],
    hit: [.155,.31,2700,380,.003], defeat: [.68,.33,4200,120,.022],
    shield: [.34,.25,6100,900,.004], equip: [.12,.19,5400,1600,.006],
    heal: [.65,.075,560,3800,.24], ability: [.52,.115,550,5200,.18],
    burn: [.45,.27,1350,290,.05], frost: [.32,.095,7400,3200,.009],
    phaseShift: [.32,.14,4100,300,.12], turn: [.31,.12,340,1900,.09]
  };
  const resonant = new Set(['shield','ability','heal','ether','turn','victory','loss','frost','phaseShift']);
  function unlock() {
    if (muted && musicMuted) return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createDynamicsCompressor();
        output.threshold.value = -12;
        output.knee.value = 8;
        output.ratio.value = 6;
        output.attack.value = .003;
        output.release.value = .18;
        output.connect(context.destination);
        master = context.createGain();
        master.gain.value = effectsGain();
        master.connect(output);
        musicLevel = context.createGain();
        musicLevel.gain.value = musicGain();
        musicLevel.connect(output);
        // Dos reflexiones cortas, sin realimentación ni muestras externas.
        ambience = context.createGain();
        for (const [time, level, pan] of [[.094,.18,-.55],[.174,.11,.55]]) {
          const tap = context.createDelay(.2);
          const wet = context.createGain();
          tap.delayTime.value = time;
          wet.gain.value = level;
          ambience.connect(tap).connect(wet);
          if (context.createStereoPanner) {
            const stereo = context.createStereoPanner();
            stereo.pan.value = pan;
            wet.connect(stereo).connect(master);
          } else wet.connect(master);
        }
      }
      if (context.state === 'suspended') context.resume().then(syncMusic).catch(() => {});
      else syncMusic();
    } catch {}
  }

  function setMuted(value) {
    muted = value;
    try { localStorage.setItem(storageKey, String(muted)); } catch {}
    if (master) master.gain.setTargetAtTime(effectsGain(), context.currentTime, .015);
    if (!muted) unlock();
  }

  function setVolume(channel, value) {
    if (!Object.hasOwn(levels, channel) || !Number.isFinite(value)) return;
    levels[channel] = Math.max(0, Math.min(100, value));
    try { localStorage.setItem('aethelgate-volume-' + channel, String(levels[channel])); } catch {}
    if (channel === 'music') musicLevel?.gain.setTargetAtTime(musicGain(), context.currentTime, .02);
    else master?.gain.setTargetAtTime(effectsGain(), context.currentTime, .02);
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

  const beat = 60 / 116;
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

  function noiseSource() {
    if (!noiseBuffer) {
      noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const samples = noiseBuffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const noise = context.createBufferSource();
    noise.buffer = noiseBuffer;
    return noise;
  }

  function musicDrum(start, length, level, cutoff) {
    musicVoice(noiseSource(), start, length, level, .003, cutoff, 'highpass');
  }

  function scheduleMusic() {
    const now = context.currentTime;
    // Tras una pausa del navegador, retoma el ritmo sin acumular notas atrasadas.
    if (nextBeat < now) nextBeat = now + .015;
    while (nextBeat < now + .15) {
      const bar = Math.floor(step / 16) % chords.length;
      const tick = step % 16;
      const [root, ...notes] = chords[bar];
      const drive = bar >= 4;
      if (tick % 8 === 0 || (drive && tick === 11)) musicTone(nextBeat, 145, .28, .45, 'sine', 900, 43, .003);
      if (tick === 12 || (drive && tick === 4)) {
        musicDrum(nextBeat, .13, .22, 1250);
        musicTone(nextBeat, 190, .095, .10, 'triangle', 1200, 105);
      }
      if (tick % 2 === 0) {
        if (drive || tick % 4 === 2) musicDrum(nextBeat, .075, .055, 6800);
        const bass = hz(root + bassPattern[tick / 2]);
        musicTone(nextBeat + .025, bass, beat * .62, .205, 'triangle', 360);
      }
      if (tick === 2 || tick === 8 || (drive && (tick === 5 || tick === 14))) {
        const note = notes[leadPattern[((tick >> 1) + bar) % 8]] + (drive ? 12 : 0);
        musicTone(nextBeat, hz(note), .56, .10, 'triangle', 1800);
        musicTone(nextBeat + beat * .75, hz(note), .4, .035, 'sine', 1500);
      }
      if (tick === 0) for (const note of notes) {
        musicTone(nextBeat, hz(note - 12), beat * 4.3, .12, 'triangle', 950, hz(note - 12), .31);
        musicTone(nextBeat, hz(note), beat * 4.5, .06, 'sine', 950, hz(note) * 1.004, .5);
      }
      step++;
      nextBeat += beat / 4;
    }
  }

  function syncMusic() {
    if (!inDuel || musicMuted || document.hidden || context?.state !== 'running') {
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
    musicBus.gain.setTargetAtTime(1, context.currentTime, .1);
    musicBus.connect(musicLevel);
    nextBeat = context.currentTime + .035;
    step = 0;
    musicTimer = setInterval(scheduleMusic, 40);
    scheduleMusic();
  }

  const lastPlay = new Map();
  function play(cue, delay = 0) {
    if (muted || !levels.effects || document.hidden || context?.state !== 'running' || !Object.hasOwn(cues, cue)) return;
    const launch = context.currentTime + Math.max(0, delay) / 1000;
    if (Math.abs(launch - lastPlay.get(cue)) < .035) return;
    lastPlay.set(cue, launch);
    if (musicTimer !== undefined && ['strike','ability','shield','defeat'].includes(cue)) {
      const gain = musicBus.gain;
      gain.cancelScheduledValues(launch);
      gain.setTargetAtTime(.42, launch, .018);
      gain.setTargetAtTime(1, launch + .24, .24);
    }
    if (textures[cue]) playTexture(launch, textures[cue]);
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
      if (resonant.has(cue)) envelope.connect(ambience);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
      oscillator.start(start);
      oscillator.stop(stop);
    }
  }

  function playTexture(start, [length, level, from, to, attack]) {
    const burst = noiseSource();
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .85;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + length);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.linearRampToValueAtTime(level, start + attack);
    envelope.gain.exponentialRampToValueAtTime(.001, start + length);
    burst.connect(filter);
    filter.connect(envelope);
    envelope.connect(master);
    burst.onended = () => { burst.disconnect(); filter.disconnect(); envelope.disconnect(); };
    burst.start(start, Math.random() * (1 - length), length);
  }

  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', syncMusic);
  globalThis.AethelgateAudio = {
    play, setMuted, setMusicMuted, setDuelMusic, setVolume,
    get levels() { return { ...levels }; },
    cues: Object.freeze(Object.keys(cues)),
    get muted() { return muted; },
    get musicMuted() { return musicMuted; }
  };
})();
