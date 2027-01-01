/**
 * What an elite is, over its head: its modifiers in words ("Thorned, Venomous") in its rank's colour,
 * and for a rare one the life it has left. The ground ring and the glow say that one is special; this
 * says how, so a player can decide how to fight it. Few at a time, the nearest first, off the HUD, the
 * heroes and each other (`HudLayout`).
 */
import type { Camera, Vector3 } from 'three/webgpu';
import type { PaletteColor } from '../../engine';
import type { Rank } from '../core/scaling';
import { eliteName } from '../lang/monsters';
import { miniCovers, miniWidth, type UiCanvas, wrapTo } from './kit';
import type { Box, HudLayout } from './layout';
import { worldBox } from './world';

/** An elite as its label shows it. */
export interface EliteView {
  readonly at: Vector3;
  readonly rank: Rank;
  /** Its modifiers' ids (`ELITE_MODS`). */
  readonly mods: readonly string[];
  /** Life left, 0 to 1. */
  readonly life: number;
  /** How tall it stands, in metres. */
  readonly height: number;
}

/** Labels at most at once, and the widest one (art pixels). */
const MOST = 3;
const WIDEST = 130;
const COLORS: Readonly<Partial<Record<Rank, PaletteColor>>> = { magic: 'sky', rare: 'sand' };

/** The names on as many rows as they need: a modifier left out is one the player doesn't know of. */
function namesIn(width: number, names: readonly string[]): string[] {
  const rows: string[] = [];
  const fits = (s: string) => miniWidth(`${s},`) <= width;
  for (const name of names) {
    const last = rows.length - 1;
    if (last >= 0 && fits(`${rows[last]}, ${name}`)) rows[last] += `, ${name}`;
    else {
      if (last >= 0) rows[last] += ',';
      rows.push(...wrapTo(name, width - 6, 2, miniWidth)); // (one wider than the label on two)
    }
  }
  return rows;
}

/** Draw the labels of `elites` (nearest first); returns where they went. */
export function drawElites(ui: UiCanvas, camera: Camera, elites: readonly EliteView[], layout: HudLayout, avoid: readonly Box[] = []): Box[] {
  const out: Box[] = [];
  for (const e of elites) {
    if (out.length >= MOST) break;
    const color = COLORS[e.rank];
    if (!color || !e.mods.length) continue;
    const body = worldBox(e.at, e.height, e.height * 0.7, camera, ui);
    if (!body || body.x + body.w < 0 || body.x > ui.w || body.y > ui.h || body.y + body.h < 0) continue;
    const rows = namesIn(Math.min(WIDEST, ui.w - 4), e.mods.map((m) => eliteName(m)));
    const w = Math.max(...rows.map(miniWidth)) + 4;
    const line = rows.every(miniCovers) ? 6 : 9; // (what the small font can't write comes in the normal one)
    const bar = e.rank === 'rare';
    const h = rows.length * line + (bar ? 5 : 1);
    const r = layout.place({ x: Math.round(body.x + body.w / 2 - w / 2), y: body.y - h - 2, w, h }, { tries: 3, step: h + 1, avoid });
    if (!r) continue;
    ui.rect(r.x, r.y, r.w, r.h, 'ink');
    rows.forEach((row, i) => ui.mini(r.x + r.w / 2, r.y + 1 + i * line, row, color, 'center'));
    if (bar) ui.bar(r.x + 2, r.y + h - 3, r.w - 4, 2, Math.max(0, Math.min(1, e.life)), 'red', 'plum');
    out.push(r);
  }
  return out;
}
