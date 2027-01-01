/**
 * Riftlight's words (docs/game/lang.md, AI Hub Languages v1): every line a player reads, under an
 * id, in one `LineList`, `riftlightLines()`. The game shows them through `t(id, values)` in the
 * player's language; the page's `game-lines` block is this list (`npm run build:single` writes
 * it), and translations come from its `game-translations` block (the hand-over build,
 * `build:single -- --translations`). Each part of the game keeps its lines in an area file here
 * (`ui.ts`, `shell.ts`, `items.ts`...).
 */
import { Lang, type LineList, type LineValues, langFor, setTextLocale } from '../../engine';
import type { LineArea } from './area';
import { BRIEF, NAMES } from './brief';
import { EVENT_LINES } from './events';
import { ITEMS } from './items';
import { LEVELS } from './levels';
import { MODS } from './mods';
import { MONSTERS } from './monsters';
import { PANELS } from './panels';
import { SHELL } from './shell';
import { SHOWCASE } from './showcase';
import { SKILLS } from './skills';
import { TOWN } from './town';
import { TREE } from './tree';
import { TRIAL_LINES } from './trials';
import { UI } from './ui';
import { WAY_LINES } from './ways';

export { lineKey, type LineArea } from './area';

/** Every area's lines (an area built from a registry is a function, called once). */
const AREAS: readonly (LineArea | (() => LineArea))[] = [UI, TRIAL_LINES, WAY_LINES, SHELL, PANELS, TOWN, SHOWCASE, ITEMS, MODS, SKILLS, TREE, MONSTERS, LEVELS, EVENT_LINES];

let lines: LineList | null = null;

/** Every line of the game, its notes and widths, the names and the translator's brief. */
export function riftlightLines(): LineList {
  if (lines) return lines;
  const all: Record<string, LineList['lines'][string]> = {};
  const notes: Record<string, string> = {};
  const max: Record<string, number> = {};
  for (const made of AREAS) {
    const area = typeof made === 'function' ? made() : made;
    for (const [id, line] of Object.entries(area.lines)) {
      if (id in all) throw new Error(`riftlightLines: line ${id} is given twice`);
      all[id] = line;
    }
    Object.assign(notes, area.notes ?? {});
    Object.assign(max, area.max ?? {});
  }
  lines = { version: 1, language: 'en', lines: all, notes, max, names: NAMES, brief: BRIEF };
  return lines;
}

let current: Lang | null = null;

/** The language the game shows (English until the page's is installed). */
export function lang(): Lang {
  return (current ??= new Lang(riftlightLines()));
}

/** Show the game in `language` from now on (and draw its text the language's way). */
export function installLanguage(language: Lang): Lang {
  current = language;
  setTextLocale(language.code);
  return language;
}

/**
 * The page's language: its `?lang=`, the player's choice, the browser's; its translations block. The
 * page's `<html lang>` says it (AI Hub Languages v1); headless there is no page.
 */
export function pageLanguage(page: { documentElement: { lang: string } } | undefined = typeof document === 'undefined' ? undefined : document): Lang {
  const language = installLanguage(langFor(riftlightLines()));
  if (page) page.documentElement.lang = language.code;
  return language;
}

let english: Lang | null = null;

/**
 * The game's own language (English), whatever the player's: what saves, generated data and anything a
 * replay compares keep (a monster's name in the bestiary, a small tree node's name).
 */
export function sourceLang(): Lang {
  return (english ??= new Lang(riftlightLines()));
}

/** A line in the player's language, its blanks filled (docs/engine/lang.md). */
export function t(id: string, values?: LineValues): string {
  return lang().t(id, values);
}
