/**
 * Every menu in the shell, as widget data (ui/menu.ts): title, pause, difficulty (its presets
 * and sliders), settings and their controller and engine pages, save slots, dev tools and
 * the rift keeper's depth list.
 * They talk to the game through `MenuHost`, which `Riftlight` implements.
 */
import { FPS_OPTIONS, languageName, LOOK_PRESETS, MOTION_SENSITIVITY, PAD_GLYPHS, PIXEL_SIZES, VOICE_SENSITIVITY, type AudioManager, type Engine, type QualityLevel } from '../../engine';
import { RESOLUTIONS, sameArt } from '../../engine/framing';
import type { DifficultyTuning } from '../core/types';
import {
  DIFFICULTY_KEYS,
  DIFFICULTY_PRESETS,
  type DifficultyPreset,
  difficultyLineId,
  multiplierToSlider,
  NORMAL,
  nudge,
  presetOf,
  sliderToMultiplier,
} from '../game/difficulty';
import type { DevFlags } from '../game/ports';
import { formatTime } from '../game/progress';
import { lootFilterOptions } from '../loot/names';
import type { SavesView } from '../game/save';
import { DEFAULT_SETTINGS, type Settings } from '../game/settings';
import { SHOUT_SKILL } from '../game/controls';
import { lang, t } from '../lang';
import { skillName } from '../lang/skills';
import { lookName } from './lookStudio';
import { Menu, type Widget } from './menu';

export interface MenuHost {
  /** The save slots as the game knows them (`SavesView`): menus read these, never storage, so they replay. */
  readonly saves: SavesView;
  readonly settings: Settings;
  readonly dev: DevFlags;
  readonly audio: AudioManager;
  /** The engine's own player settings (pixel art, pixel size, frame rate, debug info: `engine.settings`, saved by the engine) and what they show. */
  readonly engine: Pick<Engine, 'settings' | 'renderer' | 'maxFps' | 'debugShown' | 'input' | 'hubSettings' | 'motionOn' | 'voiceOn' | 'controls'>;
  slot: number;
  screen: string;
  difficulty(): DifficultyTuning;
  setDifficulty(t: DifficultyTuning): void;
  applySettings(): void;
  /** Start or load a run (the save it reads and a new run's seed are recorded: `Riftlight.play`). */
  play(choice: { readonly kind: 'new' | 'load' | 'continue'; readonly slot?: number }): void;
  resume(): void;
  saveAndQuit(): void;
  openMenu(menu: Menu, modal?: boolean): void;
  closeMenu(id?: string): void;
  exportSlot(slot: number): void;
  importSlot(slot: number): void;
  deleteSlot(slot: number): void;
  depths(): { depth: number; title: string; best?: number; next: boolean }[];
  enterDepth(depth: number): void;
  devGive(what: 'xp' | 'gold' | 'item' | 'level'): void;
  devKillAll(): void;
  devSpawn(): void;
  devTeleport(depth: number): void;
  setTimeOfDay(t: number): void;
  timeOfDay(): number;
  sound(s: 'click' | 'move'): void;
  /** Open a game view on top of the menu (pause → inventory, skills, tree, character, codex: touch and pad players have no hotkeys). */
  openPanel(id: 'inventory' | 'skills' | 'tree' | 'character' | 'codex'): unknown;
  /** The developer tools are on (the dev server or `?debug=1`): the pause menu shows Dev. */
  readonly devTools?: boolean;
  /**
   * The page has touch controls (a phone, a tablet: recorded with the recording's art density):
   * Settings shows a finger's assists. Optional: a host without it has none.
   */
  readonly touchControls?: boolean;
  /** What the pause menu has to say under its entries (player 1's controller is gone), or null. Optional. */
  notice?(): string | null;
  /** The controls of the device in use (ui/controlsPage.ts): optional, so other hosts can leave it out. */
  controlsPage?(): void;
  /** Out of the level and home, what was found kept; null outside a level: no entry then. Optional. */
  homeward?(): (() => void) | null;
  /** Photo mode (the showcase): optional, so other hosts can leave it out. */
  photoMode?(): void;
  /** The look studio (filters per layer): optional, so other hosts can leave it out. */
  lookStudio?(): void;
  /** Open the Trials board (trials/board.ts): optional, so other hosts can leave it out. */
  trials?(): void;
  /** What its entry says while the board has something new for the player (`Riftlight.trialsCall`), or null. Optional. */
  trialsCall?(): string | null;
  /** Open Engine World (the engine's tech demo), at one of its rooms: optional, so other hosts can leave it out. */
  engineWorld?(room?: string): unknown;
  /**
   * Couch co-op (`game/coop.ts`): the seats taken (2 to 4) and a guest leaving, while another player
   * may join; null while nobody may (a 52in1 round, the showcase): no Couch co-op entry then.
   * Optional: hosts without it have no Couch co-op menu.
   */
  couch?(): { readonly seats: readonly number[]; leave(seat: number): void; plays(): string } | null;
  /**
   * Opening the level's map, where a touch page's corner map takes no tap (52in1 on a phone held
   * sideways too short for one below the hub's wake band: it is drawn in the band, whose taps are
   * the hub's); null elsewhere: no Map entry. Optional.
   */
  levelMap?(): (() => void) | null;
  /**
   * The game's languages (docs/game/lang.md): those it has (its own first), the one shown, whether
   * the address names one (`?lang=`: 52in1 always does; no Language menu then), and choosing
   * one (saved, then the game reloads in it). Optional: hosts without it have no Language menu.
   */
  readonly language?: { readonly available: readonly string[]; readonly current: string; readonly asked: boolean; choose(code: string): void };
}

const sound = (h: MenuHost) => (s: 'click' | 'move') => h.sound(s);

/** A number in the language's digits ("Slot 2", a frame rate). */
const num = (n: number, o?: Intl.NumberFormatOptions): string => lang().formatNumber(n, o);

export function titleMenu(h: MenuHost): Menu {
  return new Menu(
    () => {
      const last = h.saves.last;
      const w: Widget[] = [];
      // the hub names the language in the address (`?lang=`): its own menu is in charge
      const asked = !!h.language?.asked;
      if (last !== null) w.push({ kind: 'button', id: 'continue', label: t('menu.title.continue'), onClick: () => h.play({ kind: 'continue' }), accent: 'teal' });
      w.push({ kind: 'button', id: 'new', label: t('menu.title.new_run'), onClick: () => h.openMenu(slotsMenu(h, 'new')) });
      w.push({ kind: 'button', id: 'load', label: t(slotFiles(h) ? 'menu.title.load_import' : 'menu.title.load'), onClick: () => h.openMenu(slotsMenu(h, 'load')) });
      w.push({ kind: 'button', id: 'settings', label: t('menu.title.settings'), onClick: () => h.openMenu(settingsMenu(h)) });
      if (h.language && !asked && h.language.available.length > 1) w.push({ kind: 'button', id: 'language', label: t('menu.title.language'), onClick: () => h.openMenu(languageMenu(h)) });
      if (h.engineWorld) w.push({ kind: 'button', id: 'extras', label: t('menu.title.extras'), onClick: () => h.openMenu(extrasMenu(h)), hint: t('menu.title.extras.hint') });
      return w;
    },
    // a landscape phone: two columns of tiles under the logo, every entry in view (`MenuOptions.grid`)
    { id: 'title', title: 'Riftlight', width: 130, footWidth: 280, footer: () => h.notice?.() ?? '', footerColor: 'orange', onSound: sound(h), grid: true },
  );
}

/** The title's Extras: what leaves the game for the engine's own pages. */
export function extrasMenu(h: MenuHost): Menu {
  return new Menu(
    [
      { kind: 'button', id: 'world', label: t('menu.title.world'), onClick: () => h.engineWorld?.(), hint: t('menu.title.world.hint') },
      { kind: 'button', id: 'gallery', label: t('menu.title.gallery'), onClick: () => h.engineWorld?.('gallery'), hint: t('menu.title.gallery.hint') },
    ],
    { id: 'extras', title: t('menu.title.extras'), width: 180, onSound: sound(h) },
  );
}

/**
 * The Language menu (title screen, only when the address names no language): every language the
 * game has, each named in itself (not lines); choosing one saves it and reloads the game in it.
 */
export function languageMenu(h: MenuHost): Menu {
  return new Menu(
    () => {
      const l = h.language;
      if (!l) return [];
      return l.available.map((code): Widget => ({ kind: 'button', id: `lang.${code}`, label: languageName(code), onClick: () => l.choose(code), accent: code === l.current ? 'teal' : undefined }));
    },
    { id: 'language', title: t('menu.language.title'), width: 150, onSound: sound(h) },
  );
}

export function pauseMenu(h: MenuHost): Menu {
  return new Menu(
    [
      { kind: 'button', id: 'resume', label: t('menu.pause.resume'), onClick: () => h.resume() },
      ...(h.levelMap?.() ? [{ kind: 'button' as const, id: 'map', label: t('menu.pause.map'), onClick: () => h.levelMap?.()?.(), hint: t('menu.pause.map.hint') }] : []),
      { kind: 'button', id: 'tuning', label: t('menu.pause.tuning'), onClick: () => h.openMenu(tuningMenu(h)), hint: t('menu.pause.tuning.hint') },
      { kind: 'button', id: 'inventory', label: t('menu.pause.inventory'), onClick: () => h.openPanel('inventory'), hint: t('menu.pause.inventory.hint') },
      { kind: 'button', id: 'skills', label: t('menu.pause.skills'), onClick: () => h.openPanel('skills'), hint: t('menu.pause.skills.hint') },
      { kind: 'button', id: 'tree', label: t('menu.pause.tree'), onClick: () => h.openPanel('tree'), hint: t('menu.pause.tree.hint') },
      { kind: 'button', id: 'character', label: t('menu.pause.character'), onClick: () => h.openPanel('character'), hint: t('menu.pause.character.hint') },
      { kind: 'button', id: 'codex', label: t('menu.pause.codex'), onClick: () => h.openPanel('codex'), hint: t('menu.pause.codex.hint') },
      ...(h.controlsPage ? [{ kind: 'button' as const, id: 'controls', label: t('menu.pause.controls'), onClick: () => h.controlsPage!(), hint: t('menu.pause.controls.hint') }] : []),
      { kind: 'button', id: 'settings', label: t('menu.pause.settings'), onClick: () => h.openMenu(settingsMenu(h)) },
      ...(h.couch?.() ? [{ kind: 'button' as const, id: 'coop', label: t('menu.pause.coop'), onClick: () => h.openMenu(coopMenu(h)), hint: t('menu.pause.coop.hint') }] : []),
      ...(h.lookStudio ? [{ kind: 'button' as const, id: 'look', label: t('menu.pause.look'), onClick: () => h.lookStudio!(), hint: t('menu.pause.look.hint') }] : []),
      ...(h.photoMode ? [{ kind: 'button' as const, id: 'photo', label: t('menu.pause.photo'), onClick: () => h.photoMode!(), hint: t('menu.pause.photo.hint') }] : []),
      ...(h.devTools ? [{ kind: 'button' as const, id: 'dev', label: t('dev.pause.dev'), onClick: () => h.openMenu(devMenu(h)), hint: t('dev.pause.dev.hint') }] : []),
      { kind: 'gap', id: 'g' },
      ...(h.homeward?.() ? [{ kind: 'button' as const, id: 'town', label: t('menu.pause.town'), onClick: () => h.openMenu(askMenu(h, { title: t('menu.pause.town'), loses: t('menu.ask.town'), no: t('menu.ask.town.no'), yes: t('menu.pause.town'), act: () => h.homeward?.()?.() })), hint: t('menu.pause.town.hint') }] : []),
      { kind: 'button', id: 'quit', label: t('menu.pause.quit'), onClick: () => h.saveAndQuit(), accent: 'plum' },
    ],
    { id: 'pause', title: t('menu.pause.title'), width: 140, footer: () => h.notice?.() ?? '', footerColor: 'orange', onBack: () => h.resume(), onSound: sound(h), grid: true },
  );
}

/**
 * Couch co-op (`game/coop.ts`): the seats, player 1's and each guest's (a guest's is a button: it
 * leaves), and how another player joins (Cross on their own pad, while this menu is open).
 */
export function coopMenu(h: MenuHost): Menu {
  return new Menu(
    () => {
      const couch = h.couch?.() ?? null;
      const seats = couch?.seats ?? [];
      const w: Widget[] = [{ kind: 'label', id: 'seat1', label: t('menu.coop.you', { seat: 1 }), color: 'sand' }];
      for (let seat = 2; seat <= 4; seat++) {
        if (seats.includes(seat)) w.push({ kind: 'button', id: `leave${seat}`, label: t('menu.coop.leave', { seat }), onClick: () => h.couch?.()?.leave(seat), accent: 'plum', hint: t('menu.coop.leave.hint') });
        else w.push({ kind: 'label', id: `seat${seat}`, label: t('menu.coop.free', { seat }), color: 'mist' });
      }
      w.push({ kind: 'gap', id: 'g' });
      if (couch && seats.length) w.push({ kind: 'label', id: 'plays', label: couch.plays(), color: 'sand' }, { kind: 'label', id: 'choose', label: t('menu.coop.choose'), color: 'mist' });
      // how to join, while anyone may (never in a 52in1 round or the showcase)
      if (couch) w.push({ kind: 'label', id: 'join', label: seats.length >= 3 ? t('menu.coop.full') : t('menu.coop.join'), color: 'cyan' });
      return w;
    },
    { id: 'coop', title: t('menu.coop.title'), width: 220, onSound: sound(h) },
  );
}

const PRESETS: DifficultyPreset[] = ['story', 'normal', 'hard', 'nightmare'];

/** A multiplier as the sliders show it, "1.50x" (developer screens). */
const times = (v: number) => t('menu.tuning.value', { value: num(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) });

export function tuningMenu(h: MenuHost): Menu {
  const set = (k: (typeof DIFFICULTY_KEYS)[number], v: number) => h.setDifficulty({ ...h.difficulty(), [k]: v });
  return new Menu(
    () => {
      const tuning = h.difficulty();
      const preset = presetOf(tuning);
      const w: Widget[] = [
        {
          kind: 'choice',
          id: 'preset',
          label: t('menu.tuning.preset'),
          options: [...PRESETS.map((p) => t(`menu.tuning.preset.${p}`)), t('menu.tuning.preset.custom')],
          get: () => (preset ? PRESETS.indexOf(preset) : PRESETS.length),
          set: (i) => i < PRESETS.length && h.setDifficulty({ ...DIFFICULTY_PRESETS[PRESETS[i]!] }),
          hint: t('menu.tuning.preset.hint'),
        },
        { kind: 'gap', id: 'g1', h: 3 },
      ];
      for (const k of DIFFICULTY_KEYS) {
        if (k === 'enemyDamage') w.push({ kind: 'gap', id: 'g2', h: 4 });
        w.push({
          kind: 'slider',
          id: k,
          label: t(`menu.tuning.${difficultyLineId(k)}`),
          get: () => multiplierToSlider(h.difficulty()[k]),
          set: (u) => set(k, sliderToMultiplier(u)),
          step: (_u, dir) => multiplierToSlider(nudge(h.difficulty()[k], dir)),
          format: () => times(h.difficulty()[k]),
          changed: () => h.difficulty()[k] !== 1,
          mark: multiplierToSlider(1),
          hint: t('menu.tuning.slider.hint'),
        });
      }
      w.push({ kind: 'gap', id: 'g3', h: 4 }, { kind: 'button', id: 'reset', label: t('menu.tuning.reset'), onClick: () => h.setDifficulty({ ...NORMAL }) });
      return w;
    },
    { id: 'tuning', title: t('menu.tuning.title'), width: 230, labelWidth: 96, onSound: sound(h) },
  );
}

/** The settings' looks: the default, every named look, and the studio's custom one once there is one. */
const looks = (s: Settings) => ['', ...Object.keys(LOOK_PRESETS).filter((n) => n !== 'none'), ...(s.customLook ? ['custom'] : [])];
const lookLabel = (l: string) => (l === 'custom' ? t('look.custom') : lookName(l || 'none'));
const QUALITIES: (QualityLevel | 'auto')[] = ['auto', 'low', 'medium', 'high'];
const pct = (v: number) => num(v, { style: 'percent' });

export function settingsMenu(h: MenuHost): Menu {
  const s = h.settings;
  const vol = (ch: 'master' | 'music' | 'sfx'): Widget => ({
    kind: 'slider',
    id: `vol.${ch}`,
    label: t(`menu.settings.volume.${ch}`),
    get: () => h.audio.volume[ch],
    set: (u) => h.audio.setVolume(ch, Math.round(u * 20) / 20),
    step: (u, d) => Math.min(1, Math.max(0, Math.round((u + d * 0.05) * 20) / 20)),
    format: () => pct(h.audio.volume[ch]),
  });
  const change = (fn: () => void) => () => {
    fn();
    h.applySettings();
  };
  return new Menu(
    () => [
      vol('master'),
      vol('music'),
      vol('sfx'),
      { kind: 'choice', id: 'quality', label: t('menu.settings.quality'), options: QUALITIES.map((q) => t(`menu.settings.quality.${q}`)), get: () => QUALITIES.indexOf(s.quality), set: (i) => change(() => (s.quality = QUALITIES[i]!))() },
      { kind: 'choice', id: 'look', label: t('menu.settings.look'), options: looks(s).map(lookLabel), get: () => Math.max(0, looks(s).indexOf(s.look)), set: (i) => change(() => (s.look = looks(s)[i]!))(), hint: t('menu.settings.look.hint') },
      ...(h.lookStudio ? [{ kind: 'button' as const, id: 'studio', label: t('menu.settings.studio'), onClick: () => h.lookStudio!(), hint: t('menu.settings.studio.hint') }] : []),
      {
        kind: 'slider',
        id: 'zoom',
        label: t('menu.settings.zoom'),
        get: () => (s.zoom - 0.6) / 1,
        set: (u) => change(() => (s.zoom = Math.round((0.6 + u) * 20) / 20))(),
        step: (u, d) => Math.min(1, Math.max(0, u + d * 0.05)),
        format: () => t('menu.settings.zoom.value', { value: num(s.zoom, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }),
        changed: () => s.zoom !== 1,
        mark: DEFAULT_SETTINGS.zoom - 0.6,
      },
      { kind: 'toggle', id: 'numbers', label: t('menu.settings.numbers'), get: () => s.damageNumbers, set: (v) => change(() => (s.damageNumbers = v))() },
      { kind: 'choice', id: 'filter', label: t('menu.settings.filter'), options: lootFilterOptions(), get: () => s.lootFilter, set: (i) => change(() => (s.lootFilter = i))() },
      { kind: 'slider', id: 'shake', label: t('menu.settings.shake'), get: () => s.screenShake, set: (u) => change(() => (s.screenShake = Math.round(u * 20) / 20))(), step: (u, d) => Math.min(1, Math.max(0, u + d * 0.1)), format: () => pct(s.screenShake), mark: DEFAULT_SETTINGS.screenShake },
      // a finger's assists (`Riftlight.touchAssist`), on a page with touch controls only
      ...(h.touchControls
        ? [
            { kind: 'toggle' as const, id: 'touchAttack', label: t('menu.settings.touch_attack'), get: () => s.touchAutoAttack, set: (v: boolean) => change(() => (s.touchAutoAttack = v))(), hint: t('menu.settings.touch_attack.hint') },
            { kind: 'toggle' as const, id: 'touchAim', label: t('menu.settings.touch_aim'), get: () => s.touchAimAssist, set: (v: boolean) => change(() => (s.touchAimAssist = v))(), hint: t('menu.settings.touch_aim.hint') },
          ]
        : []),
      // the controller's own page: button prompts, vibration, motion aim, the voice (a list that fits at 1920×1080 with all of them)
      { kind: 'button', id: 'controller', label: t('menu.settings.controller'), onClick: () => h.openMenu(controllerMenu(h)), hint: t(controllerHint(h)) },
      { kind: 'button', id: 'engine', label: t('menu.settings.engine'), onClick: () => h.openMenu(engineMenu(h)), hint: t('menu.settings.engine.hint') },
    ],
    { id: 'settings', title: t('menu.settings.title'), width: 240, labelWidth: 104, onSound: sound(h) },
  );
}

/** 52in1 lets games read a DualSense's motion: the Controller page has motion aim's rows. */
const motionAllowed = (h: MenuHost): boolean => h.engine.hubSettings.values.dualsense.motion;

/** The Controller button's hint, what its page holds: the voice in 52in1 (`voiceRow`), motion aim while 52in1 allows it. */
const controllerHint = (h: MenuHost): string => (!h.engine.hubSettings.present ? 'menu.settings.controller.hint' : motionAllowed(h) ? 'menu.settings.controller.hint_motion_voice' : 'menu.settings.controller.hint_voice');

/**
 * Settings → Controller: the controller's settings, the engine's (`engine.settings`, which saves
 * them): button prompts (prompts follow the input used last by themselves), vibration, motion aim
 * and its sensitivity while 52in1 lets games read a DualSense's motion, and in 52in1 the voice (a
 * shout uses War Cry), off until 52in1 allows the microphone.
 */
export function controllerMenu(h: MenuHost): Menu {
  return new Menu(
    () => [
      { kind: 'choice', id: 'padGlyphs', label: t('menu.settings.pad_glyphs'), options: PAD_GLYPHS.map((g) => t(`menu.settings.pad_glyphs.${g}`)), get: () => PAD_GLYPHS.indexOf(h.engine.settings.values.padGlyphs ?? 'playstation'), set: (i) => h.engine.settings.set({ padGlyphs: PAD_GLYPHS[i] }), hint: t('menu.settings.pad_glyphs.hint') },
      {
        kind: 'slider',
        id: 'vibration',
        label: t('menu.settings.vibration'),
        get: () => h.engine.settings.values.vibration ?? 1,
        set: (u) => (h.engine.settings.set({ vibration: Math.round(u * 20) / 20 }), h.engine.input.rumble({ strong: 0.6, weak: 0.6, ms: 140 })), // feel the new strength
        step: (u, d) => Math.min(1, Math.max(0, Math.round((u + d * 0.1) * 20) / 20)),
        format: () => pct(h.engine.settings.values.vibration ?? 1),
        mark: 1, // the engine's default: full strength
        hint: t('menu.settings.vibration.hint'),
      },
      // motion aim (the engine's `motion` and `motionSensitivity`): only while 52in1 lets games read a DualSense's motion
      ...(motionAllowed(h) ? motionRows(h) : []),
      // the voice and how easily a shout counts: only in 52in1 (outside it there is no microphone to allow), as the catalogue asks
      ...(h.engine.hubSettings.present ? voiceRows(h) : []),
    ],
    { id: 'controller', title: t('menu.controller.title'), width: 240, labelWidth: 104, onSound: sound(h) },
  );
}

/** The voice's meter: a shout's threshold this far along it, so the room's level shows under the mark. */
const METER_MARK = 2 / 3;

/**
 * The voice, in 52in1 (the engine's `voice`: `engine.voiceOn`, the Microphone row of its panel): a
 * shout into the microphone uses War Cry (`KEYS.shout`). Off, and it doesn't change, until the
 * player allows games the microphone in 52in1 (catalogue *The microphone*): its hint says where, or
 * to open the game again when they allowed it since (`micLater`). While the microphone is heard
 * (the shell listens while this page is open) a meter beside it shows the level, a mark where a
 * shout counts (`input.shoutMeter`), lit while a shout has counted. Under it, Shout sensitivity
 * (the engine's `voiceSensitivity`), dimmed while Voice is off (as the engine's panel has it), with
 * Voice's hint until 52in1 allows the microphone; the Menu rebuilds it as Voice turns on or off.
 */
function voiceRows(h: MenuHost): Widget[] {
  const hub = h.engine.hubSettings;
  const why = t(hub.micLater ? 'menu.settings.voice.later' : 'menu.settings.voice.allow');
  const S = VOICE_SENSITIVITY;
  const sensitivity = () => h.engine.settings.values.voiceSensitivity ?? 1;
  const set = (v: number) => h.engine.settings.set({ voiceSensitivity: Math.min(S.max, Math.max(S.min, Math.round(v / S.step) * S.step)) });
  return [
    {
      kind: 'toggle',
      id: 'voice',
      label: t('menu.settings.voice'),
      get: () => h.engine.voiceOn,
      set: (v) => hub.micAllowed && h.engine.settings.set({ voice: v }),
      disabled: !hub.micAllowed,
      hint: hub.micAllowed ? t('menu.settings.voice.hint', { skill: skillName(SHOUT_SKILL) }) : why,
      meter: () => {
        const m = h.engine.input?.shoutMeter;
        return m ? { level: (m.level / m.loud) * METER_MARK, mark: METER_MARK, lit: m.shouted } : null;
      },
    },
    {
      kind: 'slider',
      id: 'voiceSensitivity',
      label: t('menu.settings.voice_sensitivity'),
      get: () => (sensitivity() - S.min) / (S.max - S.min),
      set: (u) => h.engine.voiceOn && set(S.min + u * (S.max - S.min)),
      step: (_u, d) => (sensitivity() + d * S.step - S.min) / (S.max - S.min),
      format: () => pct(sensitivity()),
      changed: () => sensitivity() !== 1,
      mark: (1 - S.min) / (S.max - S.min),
      disabled: !h.engine.voiceOn,
      hint: !hub.micAllowed ? why : h.engine.voiceOn ? t('menu.settings.voice_sensitivity.hint') : t('menu.settings.voice_sensitivity.off'),
    },
  ];
}

/** Motion sensitivity as a slider: its steps over 0..1. */
const SENS = MOTION_SENSITIVITY;
const sensitivity = (h: MenuHost) => h.engine.settings.values.motionSensitivity ?? 1;

/** Motion aim on and off, and how far it turns (the engine's settings: `input.motion` follows them). */
function motionRows(h: MenuHost): Widget[] {
  const set = (v: number) => h.engine.settings.set({ motionSensitivity: Math.min(SENS.max, Math.max(SENS.min, Math.round(v / SENS.step) * SENS.step)) });
  return [
    { kind: 'toggle', id: 'motion', label: t('menu.settings.motion'), get: () => h.engine.motionOn, set: (v) => h.engine.settings.set({ motion: v }), hint: t('menu.settings.motion.hint') },
    {
      kind: 'slider',
      id: 'motionSensitivity',
      label: t('menu.settings.motion_sensitivity'),
      get: () => (sensitivity(h) - SENS.min) / (SENS.max - SENS.min),
      set: (u) => set(SENS.min + u * (SENS.max - SENS.min)),
      step: (_u, d) => (sensitivity(h) + d * SENS.step - SENS.min) / (SENS.max - SENS.min),
      format: () => pct(sensitivity(h)),
      changed: () => sensitivity(h) !== 1,
      mark: (1 - SENS.min) / (SENS.max - SENS.min),
      hint: t('menu.settings.motion_sensitivity.hint'),
    },
  ];
}

/**
 * The engine's standard options (`engine.settings`, which saves them; sound is the audio's): what
 * the engine's hotkeys did, which a shipped game doesn't have. Riftlight keeps its own look and
 * quality on the settings page.
 */
export function engineMenu(h: MenuHost): Menu {
  const e = h.engine;
  const size = () => e.settings.values.pixelSize ?? 'fine'; // the game's own art resolution is fine
  const one = () => sameArt(e.renderer, RESOLUTIONS.default, RESOLUTIONS.compare); // (a phone: its windows need every pixel it has)
  return new Menu(
    () => [
      { kind: 'toggle', id: 'pixelArt', label: t('menu.engine.pixel_art'), get: () => e.renderer.mode === 'pixel', set: (v) => e.settings.set({ pixelArt: v }), hint: t('menu.engine.pixel_art.hint') },
      { kind: 'choice', id: 'pixelSize', label: t('menu.engine.pixel_size'), options: PIXEL_SIZES.map((p) => t(`menu.engine.pixel_size.${p}`)), get: () => PIXEL_SIZES.indexOf(size()), set: (i) => e.settings.set({ pixelSize: PIXEL_SIZES[i] }), ...(one() ? { hint: t('menu.engine.pixel_size.same') } : {}) },
      { kind: 'choice', id: 'fps', label: t('menu.engine.fps'), options: FPS_OPTIONS.map((f) => (f ? t('menu.engine.fps.value', { fps: f }) : t('menu.engine.fps.screen'))), get: () => Math.max(0, FPS_OPTIONS.indexOf(e.maxFps)), set: (i) => e.settings.set({ fps: FPS_OPTIONS[i] }) },
      { kind: 'toggle', id: 'sound', label: t('menu.engine.sound'), get: () => !h.audio.muted, set: (v) => h.audio.setMuted(!v) },
      { kind: 'toggle', id: 'debugInfo', label: t('menu.engine.debug'), get: () => e.debugShown, set: (v) => e.settings.set({ debugInfo: v }), hint: t('menu.engine.debug.hint') },
    ],
    { id: 'engine', title: t('menu.engine.title'), width: 240, labelWidth: 104, onSound: sound(h) },
  );
}

/**
 * A save slot as a JSON file (export: a download and the clipboard; import: the browser's file
 * chooser) is for the keyboard and mouse outside 52in1: a pad can't drive the chooser, a phone's
 * player has no files to hand, and inside 52in1 it would be a browser dialog over the hub.
 */
export function slotFiles(h: MenuHost): boolean {
  return h.engine?.controls.device === 'keyboard' && !h.engine.hubSettings.present;
}

/** Ask before something is lost (52in1 has no browser dialogs, and a tap is easily wrong): what goes (and why it is asked again), then keep it (first) or not. */
function askMenu(h: MenuHost, o: { title: string; loses: string; why?: string; no?: string; yes: string; act: () => void }): Menu {
  return new Menu(
    [
      ...(o.why ? [{ kind: 'label' as const, id: 'why', label: o.why, color: 'red' as const }] : []),
      { kind: 'label', id: 'loses', label: o.loses, color: 'orange' },
      { kind: 'gap', id: 'g' },
      { kind: 'button', id: 'no', label: o.no ?? t('menu.ask.keep'), onClick: () => h.closeMenu('ask'), accent: 'teal' },
      { kind: 'button', id: 'yes', label: o.yes, onClick: () => (h.closeMenu('ask'), o.act()), accent: 'plum' },
    ],
    { id: 'ask', title: o.title, width: 220, onSound: sound(h) },
  );
}

export function slotsMenu(h: MenuHost, mode: 'new' | 'load'): Menu {
  /** What slot `i` holds, in words, or null when it is empty. */
  const holds = (i: number): string | null => {
    const s = h.saves.slots[i]!;
    return s.empty ? null : s.error ? t('menu.slots.unreadable', { slot: i + 1 }) : t('menu.slots.saved', { slot: i + 1, level: s.level, depth: s.deepest });
  };
  /**
   * Do it, asking first when slot `i` holds something it would replace. The answer is about the very
   * save that was asked about: when another tab played on in it while the question stood, however
   * little shows of that, it is asked again about what is there now.
   */
  const ask = (i: number, title: string, yes: string, act: () => void, why?: string): void => {
    const loses = holds(i);
    if (loses === null) return act();
    const { rev } = h.saves.slots[i]!;
    const again = () => ask(i, title, yes, act, t('menu.slots.error.elsewhere'));
    h.openMenu(askMenu(h, { title, loses: t('menu.ask.loses', { save: loses }), ...(why ? { why } : {}), yes, act: () => (h.saves.slots[i]!.rev === rev ? act() : again()) }));
  };
  const menu = new Menu(
    () => {
      const w: Widget[] = [];
      for (const s of h.saves.slots) {
        const slot = s.slot + 1;
        const label = s.empty ? t('menu.slots.empty', { slot }) : s.error ? t('menu.slots.unreadable', { slot }) : t('menu.slots.saved', { slot, level: s.level, depth: s.deepest });
        w.push({
          kind: 'button',
          id: `slot${s.slot}`,
          label,
          onClick: () =>
            mode === 'load' && !s.empty && !s.error
              ? h.play({ kind: 'load', slot: s.slot })
              : ask(s.slot, t('menu.ask.new'), t('menu.ask.new.yes'), () => h.play({ kind: 'new', slot: s.slot })),
          accent: mode === 'new' && !s.empty ? 'plum' : 'teal',
          hint: s.empty ? t('menu.slots.hint.start') : mode === 'new' || s.error ? t('menu.slots.hint.overwrite') : t('menu.slots.hint.load', { slot }),
        });
      }
      // a new run only picks its slot: what can be done to one is on the Load page
      if (mode === 'load') {
        w.push({ kind: 'gap', id: 'g' });
        w.push({ kind: 'choice', id: 'target', label: t('menu.slots.target'), options: [1, 2, 3].map((n) => num(n)), get: () => h.slot, set: (i) => (h.slot = i), hint: t('menu.slots.target.hint') });
        if (slotFiles(h)) {
          w.push({ kind: 'button', id: 'export', label: t('menu.slots.export'), onClick: () => h.exportSlot(h.slot) });
          w.push({ kind: 'button', id: 'import', label: t('menu.slots.import'), onClick: () => ask(h.slot, t('menu.slots.import'), t('menu.ask.import.yes'), () => h.importSlot(h.slot)) });
        }
        w.push({ kind: 'button', id: 'delete', label: t('menu.slots.delete'), onClick: () => holds(h.slot) !== null && ask(h.slot, t('menu.slots.delete'), t('menu.ask.delete.yes'), () => h.deleteSlot(h.slot)), accent: 'plum' });
      }
      if (h.saves.volatile) w.push({ kind: 'label', id: 'vol', label: t('menu.slots.volatile'), color: 'orange' });
      // what the browser said (its own words: not a line), in a line
      if (h.saves.lastError) w.push({ kind: 'label', id: 'err', label: t('menu.slots.error', { error: h.saves.lastError }), color: 'red' });
      return w;
    },
    { id: 'slots', title: mode === 'new' ? t('menu.slots.title.new') : t('menu.slots.title.load'), width: 220, onSound: sound(h) },
  );
  // on the first empty slot: a new run rarely means to replace one
  const empty = mode === 'new' ? h.saves.slots.find((s) => s.empty) : undefined;
  if (empty) menu.focusOn(`slot${empty.slot}`);
  return menu;
}

export function devMenu(h: MenuHost): Menu {
  let depth = 1;
  return new Menu(
    () => [
      { kind: 'choice', id: 'depth', label: t('dev.menu.depth'), options: Array.from({ length: 30 }, (_, i) => num(i + 1)), get: () => depth - 1, set: (i) => (depth = i + 1) },
      { kind: 'button', id: 'teleport', label: t('dev.menu.teleport'), onClick: () => h.devTeleport(depth) },
      { kind: 'button', id: 'xp', label: t('dev.menu.xp'), onClick: () => h.devGive('xp') },
      { kind: 'button', id: 'level', label: t('dev.menu.level'), onClick: () => h.devGive('level') },
      { kind: 'button', id: 'gold', label: t('dev.menu.gold', { gold: 500 }), onClick: () => h.devGive('gold') },
      { kind: 'button', id: 'item', label: t('dev.menu.item'), onClick: () => h.devGive('item') },
      { kind: 'button', id: 'killall', label: t('dev.menu.kill_all'), onClick: () => h.devKillAll() },
      { kind: 'button', id: 'spawn', label: t('dev.menu.spawn'), onClick: () => h.devSpawn() },
      { kind: 'toggle', id: 'god', label: t('dev.menu.god'), get: () => h.dev.god, set: (v) => (h.dev.god = v) },
      { kind: 'toggle', id: 'ai', label: t('dev.menu.ai'), get: () => h.dev.ai, set: (v) => (h.dev.ai = v) },
      { kind: 'toggle', id: 'hitboxes', label: t('dev.menu.hitboxes'), get: () => h.dev.hitboxes, set: (v) => (h.dev.hitboxes = v) },
      {
        kind: 'slider',
        id: 'tod',
        label: t('dev.menu.time_of_day'),
        get: () => h.timeOfDay(),
        set: (u) => h.setTimeOfDay(u),
        step: (u, d) => (u + d * 0.05 + 1) % 1,
        format: () => t('dev.menu.time_of_day.value', { hour: Math.floor((h.timeOfDay() * 24 + 6) % 24) }),
      },
    ],
    { id: 'dev', title: t('dev.menu.title'), width: 210, labelWidth: 96, footer: () => t('dev.menu.footer'), onSound: sound(h) },
  );
}

export function riftMenu(h: MenuHost): Menu {
  const make = (): Widget[] => {
    const list = h.depths();
    const next = list.find((d) => d.next);
    const done = list.filter((d) => !d.next).reverse(); // every one of them: the list scrolls
    const w: Widget[] = [];
    if (next) w.push({ kind: 'button', id: `depth${next.depth}`, label: next.title, value: t('menu.rift.new'), onClick: () => h.enterDepth(next.depth), accent: 'teal', hint: t('menu.rift.next.hint') });
    const call = h.trialsCall?.();
    if (h.trials) w.push({ kind: 'button', id: 'trials', label: t('menu.rift.trials'), ...(call ? { value: t('way.rift') } : {}), onClick: () => h.trials!(), hint: call ?? t('menu.rift.trials.hint') });
    if (done.length) w.push({ kind: 'label', id: 'cleared', label: t('menu.rift.cleared'), color: 'mist' });
    for (const d of done) w.push({ kind: 'button', id: `depth${d.depth}`, label: d.title, value: d.best ? formatTime(d.best) : undefined, onClick: () => h.enterDepth(d.depth), hint: t('menu.rift.done.hint') });
    return w;
  };
  // a deep run unlocks hundreds: nothing in the list changes while it is open but the language it is in and
  // what the Trials have for the player
  let said = lang();
  let call = h.trialsCall?.();
  let rows = make();
  const now = () => {
    const calls = h.trialsCall?.();
    if (said !== lang() || call !== calls) [said, call, rows] = [lang(), calls, make()];
    return rows;
  };
  return new Menu(now, { id: 'rift', title: t('menu.rift.title'), width: 280, onSound: sound(h) });
}
