/**
 * Engine World's controls on every device: one table (`WORLD_CONTROLS`, every room's
 * `Game.controls`) that the engine names and draws for the input used last (`input.device`) in
 * the player's button style, the codes each action reads (`WORLD_KEYS`), the phone's buttons
 * (`WORLD_TOUCH_BUTTONS`) and `{key:action}` in the World's own words (`keyText`).
 *
 *   action        keyboard / mouse      pad (PlayStation · Xbox)     touch
 *   move          WASD / arrows         left stick / d-pad           stick
 *   jump          Space                 Cross · A                    JUMP
 *   attack        J                     Square · X                   HIT
 *   crouch        C / Ctrl              Circle · B                   DUCK
 *   grab          F (hold)              Triangle · Y                 GRAB
 *   prone         Z                     L1 · LB                      PRONE (the Moveset's crawl tunnel)
 *   menu          Esc                   Options · Menu               ≡
 *   rooms         G                     Create · View                GO
 *   guide         H                     R3 (or the touchpad) · RS    ?
 *   tweak, card   T, I                  in the menu                  in the menu, a tap on the card
 *
 * Circle (B) means back in every panel and a sideways swipe closes one; the rooms' own actions
 * (the Time Lab's rewind, the Gallery's shelves, the car) are here too, so their prompts follow
 * the device like the shell's.
 */
import { controlName, type ControlTable, type Engine, type TouchButton, type TouchButtonState } from '../engine';
import { touchLayout } from '../riftlight/game/touch';
import { lang } from '../riftlight/lang';
import type { Box } from '../riftlight/ui/layout';

export const WORLD_CONTROLS = {
  // the hero (the engine's KEYMAP)
  move: { key: 'WASD', pad: 'PadLStick', touch: 'TouchStick' },
  jump: { key: 'Space', pad: 'PadA', touch: 'JUMP' },
  attack: { key: 'KeyJ', pad: 'PadX', touch: 'HIT' },
  crouch: { key: 'KeyC', pad: 'PadB', touch: 'DUCK' },
  grab: { key: 'KeyF', pad: 'PadY', touch: 'GRAB' },
  prone: { key: 'KeyZ', pad: 'PadLB', touch: 'PRONE' },
  // the shell
  menu: { key: 'Escape', pad: 'PadStart', touch: '≡' },
  rooms: { key: 'KeyG', pad: 'PadBack', touch: 'GO' },
  guide: { key: 'KeyH', pad: 'PadR3', touch: '?' },
  tweak: { key: 'KeyT', pad: 'PadStart', touch: '≡' },
  card: { key: 'KeyI', pad: 'PadStart', touch: 'TouchTap' },
  back: { key: 'Escape', pad: 'PadB', touch: 'TouchSwipe' },
  change: { key: 'Arrows', pad: 'DPad', touch: 'TouchTap' },
  // the rooms' own
  skip: { key: 'Space', pad: 'PadA', touch: 'TouchTap' },
  rewind: { key: 'KeyR', pad: 'PadLT', touch: '<<' },
  prev_item: { key: 'KeyQ', pad: 'PadLB', touch: '<' },
  next_item: { key: 'KeyE', pad: 'PadRB', touch: '>' },
  prev_shelf: { key: 'Comma', pad: 'PadLT', touch: '<<' },
  next_shelf: { key: 'Period', pad: 'PadRT', touch: '>>' },
  throttle: { key: 'KeyW', pad: 'PadRT', touch: 'TouchStick' },
  brake: { key: 'KeyS', pad: 'PadLT', touch: 'TouchStick' },
  handbrake: { key: 'Space', pad: 'PadA', touch: 'BRAKE' },
  exit: { key: 'KeyC', pad: 'PadB', touch: 'EXIT' },
  orbit: { key: 'DragOrQE', pad: 'PadRStick', touch: 'TouchDrag' },
  turn: { key: 'MouseOrQE', pad: 'PadRStick', touch: 'TouchDrag' },
  tab: { key: 'Tab', pad: 'PadRB' },
  place: { key: 'Enter', pad: 'PadX', touch: 'TouchTap' },
  undo: { key: 'Backspace', pad: 'PadB', touch: 'UNDO' },
  spin: { key: 'KeyY', pad: 'PadY', touch: 'TURN' },
  def_view: { key: 'Tab', pad: 'PadL3', touch: 'DEF' },
  hold: { key: 'KeyE', pad: 'PadRT', touch: 'HOLD' },
} as const satisfies ControlTable;

export type WorldAction = keyof typeof WORLD_CONTROLS;

/**
 * The codes that do each action (the keys beside the pad's): what the shell and the rooms read.
 * A touch button presses a key of its own row.
 */
export const WORLD_KEYS = {
  menu: ['Escape', 'PadStart'],
  rooms: ['KeyG', 'F2', 'PadBack'],
  guide: ['KeyH', 'F1', 'PadR3', 'PadTouchpad'],
  tweak: ['KeyT'],
  card: ['KeyI'],
  skip: ['Space', 'Enter', 'PadA'],
  rewind: ['KeyR', 'PadLT'],
  prev_item: ['KeyQ', 'PadLB'],
  next_item: ['KeyE', 'PadRB'],
  prev_shelf: ['Comma', 'PadLT'],
  next_shelf: ['Period', 'PadRT'],
  handbrake: ['Space', 'PadA'],
  exit: ['KeyC', 'PadB'],
} as const satisfies Partial<Record<WorldAction, readonly string[]>>;

/** Pad buttons the shell and the rooms take from the hero (`KEYMAP`'s wave on Create, prone and lie on L1 / R1 in the Gallery): their presses never reach it. */
export const SHELL_PAD = ['PadBack', 'PadR3', 'PadTouchpad'] as const;

/** The room's touch slots: codes no key has, so a room reads them beside its keys (`WORLD_KEYS`). */
export const TOUCH_SLOTS = ['TouchSlot1', 'TouchSlot2', 'TouchSlot3'] as const;
export type TouchSlot = (typeof TOUCH_SLOTS)[number];

/** ≡ GO ?, left to right: a row over the joystick, or beside it along the bottom held sideways. */
const leftRow = (i: number): TouchButton['at'] => ({ x: 26 + i * 50, y: 170, size: 44, corner: 'bottom-left', sideways: { x: 170 + i * 50, y: 26 } });
/** The room's slots: up the right edge, or left of the hero's moves held sideways (no room over them there). */
const SLOTS_SIDEWAYS = [{ x: 180, y: 106 }, { x: 180, y: 156 }, { x: 230, y: 156 }] as const;

/**
 * The phone's buttons (`EngineOptions.touchButtons`): the hero's moves in a cluster at the
 * bottom right (JUMP the big one; PRONE above DUCK only where a room asks for it, `ON_ASK`), the
 * menu, the room list and the guide by the joystick, and three slots that a room fills with its own
 * actions (`RoomLogic.touch`: the Time Lab's REWIND, the Gallery's < >, the car's EXIT), hidden in
 * every other room. Positions are CSS pixels from a corner, so a tap target keeps its size at any art
 * scale. Every one is on screen and under 52in1's wake band (`HUB_WAKE`) on a phone held either way,
 * 294 CSS px tall or more (src/games.test.ts).
 */
export const WORLD_TOUCH_BUTTONS: readonly TouchButton[] = [
  { label: 'JUMP', code: 'Space', at: { x: 60, y: 64, size: 76 } },
  { label: 'HIT', code: 'KeyJ', at: { x: 150, y: 52, size: 54 } },
  { label: 'GRAB', code: 'KeyF', at: { x: 52, y: 152, size: 54 } },
  { label: 'DUCK', code: 'KeyC', at: { x: 128, y: 126, size: 48 } },
  { label: 'PRONE', code: 'KeyZ', at: { x: 128, y: 184, size: 46, sideways: { x: 128, y: 173 } } },
  { label: '≡', code: 'Escape', at: leftRow(0) },
  { label: 'GO', code: 'KeyG', hint: 'rooms', at: leftRow(1) },
  { label: '?', code: 'KeyH', hint: 'how', at: leftRow(2) },
  ...TOUCH_SLOTS.map((code, i) => ({ label: '', code, at: { x: 40, y: 214 + i * 52, size: 46, sideways: SLOTS_SIDEWAYS[i]! } })),
];

/**
 * Where the World's phone controls sit on a `width` × `height` CSS px page, from their data, as CSS
 * rects: the joystick at rest, then each button `states` shows (`touchStates`) by its `at`, from an
 * 8 px margin (Riftlight's `touchLayout`, which its phone e2e holds to the page's). For where there
 * is no page (headless, a replay of a phone's recording): the World's HUD keeps clear of them as it
 * does of the page's (`WorldShell.touchBoxes`).
 */
export function worldTouchLayout(width: number, height: number, states: Readonly<Record<string, TouchButtonState>>): Box[] {
  return touchLayout(
    width,
    height,
    WORLD_TOUCH_BUTTONS.filter((b) => !states[b.code]?.hidden),
  );
}

/** Base buttons hidden unless a room shows them (`RoomLogic.touch`): PRONE, for the Moveset's crawl tunnel. */
export const ON_ASK: ReadonlySet<string> = new Set(['KeyZ']);

/** Codes the World's base buttons press, each with its label, hint and whether it hides by default (a room relabels, hides or shows them). */
export const BASE_TOUCH: Readonly<Record<string, { readonly label: string; readonly hint: string; readonly hidden: boolean }>> = Object.fromEntries(
  WORLD_TOUCH_BUTTONS.filter((b) => !b.code.startsWith('TouchSlot')).map((b) => [b.code, { label: b.label, hint: b.hint ?? '', hidden: ON_ASK.has(b.code) }]),
);

/**
 * Every phone button's state for a frame, by the code it presses, from what the room wants
 * (`RoomLogic.touch`): the base buttons as they are unless the room says otherwise, its slots
 * hidden unless it fills them.
 */
export function touchStates(own: Readonly<Record<string, TouchButtonState | undefined>>): Record<string, TouchButtonState> {
  const out: Record<string, TouchButtonState> = {};
  for (const [code, base] of Object.entries(BASE_TOUCH)) out[code] = { disabled: false, ...base, ...own[code] };
  for (const code of TOUCH_SLOTS) {
    const s = own[code];
    out[code] = s ? { label: '', hint: '', disabled: false, ...s, hidden: s.hidden ?? false } : { hidden: true };
  }
  return out;
}

/** A room's controls: the World's, with the room's own names (`RoomDef.controls`). */
export function controlsOf(def: { readonly controls?: ControlTable }): ControlTable {
  return { ...WORLD_CONTROLS, ...def.controls };
}

/**
 * The control that does `action` on the device in use, named as `{key:action}` names it (in the game's
 * language when it has the name): in `table` (another room's, `controlsOf`), else in the room on screen.
 */
export function controlText(engine: Engine | null, action: string, table?: ControlTable): string {
  if (!engine) return (table ?? (WORLD_CONTROLS as ControlTable))[action]?.key ?? action;
  const { controls } = engine;
  const control = table?.[action];
  return control ? controlName(control, controls.device, controls.style, lang()) : controls.label(action, lang());
}

/**
 * The World's words with `{key:action}` filled in for the device in use ("Hold {key:rewind} to
 * rewind" → "Hold R to rewind", "Hold L2 to rewind", "Hold REWIND to rewind"). The World stays
 * English (docs/WORLD.md); the names of keys and buttons are the game's lines.
 */
export function keyText(engine: Engine | null, text: string, table?: ControlTable): string {
  // a label in capitals has its tags in capitals too ({KEY:ROOMS})
  return /\{key:/i.test(text) ? text.replace(/\{key:([a-z_]+)\}/gi, (_, a: string) => controlText(engine, a.toLowerCase(), table)) : text;
}
