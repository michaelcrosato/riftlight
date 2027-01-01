/**
 * What a hero is worth: the damage of its bar and how much it takes to bring it down, each as one
 * number (`evaluate`), and what wearing an item would do to the two (`verdict`: "+18% damage, -4%
 * toughness", the first thing a tooltip says). The playtest bot chooses its gear, gems and passives
 * by the same numbers (game/botTown.ts). Pure: every sheet is read on a clone.
 *
 * Damage is the bar's damage per second, weighted by slot (the first skill does the work), with the
 * reach its areas and projectiles have in a pack, for as long as its mana lasts, and the basic
 * attack after that. Toughness is effective life: life, shield and what comes back in a fight, over
 * the share of a monster's hit at that depth that gets through armour, evasion, block and
 * resistances.
 */
import { armourOf, armourReduction, evasionOf, hitChance, resistance } from '../combat/damage';
import { StatQuery } from '../combat/stats';
import { missingWeapon, type NeededWeapon } from '../combat/tuning';
import type { Mod, StatSheet } from '../core/mods';
import { SCALING } from '../core/scaling';
import type { Item } from '../core/types';
import { SKILLS } from '../skills/actives';
import { starterWeapon } from '../wire/progression';
import type { StatDelta } from './compare';
import { defaultSlot, equipItem } from './inventory';
import { applyEquipment, type Equipment, equipmentMods } from './itemMods';
import { type SkillSocket, skillNumbers } from './sockets';

/** How much each bar slot's damage counts. */
const SLOT_WEIGHT = [1, 0.45, 0.15, 0.15] as const;
/** Seconds of fighting the mana pool is spread over (sustain = regen + pool / this). */
const MANA_WINDOW = 25;
/** Weight of log(damage) against log(effective life) in the score. */
const DPS_WEIGHT = 0.6;

/** A hero's damage per second, its effective life, and the two as one score. */
export interface Worth {
  readonly dps: number;
  readonly ehp: number;
  readonly score: number;
}

/** A socket for the basic attack (what a hero swings when the bar is out of mana). */
const SLASH: SkillSocket = { slot: 0, gem: { uid: 'slash', base: 'skill-gem', rarity: 'normal', level: 1, name: 'Slash', affixes: [], gem: { id: 'slash', level: 1, support: false } }, supports: [] };

/** A clone of `base` wearing `equipment` (and the starter sword when it holds no weapon), with tree mods. */
export function rig(base: StatSheet, equipment: Equipment, tree?: readonly Mod[]): StatSheet {
  const s = base.clone();
  applyEquipment(s, equipment);
  const armed = Object.values(equipmentMods(equipment)).some((mods) => mods.some((m) => m.stat.startsWith('weapon.') && m.stat.endsWith('.max')));
  if (armed) s.remove('starter');
  else s.set('starter', starterWeapon());
  if (tree) s.set('tree', tree);
  return s;
}

/** What a hero with these skills on its bar is worth at `depth`. */
export function evaluate(sheet: StatSheet, sockets: readonly SkillSocket[], depth: number): Worth {
  const slash = skillNumbers(SLASH, sheet)?.dps ?? 0;
  const life = Math.max(1, sheet.get('life'));
  const shield = Math.max(0, sheet.get('es'));
  const mending = Math.max(0, new StatQuery(sheet).scale('life.recovery'));
  const regen = Math.max(0, sheet.get('life.regen') + sheet.get('life.regen.pct') * life) * mending;
  // keystones: the shield pays for skills and stops no blow, or life pays for them
  const pays = sheet.has('es.protectsMana');
  const sustain = sheet.has('skills.costLife') ? regen + life / MANA_WINDOW : Math.max(0, sheet.get('mana.regen')) + (sheet.get('mana') + (pays ? shield : 0)) / MANA_WINDOW;
  let dps = 0;
  sockets.forEach((sock, i) => {
    const n = skillNumbers(sock, sheet);
    if (!n || !(n.dps > 0)) return;
    const rate = n.channel ? n.cost : n.cost / Math.max(0.1, n.period);
    const uptime = rate > 0 ? Math.min(1, sustain / rate) : 1;
    // packs: an area hits more of them (about two at 100% area, more as it grows), each
    // projectile finds another
    const reach = (n.tags.includes('area') ? 1 + Math.sqrt(Math.max(0.25, n.area)) : 1) * (n.projectiles > 1 ? 1 + 0.35 * (n.projectiles - 1) : 1);
    const own = uptime * n.dps * reach + (1 - uptime) * (i === 0 ? slash : 0);
    dps += (SLOT_WEIGHT[i] ?? 0.1) * own;
  });
  dps = Math.max(dps, slash);
  const hit = 14 * SCALING.monsterDamage(depth);
  const accuracy = 320 + 22 * SCALING.monsterLevel(depth);
  const phys = 1 - armourReduction(armourOf(sheet), hit);
  const elem = (['fire', 'cold', 'lightning'] as const).reduce((a, t) => a + (1 - resistance(sheet, t)), 0) / 3;
  const chaos = sheet.has('immune.chaos') ? 0 : 1 - resistance(sheet, 'chaos');
  const block = Math.min(0.75, Math.max(0, sheet.get('block.chance')));
  const evade = 1 - hitChance(accuracy, evasionOf(sheet, []));
  const taken = Math.max(0.02, (0.55 * phys * (1 - evade) + 0.38 * elem + 0.07 * chaos) * (1 - 0.6 * block));
  const recovery = regen * 4 + Math.max(0, sheet.get('leech.life')) * mending * dps * 2;
  const ehp = (life + (pays ? 0 : shield) + Math.min(life, recovery)) / taken;
  return { dps, ehp, score: DPS_WEIGHT * Math.log(Math.max(1e-3, dps)) + Math.log(ehp) };
}

/** What an item would do to the hero wearing it, as shares of what the hero has now (0.18: 18% more). */
export interface Verdict {
  /** Null when it stops the first skill of the bar: what the basic attack would hit for instead is no measure of a build. */
  readonly damage: number | null;
  readonly toughness: number;
  /** The skills on the bar that can be used now and not with it, and the weapon they need. */
  readonly stops: readonly { readonly id: string; readonly needs: NeededWeapon }[];
}

/**
 * What putting `item` on (where a right-click puts it, pushing out what it must) does to the hero's
 * damage and toughness at `depth`; null for what can't be worn.
 */
export function verdict(sheet: StatSheet, equipment: Equipment, sockets: readonly SkillSocket[], item: Item, depth: number): Verdict | null {
  const slot = defaultSlot(item, equipment);
  const worn = slot ? equipItem(equipment, item, slot, Number.POSITIVE_INFINITY) : null;
  if (!worn?.ok) return null;
  const before = rig(sheet, equipment);
  const after = rig(sheet, worn.value.equipment);
  const stopped = sockets.map(({ gem }) => {
    const id = gem?.gem?.id;
    const tags = (id && SKILLS.has(id) && SKILLS.get(id).tags) || [];
    const needs = missingWeapon(tags, after);
    return id && needs && !missingWeapon(tags, before) ? { id, needs } : null;
  });
  const now = evaluate(before, sockets, depth);
  const then = evaluate(after, sockets, depth);
  return { damage: stopped[0] ? null : now.dps > 0 ? then.dps / now.dps - 1 : 0, toughness: then.ehp / now.ehp - 1, stops: stopped.filter((s) => s !== null) };
}

/** What a player looks for in a comparison, first to last: what they hit with, what keeps them alive, what they spend, then the rest. */
const TELLING: readonly RegExp[] = [
  /^weapon\.(physical|fire|cold|lightning|chaos)\.|^attack\.speed\.base$/,
  /damage$|^added\.|^(attack|cast)\.speed$|^crit\.|^projectiles$|^skill\.level$/,
  /^(life|es|energy\.shield)$|^(res|block|life|leech|dodge)\.|^(armour|evasion)$/,
  /^mana|^cost$|^move\.speed$|^cooldown/,
];
/** A line's place: by its stat, and after the others of its kind when it counts for some skills only, or at times. */
const rank = (d: StatDelta): number => {
  const i = TELLING.findIndex((r) => r.test(d.stat));
  return (i < 0 ? TELLING.length : i) + (d.tags?.length || d.when ? 0.5 : 0);
};

/** A comparison's lines, the ones that matter most first (the rest of their order kept). */
export function mostTelling(deltas: readonly StatDelta[]): StatDelta[] {
  return [...deltas].sort((a, b) => rank(a) - rank(b));
}
