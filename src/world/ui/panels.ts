/**
 * The world's panels, built from room data: the station guide (H), the tweak panel (T),
 * the room list (G), the pause menu (Esc) and the field guide. Everything is a Riftlight UI
 * kit panel (mouse, touch, keys and gamepad alike).
 */
import { Menu, type Widget } from '../../riftlight/ui/menu';
import { keyText } from '../controls';
import { GLOSSARY, SECTIONS, term } from '../glossary';
import type { Knob, RoomDef } from '../types';
import { wing, WINGS } from '../wings';
import type { Pad } from '../kit/RoomKit';
import { type Block, Reader } from './reader';

/** A knob as a menu widget. */
export function knobWidget(k: Knob): Widget {
  if (k.kind === 'choice') return { kind: 'choice', id: k.id, label: k.label, options: k.options, get: k.get, set: k.set, hint: k.hint };
  if (k.kind === 'toggle') return { kind: 'toggle', id: k.id, label: k.label, get: k.get, set: k.set, hint: k.hint };
  const span = k.max - k.min || 1;
  const snap = (v: number) => Math.min(k.max, Math.max(k.min, Math.round((v - k.min) / k.step) * k.step + k.min));
  const toU = (v: number) => (v - k.min) / span;
  return {
    kind: 'slider',
    id: k.id,
    label: k.label,
    get: () => toU(k.get()),
    set: (u) => k.set(snap(k.min + u * span)),
    step: (u, dir) => toU(snap(k.min + u * span + dir * k.step)),
    format: () => (k.format ? k.format(k.get()) : formatNumber(k.get())),
    changed: () => k.initial !== undefined && Math.abs(k.get() - k.initial) > k.step / 2,
    mark: k.initial === undefined ? undefined : toU(k.initial),
    hint: k.hint,
  };
}

export function formatNumber(v: number): string {
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
}

/**
 * The station guide's pages for a room. `fill` fills the words' `{key:action}` in for the device
 * in use (controls.ts `keyText`); left out, the tags are named by their keys.
 */
export function guideBlocks(def: RoomDef, pads: readonly Pad[], knobs: readonly Knob[], fill: (text: string) => string = (s) => keyText(null, s)): Block[] {
  return guideOf(def, pads, knobs).map((b) => (b.kind === 'h' || b.kind === 'p' || b.kind === 'li' ? { ...b, text: fill(b.text) } : b));
}

function guideOf(def: RoomDef, pads: readonly Pad[], knobs: readonly Knob[]): Block[] {
  const g = def.guide;
  const blocks: Block[] = [{ kind: 'p', text: `${wing(def.wing).title} wing`, color: wing(def.wing).color }];
  blocks.push({ kind: 'h', text: "What you're seeing" }, { kind: 'p', text: g.what });
  blocks.push({ kind: 'h', text: 'How it works' });
  g.how.forEach((step, i) => blocks.push({ kind: 'li', text: step, bullet: `${i + 1}.` }));
  const named = new Map<string, Pad>();
  for (const p of pads) if (!named.has(p.def.label)) named.set(p.def.label, p);
  if (named.size) {
    blocks.push({ kind: 'h', text: 'The pads' });
    for (const p of named.values()) blocks.push({ kind: 'li', text: `${p.def.label}: ${p.def.note}` });
  }
  if (knobs.length) {
    blocks.push({ kind: 'h', text: 'Tweak it live' });
    blocks.push({ kind: 'p', text: `Open Tweak ({key:tweak}) for sliders: ${knobs.map((k) => k.label).join(', ')}. Pads and leaving the room set them back.` });
  }
  blocks.push({ kind: 'h', text: 'Try this' });
  for (const t of def.try) blocks.push({ kind: 'li', text: t });
  blocks.push({ kind: 'h', text: 'Where games use it' });
  for (const u of g.uses) blocks.push({ kind: 'li', text: u });
  blocks.push({ kind: 'h', text: 'Ask for it like...' });
  for (const a of g.ask) blocks.push({ kind: 'li', text: `"${a}"`, color: 'cyan' });
  blocks.push({ kind: 'h', text: 'What it costs' }, { kind: 'p', text: g.cost });
  if (g.code?.length) {
    blocks.push({ kind: 'h', text: "The engine's code" });
    for (const c of g.code) blocks.push({ kind: 'code', title: c.title, file: c.file, src: c.src }, { kind: 'gap', h: 4 });
  }
  if (g.words?.length) {
    blocks.push({ kind: 'h', text: 'Words' });
    for (const w of g.words) {
      const t = term(w);
      blocks.push({ kind: 'li', text: t ? `${t.term}: ${t.text}` : w });
    }
  }
  return blocks;
}

export function guidePanel(def: RoomDef, pads: readonly Pad[], knobs: readonly Knob[], fill?: (text: string) => string): Reader {
  return new Reader('guide', `${def.title}: how it works`, () => guideBlocks(def, pads, knobs, fill), { width: 250, height: 236, short: def.title });
}

/**
 * The field guide: every word, by section. Its legend says how to jump between them (Shift+Tab /
 * Tab or L1 / R1: Headings); `touch`: on a phone, which draws no legend, it says how to scroll.
 */
export function fieldGuide(fill: (text: string) => string = (s) => keyText(null, s), touch: () => boolean = () => false): Reader {
  const intro = (): Block => ({ kind: 'p', text: fill(touch() ? 'Every word the station guides use; drag to scroll.' : 'Every word the station guides use.') });
  const blocks: Block[] = [];
  for (const [id, title] of Object.entries(SECTIONS)) {
    const terms = GLOSSARY.filter((t) => t.section === id);
    if (!terms.length) continue;
    blocks.push({ kind: 'h', text: title });
    for (const t of terms) blocks.push({ kind: 'li', text: `${t.term}: ${t.text}` });
  }
  return new Reader('glossary', 'Field guide', () => [intro(), ...blocks], { width: 250, height: 236 });
}

/** The tweak panel: the room's knobs (asked for as it shows: a room's may change), then the engine's. `footer`: how to change and close it on the device in use. */
export function tweakMenu(title: string, room: () => readonly Knob[], engine: readonly Knob[], onBack: () => void, footer: () => string = () => 'arrows change · esc closes', resetSettings?: () => void): Menu {
  const widgets = (): Widget[] => [
    ...(room().length ? [{ kind: 'label' as const, id: 'l-room', label: 'This room' }, ...room().map(knobWidget)] : []),
    { kind: 'label', id: 'l-engine', label: 'Engine' },
    ...engine.map(knobWidget),
    // the player's settings back to the game's (a settings panel's Reset)
    ...(resetSettings ? [{ kind: 'button' as const, id: 'reset-settings', label: 'Reset settings', onClick: resetSettings, hint: 'Your saved settings and volumes back to the defaults.' }] : []),
  ];
  return new Menu(widgets, { id: 'tweak', title, width: 236, labelWidth: 110, onBack, footer });
}

/** The room list (G): every room by wing; visited ones are ticked. `fill` names a line's controls (`{key:action}`) on the device in use, as that room has them. */
export function roomsMenu(rooms: readonly RoomDef[], current: string, visited: ReadonlySet<string>, go: (id: string) => void, onBack: () => void, fill: (text: string, def: RoomDef) => string = (s) => keyText(null, s)): Menu {
  const widgets = (): Widget[] =>
    WINGS.flatMap((w): Widget[] => {
      const list = rooms.filter((r) => r.wing === w.id);
      if (!list.length) return [];
      const mark = (id: string) => (id === current ? '> ' : visited.has(id) ? '* ' : '');
      return [
        { kind: 'label', id: `wing-${w.id}`, label: w.title, color: w.color },
        ...list.map((r): Widget => ({ kind: 'button', id: `room-${r.id}`, label: `${mark(r.id)}${r.title}`, onClick: () => go(r.id), hint: roomHint(fill(r.about, r)) })),
      ];
    });
  return new Menu(widgets, { id: 'rooms', title: 'Go to a room', width: 220, onBack });
}

/**
 * A room's line in the list's footer: the words before its paragraph's first colon (else its
 * first sentence), in whole words up to 60 characters ('...' where it stops short: the footer's
 * mini font on a phone has no ellipsis).
 */
export function roomHint(about: string): string {
  const first = about.split(/(?<=[.!?])\s+/)[0]!.replace(/[.!?]$/, '');
  const colon = first.search(/:\s/);
  const head = colon > 0 ? first.slice(0, colon) : first;
  if (head.length <= 60) return head;
  return `${head.slice(0, 58).replace(/[\s,;(]+\S*$/, '')}...`;
}

export interface PauseActions {
  resume(): void;
  guide(): void;
  tweak(): void;
  rooms(): void;
  /** The room's card away or back (the row shows only with it). */
  card?(): void;
  glossary(): void;
  atrium(): void;
  reset(): void;
  /** Leave for Riftlight, the game this engine was built for. */
  riftlight(): void;
}

/**
 * The menu (Esc, Options, ≡): every panel, the room's card, the way back and out. `tags`: the
 * control that opens a row's panel on the device in use (" (H)", " (Create)"; nothing where it is
 * only in this menu), asked for as it shows: the player may take up another. `cardShown`: the card is
 * up (its row hides it, else shows it).
 */
export function pauseMenu(inAtrium: boolean, a: PauseActions, tagsNow: () => { guide?: string; tweak?: string; rooms?: string; card?: string } = () => ({ guide: ' (H)', tweak: ' (T)', rooms: ' (G)', card: ' (I)' }), cardShown = false): Menu {
  const card = a.card;
  const widgets = (): Widget[] => {
    const tags = tagsNow();
    return [
      { kind: 'button', id: 'resume', label: 'Resume', onClick: a.resume },
      { kind: 'button', id: 'guide', label: `How it works${tags.guide ?? ''}`, onClick: a.guide },
      { kind: 'button', id: 'tweak', label: `Tweak and settings${tags.tweak ?? ''}`, onClick: a.tweak },
      { kind: 'button', id: 'rooms', label: `Go to a room${tags.rooms ?? ''}`, onClick: a.rooms },
      ...(card ? [{ kind: 'button' as const, id: 'card', label: `${cardShown ? 'Hide' : 'Show'} the room card${tags.card ?? ''}`, onClick: card }] : []),
      { kind: 'button', id: 'glossary', label: 'Field guide', onClick: a.glossary },
      ...(inAtrium ? [] : [{ kind: 'button' as const, id: 'atrium', label: 'Back to the Atrium', onClick: a.atrium }]),
      { kind: 'button', id: 'reset', label: 'Reset room', onClick: a.reset },
      { kind: 'button', id: 'riftlight', label: 'Play Riftlight', onClick: a.riftlight, hint: 'the game built on this engine' },
    ];
  };
  // as wide as its longest line on a TV ('the game built on this engine': one row of the normal font)
  return new Menu(widgets, { id: 'pause', title: 'Engine World', width: 176, onBack: a.resume });
}
