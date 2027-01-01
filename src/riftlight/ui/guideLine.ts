/**
 * The guide's line (game/guide.ts): the control of the device in use and what it does, on a plate of
 * its own, lit once the step is done; on a phone a ring breathes round the control itself. It lies as
 * low as it can, off the HUD, a phone's controls and the heroes: over the skill bar, or in the room
 * between a phone's orbs.
 */
import type { ControlAction } from '../game/controls';
import type { GuideId } from '../game/guide';
import { TOUCH_CODES } from '../game/touch';
import { t } from '../lang';
import { type UiCanvas, wrapTo } from './kit';
import type { Box, HudLayout } from './layout';

const BUTTONS: Readonly<Partial<Record<ControlAction, string>>> = {
  attack: TOUCH_CODES.attack,
  skill1: TOUCH_CODES.skills[0],
  dodge: TOUCH_CODES.dodge,
  flask: TOUCH_CODES.flask,
  interact: TOUCH_CODES.interact,
  inventory: TOUCH_CODES.menu,
  tree: TOUCH_CODES.menu,
};

/** The code of a phone's button that does `action`, or leads to it (`TouchPad.zone`); null: the joystick. */
export const guideTouch = (action: ControlAction): string | null => BUTTONS[action] ?? null;

/** Where the line may go. */
export interface GuideRoom {
  /** Its lowest edge. */
  readonly bottom: number;
  /** The columns (from, to) it may lie in, besides the whole width: between a phone's orbs. */
  readonly between: readonly [number, number] | null;
  /** The interact prompt on screen. */
  readonly prompt: Box | null;
  /** What it keeps off besides the HUD's layout: the heroes. */
  readonly avoid: readonly Box[];
  /** On a phone, where the step's own control is (null: not on screen); undefined on another device. */
  readonly button?: Box | null;
}

/** Draw the line of a step; its box, or null when there is none (the prompt for the same control says more) or no room. */
export function drawGuideLine(ui: UiCanvas, layout: HudLayout, step: { readonly id: GuideId; readonly action: ControlAction; readonly done: boolean }, room: GuideRoom): Box | null {
  if (room.button && !step.done) ring(ui, room.button);
  // what F does here the prompt says, and what it did shows in the world
  if (step.action === 'interact' && (room.prompt || step.done)) return null;
  const text = t(`guide.${step.id}`);
  const glyph = room.button === undefined ? step.action : null; // a phone's buttons have no key to name: the ring shows them
  const lead = glyph ? ui.glyphWidth(glyph) + 4 : 0;
  const measure = (s: string) => ui.measure(s);
  const word = Math.max(...text.split(/\s+/).map(measure));
  let best: { at: Box; rows: string[] } | null = null;
  for (const [x0, x1] of [[2, ui.w - 2] as const, ...(room.between ? [room.between] : [])]) {
    const wide = x1 - x0 - 8 - lead;
    if (best && word > wide) continue; // it would cut a word there
    const rows = wrapTo(text, wide, 3, measure);
    const w = lead + Math.max(...rows.map(measure)) + 8;
    const h = rows.length * 9 + 5;
    const x = Math.round(Math.max(x0, Math.min(x1 - w, (ui.w - w) / 2)));
    const at = layout.find({ x, y: room.bottom - h, w, h }, { step: 2, tries: ui.h / 2, avoid: room.avoid });
    if (at && (!best || at.y + h > best.at.y + best.at.h)) best = { at, rows };
  }
  if (!best) return null;
  const { at, rows } = best;
  layout.reserve(at);
  ui.rect(at.x, at.y, at.w, at.h, 'ink');
  ui.outline(at.x, at.y, at.w, at.h, step.done ? 'lime' : 'sand');
  const y = at.y + 3;
  if (glyph) ui.glyph(at.x + 4, y + Math.floor(((rows.length - 1) * 9) / 2), glyph);
  rows.forEach((r, i) => ui.text(at.x + 4 + lead, y + i * 9, r, { color: step.done ? 'lime' : 'white', shadow: false }));
  return at;
}

/** A ring round a phone's control, breathing. */
function ring(ui: UiCanvas, c: Box): void {
  const r = Math.max(c.w, c.h) / 2 + 2 + Math.round(Math.sin(ui.time * 5) + 1);
  const [cx, cy] = [c.x + c.w / 2, c.y + c.h / 2];
  const n = Math.ceil(r * 4);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    ui.rect(Math.round(cx + Math.cos(a) * r) - 1, Math.round(cy + Math.sin(a) * r) - 1, 2, 2, 'sand');
  }
}
