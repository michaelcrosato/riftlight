/**
 * Player settings that belong to the device, not the save slot: look (a preset or the look
 * studio's custom one), quality, camera zoom, damage numbers, loot filter, screen shake.
 * Volumes live in the engine's AudioManager (it persists them itself), the controller's button
 * prompts and vibration in the engine's settings (`engine.settings`: `padGlyphs`, `vibration`);
 * prompts follow the input used last (`input.device`). Stored in localStorage under
 * `riftlight:settings` (an older save's `glyphs` is dropped).
 */
import type { QualityLevel } from '../../engine';
import { type Look, lookPresetName, normalizeLook } from '../../engine/render/look';
import { LOOT_FILTERS } from '../loot/filter';
import type { ShellSettings } from './ports';

export interface Settings extends ShellSettings {
  /** LOOK_PRESETS name, `custom` (the look studio's `customLook`), or '' for the default. */
  look: string;
  /** The look built in the look studio (per-layer pixel art and filters). */
  customLook: Look | null;
  quality: QualityLevel | 'auto';
  /** Multiplies the stage zoom (0.6..1.6). */
  zoom: number;
  /** A finger's auto attack: the basic attack on a monster in reach while no skill is pressed (touch only; `Riftlight.touchAssist`). */
  touchAutoAttack: boolean;
  /** A finger's aim assist: skills and attacks snap to the monster the stick points at (touch only). */
  touchAimAssist: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  damageNumbers: true,
  lootFilter: 0,
  screenShake: 0.7,
  look: '',
  customLook: null,
  quality: 'auto',
  zoom: 1,
  touchAutoAttack: true,
  touchAimAssist: true,
};

/** Where the settings are kept: the device's, so 52in1 never takes them to another (`PROGRESS_KEYS`, save.ts). */
export const SETTINGS_KEY = 'riftlight:settings';

export function loadSettings(): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<Settings> | null;
    if (raw && typeof raw === 'object') {
      if (typeof raw.damageNumbers === 'boolean') out.damageNumbers = raw.damageNumbers;
      if (typeof raw.lootFilter === 'number') out.lootFilter = Math.max(0, Math.min(LOOT_FILTERS.length - 1, Math.round(raw.lootFilter)));
      if (typeof raw.screenShake === 'number') out.screenShake = Math.max(0, Math.min(1, raw.screenShake));
      if (raw.customLook && typeof raw.customLook === 'object') out.customLook = normalizeLook(raw.customLook);
      if (typeof raw.look === 'string') {
        // a named look (an old name resolves to its new one), the custom look if stored, else the default
        const named = raw.look === 'custom' ? (out.customLook ? 'custom' : '') : (lookPresetName(raw.look) ?? '');
        out.look = named === 'none' ? '' : named;
      }
      if (raw.quality === 'auto' || raw.quality === 'low' || raw.quality === 'medium' || raw.quality === 'high') out.quality = raw.quality;
      if (typeof raw.zoom === 'number') out.zoom = Math.max(0.6, Math.min(1.6, raw.zoom));
      if (typeof raw.touchAutoAttack === 'boolean') out.touchAutoAttack = raw.touchAutoAttack;
      if (typeof raw.touchAimAssist === 'boolean') out.touchAimAssist = raw.touchAimAssist;
    }
  } catch {
    /* storage blocked or corrupt: defaults */
  }
  return out;
}

/** Keep the settings. Nothing is written where nothing changed: a page only looked at leaves storage as it was. */
export function storeSettings(s: Settings): void {
  try {
    const text = JSON.stringify(s);
    if (text === (localStorage.getItem(SETTINGS_KEY) ?? JSON.stringify(DEFAULT_SETTINGS))) return;
    localStorage.setItem(SETTINGS_KEY, text);
  } catch {
    /* storage blocked: settings last for the session */
  }
}

/**
 * The settings play depends on, not just the picture: zoom and screen shake move the camera, so
 * what the mouse points at; the loot filter and a finger's assists change what happens
 * (damage numbers only what is drawn: their drift draws from the presentation stream). A
 * recording keeps them (`Riftlight.command`), so a replay plays with them.
 */
export function playSettings(s: Partial<Settings>): Partial<Settings> {
  const out: Partial<Settings> = {};
  if (typeof s.zoom === 'number') out.zoom = s.zoom;
  if (typeof s.screenShake === 'number') out.screenShake = s.screenShake;
  if (typeof s.damageNumbers === 'boolean') out.damageNumbers = s.damageNumbers;
  if (typeof s.lootFilter === 'number') out.lootFilter = s.lootFilter;
  if (typeof s.touchAutoAttack === 'boolean') out.touchAutoAttack = s.touchAutoAttack;
  if (typeof s.touchAimAssist === 'boolean') out.touchAimAssist = s.touchAimAssist;
  return out;
}
