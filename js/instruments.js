/**
 * Sampled instruments (piano, guitar, woodwind, brass), loaded on demand from
 * smplr's public sample libraries. Nothing about the user's score is sent
 * anywhere: only the sample files are downloaded.
 */
import { Soundfont, SplendidGrandPiano, Reverb } from 'https://cdn.jsdelivr.net/npm/smplr@1.3.0/dist/index.mjs';

export const INSTRUMENTS = [
  { key: 'grand_piano', label: 'Grand piano', group: 'Piano', splendid: true },
  { key: 'acoustic_grand_piano', label: 'Piano (light)', group: 'Piano' },
  { key: 'electric_piano_1', label: 'Electric piano', group: 'Piano' },

  { key: 'acoustic_guitar_nylon', label: 'Classical guitar (nylon)', group: 'Guitar' },
  { key: 'acoustic_guitar_steel', label: 'Acoustic guitar (steel)', group: 'Guitar' },
  { key: 'electric_guitar_clean', label: 'Electric guitar (clean)', group: 'Guitar' },
  { key: 'electric_guitar_jazz', label: 'Jazz guitar', group: 'Guitar' },

  { key: 'piccolo', label: 'Piccolo', group: 'Woodwind', sustain: true },
  { key: 'flute', label: 'Flute', group: 'Woodwind', sustain: true },
  { key: 'recorder', label: 'Recorder', group: 'Woodwind', sustain: true },
  { key: 'oboe', label: 'Oboe', group: 'Woodwind', sustain: true },
  { key: 'english_horn', label: 'Cor anglais', group: 'Woodwind', sustain: true },
  { key: 'clarinet', label: 'Clarinet', group: 'Woodwind', sustain: true },
  { key: 'bassoon', label: 'Bassoon', group: 'Woodwind', sustain: true },
  { key: 'soprano_sax', label: 'Soprano sax', group: 'Woodwind', sustain: true },
  { key: 'alto_sax', label: 'Alto sax', group: 'Woodwind', sustain: true },
  { key: 'tenor_sax', label: 'Tenor sax', group: 'Woodwind', sustain: true },
  { key: 'baritone_sax', label: 'Baritone sax', group: 'Woodwind', sustain: true },

  { key: 'trumpet', label: 'Trumpet', group: 'Brass', sustain: true },
  { key: 'french_horn', label: 'French horn', group: 'Brass', sustain: true },
  { key: 'trombone', label: 'Trombone', group: 'Brass', sustain: true },
  { key: 'tuba', label: 'Tuba', group: 'Brass', sustain: true },
];

export const INSTRUMENT_BY_KEY = new Map(INSTRUMENTS.map((i) => [i.key, i]));

/** Guess a sound for a part from its name, then its General MIDI program (0-based). */
export function defaultInstrumentFor(label = '', program = null) {
  const l = label.toLowerCase();
  const byName = [
    [/piccolo/, 'piccolo'],
    [/flute|flauta|flöte|flute/, 'flute'],
    [/recorder|flauta dulce|blockfl/, 'recorder'],
    [/english horn|cor anglais|corno inglese/, 'english_horn'],
    [/oboe|hautbois/, 'oboe'],
    [/clarinet|clarinete|klarinette/, 'clarinet'],
    [/bassoon|fagot|fagott/, 'bassoon'],
    [/soprano sax/, 'soprano_sax'],
    [/tenor sax/, 'tenor_sax'],
    [/bari(tone)? sax/, 'baritone_sax'],
    [/sax/, 'alto_sax'],
    [/trumpet|trompeta|cornet|flugel/, 'trumpet'],
    [/trombone|tromb/, 'trombone'],
    [/tuba|euphonium/, 'tuba'],
    [/horn|trompa/, 'french_horn'],
    [/electric guitar|e\. ?guitar/, 'electric_guitar_clean'],
    [/steel|acoustic guitar/, 'acoustic_guitar_steel'],
    [/guitar|guitarra|gitarre/, 'acoustic_guitar_nylon'],
    [/electric piano|rhodes/, 'electric_piano_1'],
    [/piano|keyboard|klavier|pno/, 'grand_piano'],
    // Sung lines: a sustained wind sound follows a melody better than piano
    [/voice|vocal|voz|stimme|soprano|mezzo|singer|chorus|melody/, 'clarinet'],
  ];
  for (const [re, key] of byName) if (re.test(l)) return key;

  const p = Number.isFinite(program) ? program : null;
  if (p === null) return 'grand_piano';
  const byProgram = {
    4: 'electric_piano_1', 5: 'electric_piano_1',
    24: 'acoustic_guitar_nylon', 25: 'acoustic_guitar_steel', 26: 'electric_guitar_jazz',
    27: 'electric_guitar_clean', 28: 'electric_guitar_clean',
    56: 'trumpet', 57: 'trombone', 58: 'tuba', 59: 'trumpet', 60: 'french_horn',
    61: 'trumpet', 64: 'soprano_sax', 65: 'alto_sax', 66: 'tenor_sax', 67: 'baritone_sax',
    68: 'oboe', 69: 'english_horn', 70: 'bassoon', 71: 'clarinet', 72: 'piccolo',
    73: 'flute', 74: 'recorder', 75: 'flute', 76: 'flute', 77: 'flute', 78: 'flute', 79: 'flute',
  };
  if (byProgram[p]) return byProgram[p];
  if (p >= 24 && p <= 31) return 'electric_guitar_clean';
  if (p >= 56 && p <= 63) return 'trumpet';
  if (p >= 64 && p <= 79) return 'clarinet';
  return 'grand_piano';
}

/**
 * Owns the AudioContext, a master gain with a little reverb, and a cache of
 * loaded instruments. The context is created on the first user gesture, as
 * browsers require.
 */
export class SoundBank {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.cache = new Map(); // key -> { inst, ready: Promise }
    this.volume = 0.8;
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      this.reverb = null;
      try {
        const reverb = Reverb(this.ctx);
        this.reverb = reverb;
      } catch (err) {
        console.warn('Reverb unavailable', err);
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** Returns a promise for a ready-to-play instrument. */
  load(key) {
    this.ensureContext();
    const cached = this.cache.get(key);
    if (cached) return cached.ready;
    const def = INSTRUMENT_BY_KEY.get(key) || INSTRUMENT_BY_KEY.get('grand_piano');
    const inst = def.splendid
      ? SplendidGrandPiano(this.ctx, { destination: this.master, volume: 90, decayTime: 0.6 })
      : Soundfont(this.ctx, {
          instrument: def.key,
          destination: this.master,
          volume: 100,
          loadLoopData: !!def.sustain, // loop wind samples so long notes sustain
        });
    const ready = inst.ready.then(() => {
      if (this.reverb) {
        try { inst.output.addEffect('reverb', this.reverb, 0.12); } catch { /* optional */ }
      }
      return inst;
    });
    const entry = { inst, ready, done: false };
    this.cache.set(key, entry);
    ready.then(() => { entry.done = true; }, () => this.cache.delete(key));
    return ready;
  }

  /** The instrument if it has already loaded, otherwise null. */
  loaded(key) {
    const entry = this.cache.get(key);
    return entry && entry.done ? entry.inst : null;
  }

  async loadAll(keys) {
    const insts = await Promise.all(keys.map((k) => this.load(k)));
    keys.forEach((k) => { const e = this.cache.get(k); if (e) e.done = true; });
    return new Map(keys.map((k, i) => [k, insts[i]]));
  }

  stopAll() {
    for (const { inst } of this.cache.values()) {
      try { inst.stop(); } catch { /* not ready yet */ }
    }
  }
}
