/**
 * What is on the hero, as the HUD's row over the life orb shows it (`BuffView`: skills' blessings,
 * auras, shrines, a level's rewards, charges, curses, ailments): an icon each, and the name in the
 * player's language. The port tells them apart by id (`buff:war-cry`, `shrine:haste`,
 * `ailment:ignite`); a skill's is its gem's icon, so a new skill, shrine or ailment needs nothing
 * here (a plain square until it has a shape of its own).
 */
import { type HudColor, PALETTE, type PaletteColor } from '../../engine';
import { AILMENTS } from '../combat/ailments';
import type { BuffView } from '../game/ports';
import { t } from '../lang';
import { mechanicName, shrineName } from '../lang/levels';
import { ailmentName, chargeName, curseName, skillName } from '../lang/skills';
import { SHRINES } from '../levels/plan';
import { SKILLS } from '../skills/actives';
import { activeIcon, DARK, SHAPES } from '../skills/icons';
import type { ChargeType } from '../core/types';

/** Icons by what the buff is (`h` highlight, `c` colour, `d` shadow), at most 8 × 7 pixels. */
const ICONS: Readonly<Record<string, readonly string[]>> = {
  // ailments
  ignite: ['...c...', '..cc...', '..cch..', '.cchc..', '.chhcc.', '.chhhc.', '..ddd..'],
  bleed: ['...c...', '...c...', '..ccc..', '..chc..', '.cchcc.', '.ccccc.', '..ddd..'],
  poison: ['..ccc..', '.ccccc.', '.dcccd.', '.cdcdc.', '..ccc..', '..c.c..', '.......'],
  chill: ['...c...', '.c.c.c.', '..chc..', 'cch.hcc', '..chc..', '.c.c.c.', '...c...'],
  freeze: ['..hhh..', '.hcccd.', 'hchcccd', 'hchcccd', 'hcccccd', '.dcccd.', '..ddd..'],
  shock: ['...cc..', '..cc...', '.cch...', '..hcc..', '...cc..', '..cc...', '..c....'],
  stun: ['.h...h.', '..c.c..', 'h..c..h', '..ccc..', 'h..c..h', '..c.c..', '.h...h.'],
  // shrines
  haste: ['c..c...', 'hc.hc..', '.hc.hc.', '..hc.hc', '.hc.hc.', 'hc.hc..', 'd..d...'],
  might: ['.....hh', '....hc.', '...hc..', 'c.hc...', '.cc....', '.dcc...', 'd..c...'],
  fortune: ['..ccc..', '.chhhc.', 'chhcccd', 'chcccdc', 'chhcccd', '.cccdc.', '..ddd..'],
  warding: ['.hhhhh.', 'hc.h.cd', 'hcchccd', 'hcchccd', '.cchcd.', '..chd..', '...d...'],
  mending: ['..hhh..', '..hcc..', 'hhhcccc', 'hcccccd', 'ccccddd', '..ccd..', '..ddd..'],
  echoes: ['.hhh...', 'h...c..', 'h.hhhc.', 'h.h.c.c', '.ccc..c', '..c...c', '...ddd.'],
  splinters: ['h..h..h', 'c..c..c', '.c.c.c.', '.c.c.c.', '..ccc..', '..ccd..', '...d...'],
  fury: ['..h..h.', '.hc.hc.', '.hc.hc.', 'hc.hc.h', 'c.hc.hc', '..c.hc.', '....d..'],
  wrath: ['h..h..h', '.h.c.h.', '..ccc..', 'hccdcch', '..ccc..', '.h.c.h.', 'h..h..h'],
  // charges
  endurance: ['..ccc..', '.chhhc.', 'chcccdc', 'chcccdc', '.cdddc.', '..ccc..', '.......'],
  frenzy: ['c...c..', '.c...c.', '.hc..hc', '.hc..hc', '.c...c.', 'c...c..', '.......'],
  power: ['...h...', '..hch..', '.hcccd.', 'hcccccd', '.dcccd.', '..dcd..', '...d...'],
  // the hero's rampage, a curse, a level's own reward
  rampage: ['c.....c', 'cc.c.cc', '.ccccc.', '.chchc.', '.ccccc.', '..cdc..', '..c.c..'],
  curse: ['..ccc..', '.c...c.', 'c.chc.c', 'c.hdh.c', 'c.chc.c', '.c...c.', '..ccc..'],
  favour: ['.hh.cc.', 'hhccccc', 'hcccccd', '.ccccd.', '..ccd..', '...d...', '.......'],
  mechanic: ['...h...', '...c...', '..chc..', 'hchhhch', '..chc..', '...c...', '...h...'],
};

export interface BuffIcon {
  readonly rows: readonly string[];
  readonly colors: Readonly<Record<'h' | 'c' | 'd', HudColor>>;
}

/** The parts of a buff's id: its kind, and what it is of that kind (an aura's skill is the skill's). */
function parts(id: string): { kind: string; of: string } {
  const [kind = '', ...rest] = id.split(':');
  return { kind, of: rest[0] === 'aura' ? (rest[1] ?? '') : (rest[0] ?? '') };
}

/** A palette colour's name for a shrine's light (0xrrggbb of the palette). */
const shrineColor = (id: string): PaletteColor => (Object.entries(PALETTE).find(([, v]) => v === SHRINES.get(id).color)?.[0] as PaletteColor | undefined) ?? 'cyan';

/** A buff's icon, or null (its colour in a square). */
export function buffIcon(b: Pick<BuffView, 'id' | 'color'>): BuffIcon | null {
  const { kind, of } = parts(b.id);
  if (SKILLS.has(of) && (kind === 'buff' || kind === 'curse')) return activeIcon(SKILLS.get(of));
  const rows = ICONS[of] ?? ICONS[kind] ?? (kind === 'buff' ? SHAPES.buff : undefined);
  if (!rows) return null;
  const c = kind === 'shrine' && SHRINES.has(of) ? shrineColor(of) : b.color;
  return { rows, colors: { h: 'white', c, d: DARK[c] ?? 'slate' } };
}

/** A buff's name in the player's language ("Shrine of Haste"). */
export function buffName(b: Pick<BuffView, 'id' | 'name'>): string {
  const { kind, of } = parts(b.id);
  if (kind === 'shrine') return shrineName(of);
  if (kind === 'mechanic') return mechanicName(of);
  if (kind === 'favour') return t('event.captive.blessing');
  if (kind === 'charge') return chargeName(of as ChargeType);
  if (kind === 'curse') return curseName({ id: of, name: b.name });
  if (kind === 'ailment' && AILMENTS.has(of)) return ailmentName(of);
  if (SKILLS.has(of)) return skillName(of);
  return t(OTHERS[of] ?? 'panel.character.source.buff');
}

/** Buffs that are no skill's, by id: their lines (any other is a "Buff", as the character sheet calls it). */
const OTHERS: Readonly<Record<string, string>> = { rampage: 'hud.buff.rampage', 'mud-wave': 'hud.buff.slowed', elementalOverload: 'panel.character.source.keystone' };
