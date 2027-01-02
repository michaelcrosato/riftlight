import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioManager } from './AudioManager';
import { PLAYGROUND_SONG, parseSong, type Song } from './music';
import { SFX } from './sfx';
import { envelope, frequencyAt, noteFrequency, renderSound, soundDuration, type SoundDef } from './synth';
import { FakeContext, FakeNode, type FakeParam } from './testAudio';

const SR = 8000;

/** Zero crossings per second in a window: a rough pitch probe. */
function crossings(s: Float32Array, from: number, to: number): number {
  let n = 0;
  for (let i = Math.max(1, from); i < to; i++) if (s[i - 1]! < 0 !== s[i]! < 0) n++;
  return n / ((to - from) / SR);
}

describe('synth', () => {
  it('maps note names to equal-tempered pitches', () => {
    expect(noteFrequency('A4')).toBeCloseTo(440);
    expect(noteFrequency('C4')).toBeCloseTo(261.63, 1);
    expect(noteFrequency('C#5')).toBeCloseTo(554.37, 1);
    expect(noteFrequency('Bb3')).toBeCloseTo(233.08, 1);
    expect(noteFrequency('.')).toBeNull();
  });

  it('envelope ramps, holds and decays to silence', () => {
    const d: SoundDef = { wave: 'square', freq: 440, attack: 0.1, sustain: 0.2, decay: 0.1 };
    expect(envelope(d, 0)).toBe(0);
    expect(envelope(d, 0.05)).toBeCloseTo(0.5);
    expect(envelope(d, 0.2)).toBe(1);
    expect(envelope(d, 0.35)).toBeCloseTo(0.25);
    expect(envelope(d, 0.41)).toBe(0);
    expect(soundDuration(d)).toBeCloseTo(0.4);
  });

  it('sweeps pitch exponentially from freq to freqEnd', () => {
    const d: SoundDef = { wave: 'square', freq: 200, freqEnd: 800, attack: 0, sustain: 1, decay: 0.001 };
    expect(frequencyAt(d, 0)).toBeCloseTo(200);
    expect(frequencyAt(d, soundDuration(d) / 2)).toBeCloseTo(400, -1);
    const s = renderSound({ ...d, attack: 0.001 }, SR);
    expect(crossings(s, SR * 0.8, SR * 0.95)).toBeGreaterThan(crossings(s, SR * 0.05, SR * 0.2) * 2);
  });

  it('renders every built-in SFX: right length, bounded, silent at the end, deterministic', () => {
    for (const [name, def] of Object.entries(SFX) as [string, SoundDef][]) {
      const s = renderSound(def, SR);
      expect(s.length, name).toBe(Math.ceil(soundDuration(def) * SR));
      let peak = 0;
      for (const v of s) peak = Math.max(peak, Math.abs(v));
      expect(peak, name).toBeGreaterThan(0.02);
      expect(peak, name).toBeLessThanOrEqual(1);
      expect(Math.abs(s[s.length - 1]!), name).toBeLessThan(0.02);
      expect(renderSound(def, SR)).toEqual(s);
    }
  });
});

describe('music', () => {
  it('parses the playground song into timed notes with holds', () => {
    const p = parseSong(PLAYGROUND_SONG);
    expect(p.length).toBe(64);
    expect(p.stepTime).toBeCloseTo(60 / 128 / 4);
    const lead = p.notes.filter((n) => n.track === 'lead');
    expect(lead[0]).toMatchObject({ step: 0, steps: 1 });
    expect(lead.find((n) => n.step === 8)?.steps).toBe(2); // 'A5 -' holds
    expect(p.notes.every((n, i) => i === 0 || n.step >= p.notes[i - 1]!.step)).toBe(true);
  });

  it('rejects malformed patterns', () => {
    const bad: Song = { bpm: 120, tracks: { a: { wave: 'square' } }, patterns: { x: { a: 'C4 H9' } }, order: ['x'] };
    expect(() => parseSong(bad)).toThrow(/bad note/);
    const uneven: Song = { bpm: 120, tracks: { a: { wave: 'square' }, b: { wave: 'noise' } }, patterns: { x: { a: 'C4 .', b: 'C6' } }, order: ['x'] };
    expect(() => parseSong(uneven)).toThrow(/steps/);
  });
});

describe('AudioManager without Web Audio (headless)', () => {
  it('is a silent no-op that still records plays and persists settings safely', () => {
    const audio = new AudioManager(new EventTarget());
    expect(AudioManager.supported).toBe(false);
    expect(audio.play('jump')).toBe(false);
    expect(audio.play('coin')).toBe(false);
    expect(audio.counts).toEqual({ jump: 1, coin: 1 });
    expect(audio.log.map((l) => l.name)).toEqual(['jump', 'coin']);
    audio.playMusic(PLAYGROUND_SONG);
    audio.update();
    audio.setVolume('music', 2);
    expect(audio.volume.music).toBe(1);
    expect(audio.toggleMute()).toBe(true);
    audio.unlock();
    expect(audio.unlocked).toBe(false);
    audio.dispose();
  });

  it('says how loud each sound left the game: its samples, the loudest volume asked for, its bus and the master', () => {
    const audio = new AudioManager(null);
    const beep = (volume: number): SoundDef => ({ wave: 'square', freq: 440, sustain: 0.1, volume });
    audio.register('paws', beep(0.01));
    audio.register('bell', beep(0.5));
    for (const volume of [0.1, 0.5, 0.2]) audio.play('bell', { volume });
    audio.play('paws');
    audio.play('nothing has this name');
    const hum = audio.loop('bell', { volume: 0 });
    hum.set({ volume: 0.25 });
    hum.set({ volume: 0 });
    audio.loop('not made yet', { volume: 1 });
    audio.playMusic({ bpm: 120, tracks: { lead: beep(0.1), bass: beep(0.3), unused: beep(0.9) }, patterns: { a: { lead: 'C5 - . .', bass: 'C3 . . .' } }, order: ['a'] }, 'night');
    audio.setMuted(true); // the player's: what the game makes is the same
    const heard = () => audio.heard().map(({ kind, name, times, peak }) => `${kind} ${name} ×${times} ${peak === null ? '?' : peak.toFixed(3)}`);
    // the master volume is 0.8, sound effects play at 1 and music at 0.6 of it
    expect(heard()).toEqual(['sound bell ×3 0.200', 'sound paws ×1 0.008', 'loop bell ×1 0.100', 'loop not made yet ×1 ?', 'music night ×1 0.144']);
    audio.setVolume('music', 0);
    expect(heard().at(-1)).toBe('music night ×1 0.000');
    audio.dispose();
  });

  /** A localStorage double on globalThis for `run`, and the reads and writes made through it. */
  const withStorage = (seed: Record<string, string>, run: (stored: Map<string, string>, log: string[]) => void) => {
    const stored = new Map(Object.entries(seed));
    const log: string[] = [];
    const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => (log.push(`get ${k}`), stored.get(k) ?? null),
        setItem: (k: string, v: string) => (log.push(`set ${k}`), stored.set(k, v)),
        removeItem: (k: string) => (log.push(`remove ${k}`), stored.delete(k)),
      },
      configurable: true,
    });
    try {
      run(stored, log);
    } finally {
      if (was) Object.defineProperty(globalThis, 'localStorage', was);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  };

  it('stores volume changes under the game\'s own key, except while persist is off (a replay)', () => {
    withStorage({}, (stored) => {
      const audio = new AudioManager(new EventTarget(), 'gem-rush');
      audio.setVolume('master', 0.5);
      expect(JSON.parse(stored.get('pixel-engine:audio:gem-rush')!)).toMatchObject({ master: 0.5, muted: false });
      audio.persist = false;
      audio.setVolume('master', 0.2);
      audio.setMuted(true);
      expect(audio.volume).toMatchObject({ master: 0.2, muted: true }); // heard
      expect(JSON.parse(stored.get('pixel-engine:audio:gem-rush')!)).toMatchObject({ master: 0.5, muted: false }); // not written
      expect([...stored.keys()]).toEqual(['pixel-engine:audio:gem-rush']);
      audio.dispose();
    });
  });

  it('keeps each game\'s volumes apart on one origin (52in1\'s games share one storage)', () => {
    withStorage({}, (stored) => {
      const riftlight = new AudioManager(new EventTarget(), 'riftlight');
      riftlight.setMuted(true);
      riftlight.setVolume('music', 0.1);
      riftlight.dispose();
      const gems = new AudioManager(new EventTarget(), 'gem-rush');
      expect(gems.volume).toMatchObject({ master: 0.8, sfx: 1, music: 0.6, muted: false }); // its own: the defaults
      gems.setVolume('sfx', 0.3);
      gems.dispose();
      const again = new AudioManager(new EventTarget(), 'riftlight');
      expect(again.volume).toMatchObject({ music: 0.1, sfx: 1, muted: true }); // survives a reload, untouched by the other
      again.dispose();
      expect([...stored.keys()].sort()).toEqual(['pixel-engine:audio:gem-rush', 'pixel-engine:audio:riftlight']);
    });
  });

  it('takes the volumes every game once shared, once, and never writes that key', () => {
    const shared = JSON.stringify({ master: 0.4, sfx: 0.5, music: 0.2, muted: true });
    withStorage({ 'pixel-engine:audio': shared }, (stored, log) => {
      const first = new AudioManager(new EventTarget(), 'riftlight');
      expect(first.volume).toMatchObject({ master: 0.4, sfx: 0.5, music: 0.2, muted: true });
      expect(JSON.parse(stored.get('pixel-engine:audio:riftlight')!)).toMatchObject({ master: 0.4, muted: true }); // saved as its own at once
      first.setMuted(false);
      first.dispose();
      log.length = 0;
      const next = new AudioManager(new EventTarget(), 'riftlight');
      expect(next.volume).toMatchObject({ master: 0.4, muted: false }); // its own from now on
      next.resetVolumes();
      next.dispose();
      expect(log.filter((l) => l.endsWith(' pixel-engine:audio'))).toEqual([]); // not read again
      // another game starts from the shared ones too; the shared key itself is never written
      const other = new AudioManager(new EventTarget(), 'world');
      expect(other.volume).toMatchObject({ music: 0.2, muted: true });
      other.dispose();
      expect(stored.get('pixel-engine:audio')).toBe(shared);
      expect(log.some((l) => /^(set|remove) pixel-engine:audio$/.test(l))).toBe(false);
    });
  });

  it('keeps nothing without a key (a lab, a headless engine)', () => {
    withStorage({ 'pixel-engine:audio': JSON.stringify({ master: 0.1, sfx: 1, music: 1, muted: true }) }, (stored, log) => {
      const audio = new AudioManager(new EventTarget());
      expect([audio.key, audio.volume.muted]).toEqual([null, false]);
      audio.setMuted(true);
      audio.dispose();
      expect([log, stored.size]).toEqual([[], 1]);
    });
  });
});

describe('AudioManager buses: music, sfx and the controller’s speaker', () => {
  afterEach(() => vi.unstubAllGlobals());
  type Gain = FakeNode & { gain: FakeParam };
  type Bus = 'sfx' | 'music' | 'speaker';
  const wired = (audio: AudioManager) => audio as unknown as { master: Gain; buses: Record<Bus, Gain>; speakerOut: Gain | null };
  /** The bus a sound's chain reaches (source → gain → panner → bus). */
  const busOf = (audio: AudioManager, from: FakeNode): Bus | undefined => {
    const buses = Object.entries(wired(audio).buses) as [Bus, Gain][];
    for (let at: FakeNode | undefined = from; at; at = at.outs[0]) {
      const hit = buses.find(([, g]) => g === at);
      if (hit) return hit[0];
    }
    return undefined;
  };

  it('plays a sound on the bus it names: music from an audio file follows the music volume', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.made = [];
    const audio = new AudioManager(new EventTarget());
    audio.register('theme', { wave: 'triangle', freq: 220, sustain: 0.2 });
    audio.unlock();
    const ctx = FakeContext.made[0]!;
    expect(audio.play('theme', { bus: 'music' })).toBe(true);
    expect(busOf(audio, ctx.sources.at(-1)!)).toBe('music');
    audio.play('coin', { volume: 0.5, pan: 0.2 });
    expect(busOf(audio, ctx.sources.at(-1)!)).toBe('sfx');
    const loop = audio.loop('theme', { bus: 'music', volume: 0.4 });
    audio.update();
    expect(loop.bus).toBe('music');
    expect(busOf(audio, ctx.sources.at(-1)!)).toBe('music');
    expect(audio.loop('coin').bus).toBe('sfx');
    audio.dispose();
  });

  it('music from a file stops with the music (a level unloading, playMusic), and a sound does not', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.made = [];
    const audio = new AudioManager(new EventTarget());
    audio.register('theme', { wave: 'triangle', freq: 220, sustain: 120 });
    audio.unlock();
    const ctx = FakeContext.made[0]!;
    for (const stop of [() => audio.stopMusic(), () => audio.playMusic(null), () => audio.playMusic(PLAYGROUND_SONG)]) {
      audio.play('theme', { bus: 'music' });
      const theme = ctx.sources.at(-1)!;
      audio.play('coin');
      const coin = ctx.sources.at(-1)!;
      stop();
      expect([theme.stopped, coin.stopped]).toEqual([true, false]);
    }
    audio.dispose();
  });

  it('rests while the tab is hidden (a loop would hum on over a game that stands still), and plays on when it is back', async () => {
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.made = [];
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('document', page);
    const audio = new AudioManager(new EventTarget());
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const look = async (visibilityState: 'visible' | 'hidden') => {
      page.visibilityState = visibilityState;
      page.dispatchEvent(new Event('visibilitychange'));
      await settle();
      return FakeContext.made[0]?.state;
    };
    expect(await look('hidden'), 'before the first sound').toBeUndefined();
    await look('visible');
    audio.unlock();
    const hum = audio.loop('coin');
    expect(hum.sounding).toBe(true);
    expect([await look('hidden'), hum.sounding, audio.play('coin')]).toEqual(['suspended', false, false]);
    expect([await look('visible'), hum.sounding, audio.play('coin')]).toEqual(['running', true, true]);
    audio.dispose();
  });

  it('the buses play at the game’s own volumes × the player’s 52in1 ones; the master stays the game’s', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    const audio = new AudioManager(new EventTarget());
    audio.unlock();
    audio.setHubVolumes({ music: 0.5, effects: 0.25 });
    const { master, buses } = wired(audio);
    const own = audio.volume;
    expect(master.gain.value).toBe(own.master);
    expect(buses.music.gain.value).toBeCloseTo(own.music * 0.5);
    expect(buses.sfx.gain.value).toBeCloseTo(own.sfx * 0.25);
    expect(buses.speaker.gain.value).toBeCloseTo(own.sfx * 0.25);
    audio.setHubVolumes({ effects: 1 }); // the hub's change event
    expect(buses.sfx.gain.value).toBeCloseTo(own.sfx);
    expect(buses.music.gain.value).toBeCloseTo(own.music * 0.5);
    audio.dispose();
  });

  it('routes the speaker bus to the controller’s speaker once it opens, and back to the others without it', async () => {
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.made = [];
    const audio = new AudioManager(new EventTarget());
    const controller = new FakeNode();
    const opened: unknown[] = [];
    const open = async (c: AudioContext) => (opened.push(c), controller as unknown as AudioNode);
    audio.useSpeaker(open); // before the first input: opened once audio unlocks
    expect(opened).toEqual([]);
    audio.unlock();
    const ctx = FakeContext.made[0]!;
    const w = wired(audio);
    expect(opened).toEqual([ctx]);
    expect(w.buses.speaker.outs).toEqual([w.master]); // until it resolves: with the other sounds
    await Promise.resolve();
    expect(audio.speakerRouted).toBe(true);
    expect(w.buses.speaker.outs).toEqual([w.speakerOut]);
    expect(w.speakerOut!.outs).toEqual([controller]);
    expect(w.speakerOut!.gain.value).toBe(audio.volume.master); // past the master node: the master again
    audio.play('coin', { bus: 'speaker' });
    expect(busOf(audio, ctx.sources.at(-1)!)).toBe('speaker');
    audio.setMuted(true);
    expect(w.speakerOut!.gain.value).toBe(0);
    audio.setMuted(false);
    audio.useSpeaker(open); // the same: not opened again
    expect(opened).toHaveLength(1);
    audio.useSpeaker(null); // the player turned the speaker off
    expect(audio.speakerRouted).toBe(false);
    expect(w.buses.speaker.outs).toEqual([w.master]);
    audio.useSpeaker(async () => null); // no DualSense speaker after all
    await Promise.resolve();
    expect(audio.speakerRouted).toBe(false);
    expect(w.buses.speaker.outs).toEqual([w.master]);
    audio.dispose();
  });

  it('says while a sound plays from the controller’s speaker, and for a tail after it (the microphone beside it would hear it)', async () => {
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.made = [];
    const audio = new AudioManager(new EventTarget());
    const call: SoundDef = { wave: 'square', freq: 440, sustain: 0.5 };
    audio.register('call', call);
    audio.unlock();
    const ctx = FakeContext.made[0]!;
    const long = renderSound(call, ctx.sampleRate).length / ctx.sampleRate; // its buffer's seconds
    const tail = 0.3;
    const at = (t: number) => ((ctx.currentTime = t), [audio.speakerPlaying(), audio.speakerPlaying(tail)]);
    expect(audio.play('call', { bus: 'speaker' })).toBe(true);
    expect(at(0), 'the speaker bus with the other sounds: not the controller’s speaker').toEqual([false, false]);
    audio.useSpeaker(async () => new FakeNode() as unknown as AudioNode);
    await Promise.resolve();
    expect(audio.speakerRouted).toBe(true);
    expect(at(0), 'routed while it plays: the bus takes it to the controller’s speaker').toEqual([true, true]);
    audio.play('call', { volume: 1 });
    expect(at(10), 'an sfx').toEqual([false, false]);
    audio.play('call', { bus: 'speaker' });
    expect(at(10 + long - 0.01), 'while it plays').toEqual([true, true]);
    expect(at(10 + long + 0.01), 'ended: the tail').toEqual([false, true]);
    expect(at(10 + long + tail + 0.01), 'past the tail').toEqual([false, false]);
    const t0 = ctx.currentTime;
    audio.play('call', { bus: 'speaker', pitch: 12 }); // an octave up: twice as fast
    expect(at(t0 + long / 2 + 0.01)).toEqual([false, true]);
    audio.setMuted(true);
    audio.play('call', { bus: 'speaker' }); // muted: nothing plays
    expect(at(t0 + long / 2 + tail + 0.02), 'muted').toEqual([false, false]);
    audio.setMuted(false);
    // a loop on the speaker bus: while it plays, and the fade and tail after it stops
    const hum = audio.loop('call', { bus: 'speaker' });
    expect(at(100), 'a loop, however long').toEqual([true, true]);
    hum.stop();
    expect(at(100.05), 'its fade').toEqual([true, true]);
    expect(at(100.2), 'faded').toEqual([false, true]);
    expect(at(100.5)).toEqual([false, false]);
    audio.loop('call').stop();
    audio.loop('call');
    expect(at(101), 'an sfx loop').toEqual([false, false]);
    audio.play('call', { bus: 'speaker' });
    audio.useSpeaker(null); // the player turned the speaker off: with the other sounds again
    expect(at(101.01)).toEqual([false, false]);
    audio.dispose();
    expect(audio.speakerPlaying(tail), 'no context').toBe(false);
  });

  it('a speaker opener that throws, gives no promise or no node only leaves the speaker bus with the other sounds', async () => {
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.made = [];
    const audio = new AudioManager(new EventTarget());
    audio.useSpeaker(() => {
      throw new Error('the hub lost the controller');
    });
    audio.unlock();
    const ctx = FakeContext.made[0]!;
    expect(FakeContext.made, 'one context, kept').toHaveLength(1);
    expect(audio.context, 'audio still plays').toBe(ctx);
    const w = wired(audio);
    expect(w.buses.speaker.outs).toEqual([w.master]);
    expect(audio.play('coin', { bus: 'speaker' })).toBe(true);
    type Opener = (c: AudioContext) => Promise<AudioNode | null>;
    const settle = () => new Promise((r) => setTimeout(r, 0));
    for (const broken of [() => 'not a node, nor a promise', async () => ({ notANode: true })]) {
      audio.useSpeaker(broken as unknown as Opener);
      await settle();
      expect(audio.context).toBe(ctx);
      expect(audio.speakerRouted).toBe(false);
      expect(w.buses.speaker.outs).toEqual([w.master]);
    }
    const controller = new FakeNode();
    audio.useSpeaker((() => controller) as unknown as Opener); // a node without a promise works
    await settle();
    expect(audio.speakerRouted).toBe(true);
    expect(w.buses.speaker.outs).toEqual([w.speakerOut]);
    expect(w.speakerOut!.outs).toEqual([controller]);
    audio.dispose();
  });
});
