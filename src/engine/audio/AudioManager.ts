import { didYouMean, warnOnce } from '../names';
import { pow } from '../math';
import { noteSound, parseSong, type ParsedSong, type Song } from './music';
import { SFX } from './sfx';
import { renderSound, type SoundDef } from './synth';

export type VolumeChannel = 'master' | 'sfx' | 'music';

/**
 * Where a sound plays: `sfx` (default: every sound but music, voices included), `music` (songs, and
 * music played from audio files), `speaker` (the controller's speaker while 52in1 opens it for the
 * game, `ctx.dualsense`; with the other sounds otherwise). `speaker` plays at the sfx volume.
 */
export type AudioBus = 'sfx' | 'music' | 'speaker';

/** The player's 52in1 volumes (`AIHubSettings` music and effects), each 0..1: 1 outside the hub. */
export interface HubVolumes {
  music: number;
  effects: number;
}

/** The gains the AudioManager's nodes play at (`AudioManager.levels`), kept headless too. */
export interface AudioLevels {
  /** The game's own master volume, 0 while muted (the hub's master the hub applies itself). */
  readonly master: number;
  /** The game's own sfx volume × the hub's effects (the `speaker` bus plays at this too). */
  readonly sfx: number;
  /** The game's own music volume × the hub's music. */
  readonly music: number;
}

export interface AudioSettings {
  master: number;
  sfx: number;
  music: number;
  muted: boolean;
}

export interface PlayOptions {
  /** 0..1 multiplier on the sound's own volume. */
  volume?: number;
  /** Pitch shift in semitones (playback rate), e.g. a rising combo. */
  pitch?: number;
  /** Stereo position -1 (left) .. 1 (right). */
  pan?: number;
  /** Which bus it plays on (default `sfx`); music from an audio file plays on `music`. */
  bus?: AudioBus;
}

/** One sound the game asked for (`AudioManager.heard`). */
export interface HeardSound {
  /** Its name (`custom`: a SoundDef played directly; a song's own). */
  readonly name: string;
  readonly kind: 'sound' | 'loop' | 'music';
  /** How many times it was asked for. */
  readonly times: number;
  /**
   * The loudest it left the game, 0..1 of full scale: its samples' peak × the loudest volume asked for
   * it × its bus and master volume. Null for an audio file not decoded yet (before the first input).
   */
  readonly peak: number | null;
}

/** A sound, loop or song the game asked for: how often, and the loudest volume. */
interface Asked {
  readonly name: string;
  readonly kind: HeardSound['kind'];
  sound: string | SoundDef | Song;
  bus: AudioBus;
  times: number;
  volume: number;
}
const louder = (asked: Asked, volume: number): void => void (asked.volume = Math.max(asked.volume, volume));

export interface VoiceSettings {
  /** 0..1 (default 1). */
  volume?: number;
  /** Stereo position -1 (left) .. 1 (right). */
  pan?: number;
  /** 0 (clear) .. 1 (behind a thick wall, under water): a low-pass filter closing down. */
  muffle?: number;
  /** Pitch shift in semitones. */
  pitch?: number;
}

/** A looping sound steered while it plays (`AudioManager.loop`): a hum, a fire, a waterfall. */
export interface Voice {
  readonly name: string;
  /** The bus it plays on (`AudioManager.loop`'s `bus`; fixed while it plays). */
  readonly bus: AudioBus;
  /** The values last set (kept headless too, so games and tests can read them). */
  readonly settings: Readonly<Required<VoiceSettings>>;
  /** Really sounding: Web Audio running and the loop started. */
  readonly sounding: boolean;
  readonly stopped: boolean;
  /** Change any of its settings; they glide over a few hundredths of a second (no clicks). */
  set(s: VoiceSettings): void;
  stop(): void;
}

/** Low-pass cutoff (Hz) for a muffle of 0..1: wide open to a dull thud. */
export const muffleCutoff = (muffle: number): number => 20000 * pow(400 / 20000, Math.max(0, Math.min(1, muffle)));

/**
 * Where a game's volumes and mute are saved: `pixel-engine:audio:<key>`, the game's settings key
 * (`EngineOptions.settings.key`, the same as `pixel-engine:settings:<key>`), so each game on a shared
 * origin (52in1's games all share one) keeps its own.
 */
export const audioStorageKey = (key: string): string => `pixel-engine:audio:${key}`;
/** The one key every game once shared: read once, by a game with none of its own yet; never written. */
const SHARED_KEY = 'pixel-engine:audio';
const DEFAULTS: AudioSettings = { master: 0.8, sfx: 1, music: 0.6, muted: false };
const LOOKAHEAD = 0.25; // seconds of music scheduled ahead of the audio clock
/** Seconds a stopped loop fades out over before its source stops (no click). */
const LOOP_FADE_S = 0.08;
// Events that count as a user activation somewhere (iOS Safari: touchend / click, not
// pointerdown on touch). Listeners stay until the context actually runs.
const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'touchend', 'click', 'keydown'] as const;

/**
 * Shows the page which AudioContext is the game's, before anything resumes it: a silent
 * ConstantSourceNode (connected to nothing) started and stopped at once. 52in1's companion (the
 * hub's first script in a game's page: docs/engine/hub-settings.md *The player's settings*) knows a game's
 * context by a source started in it, and holds it while the hub's cards are up (a game night's
 * round loads under them, `?aihub=1`) until play starts. It hears every source's `start` (an
 * AudioBufferSourceNode's own too, since 52in1 `a6139e95`; before, only
 * `AudioScheduledSourceNode`'s, and the music played on under the cards); this makes the context
 * known before a sound plays. A browser without it: nothing to say.
 */
function announce(ctx: AudioContext): void {
  try {
    const source = ctx.createConstantSource();
    source.start();
    source.stop();
  } catch {
    /* no ConstantSourceNode */
  }
}

/**
 * Web Audio for games: procedural retro sound effects (`SFX`, data), a small chiptune
 * sequencer (`Song`, data), optional audio files, and master / sfx / music volume + mute
 * saved per game in localStorage (`audioStorageKey`). Available as `ctx.audio`.
 *
 * Browsers only allow sound after a user gesture, so the AudioContext is created on the
 * first key / pointer / touch input. Before that, and wherever Web Audio does not exist
 * (headless tests, old browsers), every call is a silent no-op that still records what
 * was played in `log`, so games behave identically and tests can assert on sounds.
 */
export class AudioManager {
  /** Sound registry: the built-in SFX plus anything registered or loaded. */
  readonly sounds = new Map<string, SoundDef>(Object.entries(SFX) as [string, SoundDef][]);
  /** The most recent plays (name and game-independent wall time), newest last; tooling/tests. */
  readonly log: { name: string; at: number }[] = [];
  /** How many times each sound was requested. */
  readonly counts: Record<string, number> = {};
  /** What was asked for, by kind and name (`heard`). */
  private readonly asked = new Map<string, Asked>();
  context: AudioContext | null = null;
  private master: GainNode | null = null;
  private buses: Partial<Record<AudioBus, GainNode>> = {};
  /** The speaker bus's way to the controller's speaker: the master volume, then the hub's node. */
  private speakerOut: GainNode | null = null;
  private speakerNode: AudioNode | null = null;
  private speakerOpen: ((context: AudioContext) => Promise<AudioNode | null>) | null = null;
  private speakerToken = 0;
  /** When the sounds played on the `speaker` bus so far end, a stopped loop's fade too (the AudioContext's clock). */
  private speakerUntil = 0;
  private readonly settings: AudioSettings;
  private readonly hub: HubVolumes = { music: 1, effects: 1 };
  private readonly buffers = new WeakMap<SoundDef, AudioBuffer>();
  private readonly files = new Map<string, AudioBuffer>();
  private readonly pendingFiles = new Map<string, ArrayBuffer>();
  private unlockListeners: AbortController | null = null;
  private readonly lifetime = new AbortController();
  private song: { def: Song; parsed: ParsedSong; start: number; nextStep: number; cache: Map<string, AudioBuffer> } | null = null;
  private songName: string | null = null;
  private readonly musicSources = new Set<AudioBufferSourceNode>();
  private readonly voices = new Set<LoopVoice>();
  /** Files being fetched or decoded (a loop waiting for one is not missing its sound). */
  private readonly loading = new Set<string>();
  private disposed = false;

  /**
   * `target`: where the unlocking input is heard (the window; null: nowhere, headless). `key`: the
   * game's settings key, which its volumes are saved under (`audioStorageKey`); null keeps them for
   * this session only. A game with no volumes of its own yet takes those every game once shared
   * (`pixel-engine:audio`), once: they are saved under its own key at once, and the shared key is
   * never written.
   */
  constructor(
    target: EventTarget | null = typeof window !== 'undefined' ? window : null,
    readonly key: string | null = null,
  ) {
    const own = key === null ? null : readSettings(audioStorageKey(key));
    const shared = key !== null && own === null ? readSettings(SHARED_KEY) : null;
    this.settings = { ...DEFAULTS, ...(own ?? shared ?? {}) };
    if (shared) this.save();
    if (!AudioManager.supported || !target) return;
    this.target = target;
    this.armUnlock();
    // Leaving the tab rests the sound with the game. Coming back (iOS also suspends / 'interrupts'
    // audio on calls and backgrounding): try to resume; if the browser wants a gesture, the
    // listeners wait for it.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => (AudioManager.hidden ? this.rest() : this.resume()), { signal: this.lifetime.signal });
    }
  }

  private static get hidden(): boolean {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  /** The tab is hidden, so no frame runs: a loop nobody steers would hum on over the game standing still. */
  private rest(): void {
    this.context?.suspend().catch(() => {}); // closed meanwhile
  }

  /** Web Audio exists in this environment. */
  static get supported(): boolean {
    return typeof globalThis.AudioContext === 'function';
  }

  /** True once the AudioContext is running (after the first user input). */
  get unlocked(): boolean {
    return this.context !== null && this.context.state === 'running';
  }

  /** Current volumes and mute (persisted). */
  get volume(): Readonly<AudioSettings> {
    return this.settings;
  }

  get muted(): boolean {
    return this.settings.muted;
  }

  /** Name of the playing song ('' when none). */
  get playing(): string {
    return this.song ? (this.songName ?? 'song') : '';
  }

  /**
   * Create / resume the AudioContext. Called automatically on the first user input; call
   * it yourself from a click handler if you start sound from your own UI.
   */
  unlock(): void {
    if (this.disposed || !AudioManager.supported) return;
    try {
      if (!this.context) {
        const ctx = new AudioContext();
        this.context = ctx;
        announce(ctx);
        this.master = ctx.createGain();
        this.master.connect(ctx.destination);
        for (const bus of ['sfx', 'music', 'speaker'] as const) {
          const g = ctx.createGain();
          g.connect(this.master);
          this.buses[bus] = g;
        }
        this.applyVolumes();
        if (this.speakerOpen) this.routeSpeaker();
        for (const [name, data] of this.pendingFiles) void this.decode(name, data);
        this.pendingFiles.clear();
      }
      this.resume();
    } catch {
      void this.context?.close().catch(() => {});
      this.context = null; // no audio device: stay silent
    }
  }

  private target: EventTarget | null = null;

  /** Listen for the next user input (until the context is running). */
  private armUnlock(): void {
    if (this.unlockListeners || this.disposed || !this.target) return;
    const ac = (this.unlockListeners = new AbortController());
    for (const type of UNLOCK_EVENTS) this.target.addEventListener(type, () => this.unlock(), { capture: true, signal: ac.signal });
  }

  private disarmUnlock(): void {
    this.unlockListeners?.abort();
    this.unlockListeners = null;
  }

  /** Resume a suspended / interrupted context; stop listening for input once it runs. */
  private resume(): void {
    const ctx = this.context;
    if (!ctx || this.disposed) return;
    if (!ctx.onstatechange) {
      // iOS 'interrupted', or a browser suspending audio: wait for the next gesture again.
      ctx.onstatechange = () => {
        if (ctx.state !== 'running') this.armUnlock();
        else if (AudioManager.hidden) this.rest(); // someone else gave it back (52in1's companion lifts its hush) while nobody looks
        else this.disarmUnlock();
      };
    }
    if (ctx.state === 'running') return this.disarmUnlock();
    this.armUnlock();
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') this.disarmUnlock();
      })
      .catch(() => {}); // not allowed without a gesture: the listeners stay armed
  }

  /** Add or replace a sound effect (data, see SoundDef). */
  register(name: string, def: SoundDef): void {
    this.sounds.set(name, def);
  }

  /**
   * Play a sound effect by name (built-in SFX, `register`ed or `load`ed) or directly from a
   * SoundDef. Returns false when nothing could be heard (locked, muted, no Web Audio, no such sound:
   * a name nothing has is warned about once, and not counted).
   */
  play(sound: string | SoundDef, options: PlayOptions = {}): boolean {
    const name = typeof sound === 'string' ? sound : 'custom';
    if (typeof sound === 'string' && !this.knows(sound)) {
      this.missing('play', sound);
      return false; // nor counted: a test that asks whether it played should hear no
    }
    this.counts[name] = (this.counts[name] ?? 0) + 1;
    this.log.push({ name, at: typeof performance !== 'undefined' ? performance.now() : 0 }); // real time: when it was asked for (a tooling log)
    if (this.log.length > 64) this.log.shift();
    louder(this.ask('sound', name, sound, options.bus ?? 'sfx'), options.volume ?? 1);
    const ctx = this.context;
    const bus = this.buses[options.bus ?? 'sfx'];
    if (!ctx || !bus || this.settings.muted || ctx.state !== 'running') return false;
    let buffer: AudioBuffer | undefined;
    if (typeof sound === 'string') {
      buffer = this.files.get(sound);
      const def = this.sounds.get(sound);
      if (!buffer && def) buffer = this.bufferFor(def);
    } else buffer = this.bufferFor(sound);
    if (!buffer) return false;
    const src = this.start(buffer, bus, ctx.currentTime, options);
    if (options.bus === 'music') this.isMusic(src);
    // how long it sounds (its pitch plays it faster or slower): `speakerPlaying`
    if (options.bus === 'speaker') this.speakerUntil = Math.max(this.speakerUntil, ctx.currentTime + buffer.length / ctx.sampleRate / pow(2, (options.pitch ?? 0) / 12));
    return true;
  }

  /**
   * Start a sound looping, as a voice you steer while it plays (volume, pan, muffle, pitch:
   * with `spatialize` it sits at a place in the world). Before the first user input, or with
   * no Web Audio, the voice keeps its settings silently and starts once audio unlocks.
   * Stop it when you are done (a level's `dispose`). `bus` (default `sfx`): a music file looping
   * plays on `music`.
   */
  loop(sound: string | SoundDef, settings: VoiceSettings & { bus?: AudioBus } = {}): Voice {
    const name = typeof sound === 'string' ? sound : 'custom';
    const bus = settings.bus ?? 'sfx';
    const voice = new LoopVoice(name, sound, this, settings, bus, this.ask('loop', name, sound, bus));
    this.voices.add(voice);
    this.startVoice(voice);
    return voice;
  }

  /** One more ask for a sound, a loop or a song: its entry, whose volume the caller raises. */
  private ask(kind: HeardSound['kind'], name: string, sound: Asked['sound'], bus: AudioBus): Asked {
    const key = `${kind} ${name}`;
    let entry = this.asked.get(key);
    if (!entry) this.asked.set(key, (entry = { kind, name, sound, bus, times: 0, volume: 0 }));
    Object.assign(entry, { sound, bus });
    entry.times++;
    return entry;
  }

  /**
   * Every sound, loop and song asked for so far and the loudest each left the game (`HeardSound.peak`),
   * worked out from its data: no Web Audio and no ears needed, headless too. Muted counts as not muted.
   */
  heard(): HeardSound[] {
    const { master } = this.settings;
    const { sfx, music } = this.levels;
    return [...this.asked.values()].map(({ kind, name, sound, bus, times, volume }) => {
      const peak = this.peakOf(sound);
      return { name, kind, times, peak: peak === null ? null : peak * volume * master * (bus === 'music' ? music : sfx) };
    });
  }

  /** The loudest sample of a sound as made (a song's loudest track, by its longest note); null for a file with no samples yet. */
  private peakOf(sound: Asked['sound']): number | null {
    const loudest = (samples: Float32Array) => samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    if (typeof sound === 'string') {
      const file = this.files.get(sound);
      if (file) return Math.max(...Array.from({ length: file.numberOfChannels }, (_, i) => loudest(file.getChannelData(i))));
      const def = this.sounds.get(sound);
      return def ? loudest(renderSound(def)) : null;
    }
    if (!('tracks' in sound)) return loudest(renderSound(sound));
    const { notes, stepTime } = parseSong(sound);
    return Object.entries(sound.tracks).reduce((m, [track, instrument]) => {
      const note = notes.filter((n) => n.track === track).sort((a, b) => b.steps - a.steps)[0];
      return note ? Math.max(m, loudest(renderSound(noteSound(instrument, note.freq, note.steps * stepTime)))) : m;
    }, 0);
  }

  /** Voices playing or waiting to (tooling and tests). */
  get loops(): readonly Voice[] {
    return [...this.voices];
  }

  /** Stop every looping voice (the engine does this when a level unloads). */
  stopLoops(): void {
    for (const v of [...this.voices]) v.stop();
  }

  /** @internal Wire a voice to Web Audio if it can sound now. */
  startVoice(voice: LoopVoice): void {
    const ctx = this.context;
    const bus = this.buses[voice.bus];
    if (voice.nodes || voice.stopped || !ctx || !bus || ctx.state !== 'running') return;
    const buffer = typeof voice.sound === 'string' ? (this.files.get(voice.sound) ?? (this.sounds.get(voice.sound) ? this.bufferFor(this.sounds.get(voice.sound)!) : undefined)) : this.bufferFor(voice.sound);
    if (!buffer) {
      if (typeof voice.sound === 'string' && !this.knows(voice.sound)) this.missing('loop', voice.sound);
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const gain = ctx.createGain();
    src.connect(filter).connect(gain);
    let out: AudioNode = gain;
    const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    if (panner) out = out.connect(panner);
    out.connect(bus);
    voice.nodes = { src, filter, gain, panner };
    voice.apply(ctx, true);
    src.start();
  }

  /** Whether a sound has this name, or a file on its way does. */
  private knows(name: string): boolean {
    return this.sounds.has(name) || this.files.has(name) || this.loading.has(name) || this.pendingFiles.has(name);
  }

  private missing(what: 'play' | 'loop', name: string): void {
    warnOnce(`[audio] ${what}: no sound named "${name}"${didYouMean(name, [...this.sounds.keys(), ...this.files.keys()])}: register() or load() it${what === 'loop' ? ', and it starts then' : ' first'}`);
  }

  /** @internal A voice stopped (its nodes still set while it fades). */
  forgetVoice(voice: LoopVoice): void {
    this.voices.delete(voice);
    if (voice.bus === 'speaker' && voice.nodes && this.context) this.speakerUntil = Math.max(this.speakerUntil, this.context.currentTime + LOOP_FADE_S);
  }

  /** @internal */
  get running(): boolean {
    return this.context !== null && this.context.state === 'running';
  }

  /**
   * Load an audio file (wav/ogg/mp3…) under `name`; `play(name)` then plays it. Works
   * before the first user input too: the file is decoded once audio unlocks.
   */
  async load(name: string, url: string): Promise<void> {
    this.loading.add(name);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`audio: ${url} → HTTP ${res.status}`);
      const data = await res.arrayBuffer();
      if (this.context) await this.decode(name, data);
      else this.pendingFiles.set(name, data); // decoded at unlock (still loading till then)
    } catch (e) {
      this.loading.delete(name);
      throw e;
    }
  }

  /** Start a song (looping by default), replacing the current one. `null` stops music. */
  playMusic(song: Song | null, name = 'song'): void {
    this.stopMusic();
    if (!song) return;
    this.song = { def: song, parsed: parseSong(song), start: -1, nextStep: 0, cache: new Map() };
    this.songName = name;
    louder(this.ask('music', name, song, 'music'), 1);
  }

  /** Stop the song, and any music playing from a file (`play('theme', { bus: 'music' })`). */
  stopMusic(): void {
    for (const s of this.musicSources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.musicSources.clear();
    this.song = null;
    this.songName = null;
  }

  /**
   * Volume changes are written to storage. The engine turns this off while a replay plays: the
   * recording sets the volumes it set, nothing is written, and the player's come back after.
   */
  persist = true;

  setVolume(channel: VolumeChannel, value: number): void {
    this.settings[channel] = Math.min(1, Math.max(0, value));
    this.applyVolumes();
    this.save();
  }

  setMuted(muted: boolean): void {
    this.settings.muted = muted;
    this.applyVolumes();
    this.save();
  }

  /** The volumes to storage, under the game's own key (none: nowhere), unless `persist` is off. */
  private save(): void {
    if (this.persist && this.key !== null) writeSettings(audioStorageKey(this.key), this.settings);
  }

  toggleMute(): boolean {
    this.setMuted(!this.settings.muted);
    return this.settings.muted;
  }

  /**
   * The player's 52in1 volumes (the engine sets them from `AIHubSettings` and again on its
   * `change`): the music bus plays at the game's music volume × `music`, every other sound at its
   * sfx volume × `effects`. Never stored, never recorded, and no master volume: the hub applies its
   * master itself.
   */
  setHubVolumes(v: Partial<HubVolumes>): void {
    const unit = (n: number | undefined, d: number) => (n === undefined || !Number.isFinite(n) ? d : Math.min(1, Math.max(0, n)));
    this.hub.music = unit(v.music, this.hub.music);
    this.hub.effects = unit(v.effects, this.hub.effects);
    this.applyVolumes();
  }

  /** The player's 52in1 volumes in use (1 and 1 outside the hub). */
  get hubVolumes(): Readonly<HubVolumes> {
    return { ...this.hub };
  }

  /** The gains the buses play at: the game's own volumes × the player's 52in1 ones (headless too). */
  get levels(): AudioLevels {
    const s = this.settings;
    return { master: s.muted ? 0 : s.master, sfx: s.sfx * this.hub.effects, music: s.music * this.hub.music };
  }

  /**
   * Where the `speaker` bus can reach the controller's speaker: `open` gives a node in the
   * AudioContext that plays from it, or null (the engine passes `ctx.dualsense.openSpeaker` while
   * the player allows it). With none, or until it resolves, the bus plays with the other sounds.
   */
  useSpeaker(open: ((context: AudioContext) => Promise<AudioNode | null>) | null): void {
    if (open === this.speakerOpen) return;
    this.speakerOpen = open;
    this.routeSpeaker();
  }

  /** The `speaker` bus plays from the controller's speaker now (else with the other sounds). */
  get speakerRouted(): boolean {
    return this.speakerNode !== null;
  }

  /**
   * A sound plays from the controller's speaker now (the `speaker` bus routed there,
   * `speakerRouted`: a sound played on it, a loop on it), or ended less than `tail` seconds ago, by
   * the AudioContext's clock. A DualSense's microphone sits beside its speaker: the engine's
   * microphone counts no shout then (`SHOUT.echoS`). False while the bus plays with the other
   * sounds, and with no Web Audio.
   */
  speakerPlaying(tail = 0): boolean {
    const ctx = this.context;
    if (!ctx || !this.speakerNode) return false;
    for (const v of this.voices) if (v.bus === 'speaker' && v.nodes) return true;
    return ctx.currentTime < this.speakerUntil + tail;
  }

  /** The default volumes, sound on (the settings panel's Reset). */
  resetVolumes(): void {
    Object.assign(this.settings, DEFAULTS);
    this.applyVolumes();
    this.save();
  }

  /** Engine: once per rendered frame. Schedules the next notes of the song. */
  update(): void {
    for (const v of this.voices) if (!v.nodes) this.startVoice(v);
    const ctx = this.context;
    const song = this.song;
    const bus = this.buses.music;
    if (!ctx || !song || !bus || ctx.state !== 'running') return;
    const { parsed } = song;
    if (parsed.length === 0) return;
    const now = ctx.currentTime;
    if (song.start < 0 || song.start + song.nextStep * parsed.stepTime < now - 0.1) {
      // First call, or the tab was hidden and we fell behind: restart the clock at "now".
      song.start = now + 0.05 - song.nextStep * parsed.stepTime;
    }
    const total = parsed.length;
    while (song.start + song.nextStep * parsed.stepTime < now + LOOKAHEAD) {
      const step = song.nextStep;
      const inSong = step % total;
      if (step >= total && song.def.loop === false) {
        this.song = null;
        return;
      }
      const when = song.start + step * parsed.stepTime;
      for (const n of parsed.notes) {
        if (n.step !== inSong) continue;
        const key = `${n.track}|${n.freq}|${n.steps}`;
        let buffer = song.cache.get(key);
        if (!buffer) {
          const def = noteSound(song.def.tracks[n.track]!, n.freq, n.steps * parsed.stepTime);
          buffer = this.toBuffer(def);
          song.cache.set(key, buffer);
        }
        this.isMusic(this.start(buffer, bus, when, {}));
      }
      song.nextStep++;
    }
  }

  /** Stop everything and close the AudioContext. */
  dispose(): void {
    this.disposed = true;
    this.disarmUnlock();
    this.lifetime.abort();
    this.stopMusic();
    this.stopLoops();
    this.speakerToken++;
    void this.context?.close().catch(() => {});
    this.context = null;
    this.master = null;
    this.buses = {};
    this.speakerOut = null;
    this.speakerNode = null;
  }

  /** Open the controller's speaker for the `speaker` bus (when there is a context), else fall back. */
  private routeSpeaker(): void {
    const token = ++this.speakerToken;
    this.connectSpeaker(null);
    const ctx = this.context;
    const open = this.speakerOpen;
    if (!ctx || !open || this.disposed) return;
    // no speaker, or an opener that throws or gives no promise or no node: the bus plays with the
    // other sounds (never in unlock()'s way)
    let opening: Promise<AudioNode | null>;
    try {
      opening = Promise.resolve(open(ctx));
    } catch {
      return;
    }
    opening.then(
      (node) => {
        if (token === this.speakerToken && this.context === ctx && node) this.connectSpeaker(node);
      },
      () => {},
    );
  }

  private connectSpeaker(node: AudioNode | null): void {
    const ctx = this.context;
    const bus = this.buses.speaker;
    if (!ctx || !bus || !this.master || node === this.speakerNode) return;
    bus.disconnect();
    this.speakerOut?.disconnect();
    this.speakerNode = null;
    if (node) {
      try {
        this.speakerOut ??= ctx.createGain();
        this.speakerOut.connect(node);
        bus.connect(this.speakerOut);
        this.speakerNode = node;
      } catch {
        this.speakerOut?.disconnect(); // not a node this context reaches: with the other sounds
      }
    }
    if (!this.speakerNode) bus.connect(this.master);
    this.applyVolumes();
  }

  private start(buffer: AudioBuffer, bus: GainNode, when: number, o: PlayOptions): AudioBufferSourceNode {
    const ctx = this.context!;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (o.pitch) src.playbackRate.value = pow(2, o.pitch / 12);
    let node: AudioNode = src;
    if (o.volume !== undefined && o.volume !== 1) {
      const g = ctx.createGain();
      g.gain.value = Math.max(0, o.volume);
      node.connect(g);
      node = g;
    }
    if (o.pan && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      node.connect(p);
      node = p;
    }
    node.connect(bus);
    src.start(when);
    return src;
  }

  /** `src` stops with the music (`stopMusic`), until it ends by itself. */
  private isMusic(src: AudioBufferSourceNode): void {
    this.musicSources.add(src);
    src.onended = () => this.musicSources.delete(src);
  }

  private bufferFor(def: SoundDef): AudioBuffer {
    let buffer = this.buffers.get(def);
    if (!buffer) {
      buffer = this.toBuffer(def);
      this.buffers.set(def, buffer);
    }
    return buffer;
  }

  private toBuffer(def: SoundDef): AudioBuffer {
    const ctx = this.context!;
    const samples = renderSound(def, ctx.sampleRate);
    const buffer = ctx.createBuffer(1, Math.max(1, samples.length), ctx.sampleRate);
    buffer.copyToChannel(samples, 0);
    return buffer;
  }

  private async decode(name: string, data: ArrayBuffer): Promise<void> {
    if (!this.context) return;
    try {
      this.files.set(name, await this.context.decodeAudioData(data));
    } finally {
      this.loading.delete(name);
    }
  }

  private applyVolumes(): void {
    const l = this.levels;
    if (this.master) this.master.gain.value = l.master;
    if (this.speakerOut) this.speakerOut.gain.value = l.master; // the controller's speaker is past the master node
    if (this.buses.sfx) this.buses.sfx.gain.value = l.sfx;
    if (this.buses.speaker) this.buses.speaker.gain.value = l.sfx;
    if (this.buses.music) this.buses.music.gain.value = l.music;
  }
}

class LoopVoice implements Voice {
  readonly settings: Required<VoiceSettings> = { volume: 1, pan: 0, muffle: 0, pitch: 0 };
  stopped = false;
  nodes: { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; panner: StereoPannerNode | null } | null = null;

  constructor(
    readonly name: string,
    readonly sound: string | SoundDef,
    private readonly manager: AudioManager,
    settings: VoiceSettings,
    readonly bus: AudioBus,
    private readonly asked: Asked,
  ) {
    this.assign(settings);
  }

  get sounding(): boolean {
    return this.nodes !== null && !this.stopped && this.manager.running;
  }

  set(s: VoiceSettings): void {
    if (this.stopped) return;
    this.assign(s);
    const ctx = this.manager.context;
    if (this.nodes && ctx) this.apply(ctx, false);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.manager.forgetVoice(this);
    const n = this.nodes;
    const ctx = this.manager.context;
    this.nodes = null;
    if (!n) return;
    // a quick fade (no click), then the whole chain off the bus
    n.src.onended = () => {
      for (const node of [n.src, n.filter, n.gain, n.panner]) node?.disconnect();
    };
    try {
      const t = ctx?.currentTime ?? 0;
      n.gain.gain.setTargetAtTime(0, t, 0.015);
      n.src.stop(t + LOOP_FADE_S);
    } catch {
      n.src.onended(new Event('ended')); // already stopped, or the context is gone
    }
  }

  private assign(s: VoiceSettings): void {
    const c = (v: number | undefined, lo: number, hi: number, d: number) => (v === undefined || !Number.isFinite(v) ? d : Math.max(lo, Math.min(hi, v)));
    const o = this.settings;
    o.volume = c(s.volume, 0, 1, o.volume);
    o.pan = c(s.pan, -1, 1, o.pan);
    o.muffle = c(s.muffle, 0, 1, o.muffle);
    o.pitch = c(s.pitch, -48, 48, o.pitch);
    louder(this.asked, o.volume);
  }

  /** Push the settings to the nodes: at once when starting, gliding after. */
  apply(ctx: AudioContext, now: boolean): void {
    const n = this.nodes;
    if (!n) return;
    const t = ctx.currentTime;
    const go = (p: AudioParam, v: number) => (now ? (p.value = v) : p.setTargetAtTime(v, t, 0.03));
    go(n.gain.gain, this.settings.volume);
    go(n.filter.frequency, muffleCutoff(this.settings.muffle));
    go(n.src.playbackRate, pow(2, this.settings.pitch / 12));
    if (n.panner) go(n.panner.pan, this.settings.pan);
  }
}

/** The volumes saved under `key`: null when there are none (or storage is blocked or holds junk). */
function readSettings(key: string): Partial<AudioSettings> | null {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<AudioSettings>;
    const out: Partial<AudioSettings> = {};
    for (const k of ['master', 'sfx', 'music'] as const) if (typeof v[k] === 'number' && v[k] >= 0 && v[k] <= 1) out[k] = v[k];
    if (typeof v.muted === 'boolean') out.muted = v.muted;
    return Object.keys(out).length ? out : null;
  } catch {
    return null; // storage blocked (privacy mode, sandboxed iframe) or corrupt
  }
}

function writeSettings(key: string, s: AudioSettings): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(s));
  } catch {
    /* storage blocked: settings last for this session only */
  }
}
