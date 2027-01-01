/**
 * Skill sockets: the four skill slots of the hero, each an active gem plus linked support
 * gems. Pure and immutable like the inventory (no DOM, no three). The save keeps them as
 * `save.hero.skills[slot] = { slot, gem, supports }` with gem *items*, so a gem keeps its
 * level and comes back to the inventory when it is taken out.
 *
 *   let s = normalizeSockets(save.hero.skills);
 *   const r = setSocket(s, { slot: 0, link: -1 }, gemItem);   // → { sockets, displaced }
 *   hero.setSkills(r.sockets);                                // HeroPort.setSkills
 *   socketsToSlots(r.sockets);                                // HeroController slots
 *   skillNumbers(r.sockets[0], hero.stats);                   // what the skill panel shows
 */
import { StatSheet } from '../core/mods';
import type { Item, SaveData } from '../core/types';
import { expectedHit, sumDamage } from '../combat/damage';
import { StatQuery } from '../combat/stats';
import { missingWeapon, type NeededWeapon } from '../combat/tuning';
import { buildSkill, fittingSupports, MAX_GEM_LEVEL, MAX_SKILL_LEVEL } from '../skills/build';
import { SKILLS } from '../skills/actives';
import { SUPPORTS } from '../skills/supports';
import { usePeriod } from '../skills/timing';
import type { ResolvedSkill } from '../skills/types';
import { GEMS } from './content';
import { rollUid } from './generate';
import type { Result } from './inventory';
import { requiredLevel } from './itemMods';
import { gemName, itemName, type Reason } from './names';
import type { Rng } from '../core/rng';
import { gemXpToNext, SCALING } from '../core/scaling';

export type SkillSocket = SaveData['hero']['skills'][number];
export type Sockets = readonly SkillSocket[];

/** Skill slots on the bar (keys 1/Q, 2/E, 3/R, 4/T). */
export const SKILL_SLOTS = 4;
/** Support gems linked to each skill. */
export const SUPPORT_LINKS = 3;

/** A socket: `link` −1 is the slot's active gem, 0..SUPPORT_LINKS−1 its supports. */
export interface SocketRef {
  readonly slot: number;
  readonly link: number;
}

/** What a new run starts with: the bot's habits (cleave, nova, dash, war cry) as real gems. */
export const STARTER_GEMS: readonly string[] = ['cleave', 'frost-nova', 'dash', 'war-cry'];

export const isGem = (item: Item | null | undefined): item is Item & { gem: NonNullable<Item['gem']> } => !!item?.gem && GEMS.has(item.gem.id);
const isActive = (item: Item | null | undefined) => isGem(item) && !item.gem.support && SKILLS.has(item.gem.id);
const isSupport = (item: Item | null | undefined) => isGem(item) && item.gem.support && SUPPORTS.has(item.gem.id);

/** Gem ids the loot tables used before the skills registry existed → their skills-registry ids (old saves). */
export const GEM_ALIASES: Readonly<Record<string, string>> = {
  'ice-nova': 'frost-nova',
  spark: 'arc',
  'frost-blink': 'blink',
  'flame-dash': 'dash',
  'whirling-blades': 'shield-charge',
  'poison-arrow': 'split-arrow',
  'multiple-projectiles': 'gmp',
};

/** A gem item with its id renamed through GEM_ALIASES (an old save's), else the item itself. */
function aliased(g: unknown): Item | null | undefined {
  const item = g as Item | null | undefined;
  const id = item?.gem?.id;
  return id && GEM_ALIASES[id] ? { ...item, gem: { ...item.gem!, id: GEM_ALIASES[id] } } : item;
}

export function emptySockets(): SkillSocket[] {
  return Array.from({ length: SKILL_SLOTS }, (_, slot) => ({ slot, gem: null, supports: Array<Item | null>(SUPPORT_LINKS).fill(null) }));
}

/**
 * Any saved shape → exactly SKILL_SLOTS sockets of SUPPORT_LINKS links. Old gem ids are renamed
 * (GEM_ALIASES); unknown gems (a skill was removed) and gems in the wrong kind of socket are
 * dropped, never thrown.
 */
export function normalizeSockets(saved: readonly unknown[] | null | undefined): SkillSocket[] {
  const out = emptySockets();
  for (const [i, raw] of (saved ?? []).entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Partial<SkillSocket>;
    const slot = typeof r.slot === 'number' ? r.slot : i;
    const s = out[slot];
    if (!s) continue;
    const gem = aliased(r.gem);
    if (isActive(gem)) s.gem = gem!;
    (r.supports ?? []).slice(0, SUPPORT_LINKS).forEach((raw, k) => {
      const g = aliased(raw);
      if (isSupport(g)) s.supports[k] = g!;
    });
  }
  return out;
}

/** A save's sockets as a run has them, and the gems in them that go in no such socket (they are the hero's all the same). */
export function unpackSockets(saved: readonly SkillSocket[]): { skills: SkillSocket[]; loose: Item[] } {
  const skills = normalizeSockets(saved);
  const kept = new Set(socketedGems(skills).map((g) => g.uid));
  return { skills, loose: saved.flatMap((s) => [s.gem, ...s.supports]).filter((g): g is Item => !!g && !kept.has(g.uid)) };
}

/** A gem item (level 1 unless given) for a skill or support id. */
export function gemItem(rng: Rng, id: string, level = 1): Item {
  const g = GEMS.get(id);
  return { uid: rollUid(rng), base: g.support ? 'support-gem' : 'skill-gem', rarity: 'normal', level: 1, name: g.name, affixes: [], gem: { id, level, support: g.support } };
}

/** A new run's sockets: STARTER_GEMS in slots 0..3, no supports. */
export function starterSockets(rng: Rng): SkillSocket[] {
  const s = emptySockets();
  STARTER_GEMS.forEach((id, i) => {
    if (s[i] && GEMS.has(id)) s[i]!.gem = gemItem(rng.fork(`starter:${id}`), id);
  });
  return s;
}

export function gemAt(s: Sockets, ref: SocketRef): Item | null {
  const socket = s[ref.slot];
  if (!socket) return null;
  return ref.link < 0 ? socket.gem : (socket.supports[ref.link] ?? null);
}

/** Why `item` can't go in `ref` (null = it can). Supports that don't fit the skill still socket (they just don't apply). */
export function socketBlocker(item: Item, ref: SocketRef, heroLevel: number): Reason | null {
  if (ref.slot < 0 || ref.slot >= SKILL_SLOTS || ref.link < -1 || ref.link >= SUPPORT_LINKS) return { id: 'no_socket' };
  if (!isGem(item)) return { id: 'gems_only' };
  if (ref.link < 0 && !isActive(item)) return { id: 'support_in_link' };
  if (ref.link >= 0 && !isSupport(item)) return { id: 'skill_in_socket' };
  const need = requiredLevel(item);
  return heroLevel < need ? { id: 'requires_level', values: { level: need } } : null;
}

/** Put a free-floating gem (not in any grid) into a socket, as `equipItem` puts gear on; the gem that was there is `displaced`. */
export function socketItem(s: Sockets, ref: SocketRef, item: Item, heroLevel: number): Result<{ sockets: SkillSocket[]; displaced: Item | null }> {
  const blocked = socketBlocker(item, ref, heroLevel);
  return blocked ? { ok: false, reason: blocked } : { ok: true, value: setSocket(s, ref, item) };
}

/** Put `item` (or nothing) in a socket; the gem that was there is `displaced`. */
export function setSocket(s: Sockets, ref: SocketRef, item: Item | null): { sockets: SkillSocket[]; displaced: Item | null } {
  const sockets = s.map((x) => ({ ...x, supports: [...x.supports] }));
  const socket = sockets[ref.slot];
  if (!socket) return { sockets, displaced: null };
  const displaced = gemAt(s, ref);
  if (ref.link < 0) socket.gem = item;
  else socket.supports[ref.link] = item;
  return { sockets, displaced };
}

/** Where a right-clicked gem goes: the active socket of `slot`, or that slot's first free (else first non-fitting) support link. */
export function autoSocket(s: Sockets, item: Item, slot: number, sheet: StatSheet | null = null): SocketRef | null {
  if (isActive(item)) return { slot, link: -1 };
  if (!isSupport(item)) return null;
  const socket = s[slot];
  if (!socket) return null;
  const free = socket.supports.findIndex((g) => !g);
  if (free >= 0) return { slot, link: free };
  // replace a support that doesn't apply to this skill
  const bad = socket.supports.findIndex((g) => g && !(supportApplies(socket, g, sheet) ?? false));
  return bad >= 0 ? { slot, link: bad } : null;
}

/**
 * Does a support gem do anything for the active gem in its slot, with the slot's other links and the
 * hero's own stats (one not linked yet: as the last link)? Null when the slot has no skill.
 */
export function supportApplies(socket: SkillSocket, item: Item, sheet: StatSheet | null = null): boolean | null {
  if (!socket.gem || !isSupport(item)) return null;
  const linked = socket.supports.filter((g) => g !== null);
  const all = linked.some((g) => g.uid === item.uid) ? linked : [...linked, item];
  const at = all.findIndex((g) => g.uid === item.uid);
  const gems = all.map((g) => SUPPORTS.get(g.gem!.id));
  if (gems.indexOf(gems[at]!) !== at) return false; // the same support twice works once
  return fittingSupports(SKILLS.get(socket.gem.gem!.id), gems, sheet).includes(gems[at]!);
}

/** Every gem in the sockets (saving, "all items" counts). */
export function socketedGems(s: Sockets): Item[] {
  return s.flatMap((x) => [x.gem, ...x.supports].filter((g): g is Item => !!g));
}

/**
 * HeroController slots (`{ skill, level, supports }`) for the hero side; null = an empty slot.
 * With the hero's sheet, levels include gear's `skill.level` (see `skillLevel`).
 */
export function socketsToSlots(s: Sockets, sheet?: StatSheet | null): ({ skill: string; level: number; supports: { gem: string; level: number }[] } | null)[] {
  return normalizeSockets(s).map((x) => (x.gem ? { skill: x.gem.gem!.id, level: skillLevel(x, sheet ?? null), supports: x.supports.filter((g): g is Item => !!g).map((g) => ({ gem: g.gem!.id, level: g.gem!.level })) } : null));
}

/**
 * A socketed skill's level: its gem's level plus the character's `skill.level` mods that fit
 * the skill's tags (gear: "+1 to the level of fire skill gems"), at most MAX_SKILL_LEVEL.
 */
export function skillLevel(socket: SkillSocket, sheet: StatSheet | null): number {
  const g = socket.gem?.gem;
  if (!g) return 0;
  const tags = SKILLS.has(g.id) ? (SKILLS.get(g.id).tags ?? []) : [];
  return Math.max(1, Math.min(MAX_SKILL_LEVEL, g.level + Math.round(sheet ? sheet.get('skill.level', tags) : 0)));
}

// ---------------------------------------------------------------- gem XP

/** A gem that just levelled (the shell shows a toast). */
export interface GemLevelUp {
  readonly slot: number;
  /** −1 for the skill gem, 0.. for a support link. */
  readonly link: number;
  readonly id: string;
  /** The gem's name in the player's language (a toast shows it). */
  readonly name: string;
  readonly level: number;
}

/** Where a gem stands: XP into its level, XP for the next, and whether it waits on the hero's level. */
export interface GemProgress {
  readonly level: number;
  readonly xp: number;
  /** XP from this level to the next (0 at the cap). */
  readonly next: number;
  /** 0..1 toward the next level. */
  readonly fraction: number;
  /** Hero level the next gem level needs (null at the cap). */
  readonly nextReq: number | null;
  /** Full XP, held back until the hero reaches `nextReq`. */
  readonly waiting: boolean;
  readonly max: boolean;
}

export function gemProgress(item: Item, heroLevel = Infinity): GemProgress | null {
  const g = item.gem;
  if (!g) return null;
  const max = g.level >= MAX_GEM_LEVEL;
  const next = max ? 0 : gemXpToNext(g.level);
  const xp = max ? 0 : Math.min(next, Math.max(0, g.xp ?? 0));
  const nextReq = max ? null : SCALING.gemLevelReq(g.level + 1);
  return { level: g.level, xp, next, fraction: next > 0 ? xp / next : 1, nextReq, waiting: !max && xp >= next && heroLevel < (nextReq ?? 0), max };
}

/**
 * One gem earns `xp` (PoE-style: a socketed gem earns what the hero earns). It levels while
 * it has the XP and the hero meets the next level's requirement; while the hero is too low
 * it keeps a full bar (XP beyond one level is not banked). Returns the same object when
 * nothing changed.
 */
export function gemWithXp(item: Item, xp: number, heroLevel: number): { item: Item; levels: number } {
  const g = item.gem;
  if (!g || !(xp > 0) || g.level >= MAX_GEM_LEVEL) return { item, levels: 0 };
  let level = g.level;
  let have = Math.max(0, g.xp ?? 0) + xp;
  let levels = 0;
  while (level < MAX_GEM_LEVEL && have >= gemXpToNext(level) && heroLevel >= SCALING.gemLevelReq(level + 1)) {
    have -= gemXpToNext(level);
    level++;
    levels++;
  }
  have = level >= MAX_GEM_LEVEL ? 0 : Math.min(have, gemXpToNext(level));
  const gem = { ...g, level, xp: Math.round(have) };
  return { item: { ...item, gem }, levels };
}

/** Every socketed gem (skills and supports) earns `xp`; returns the new sockets and the level-ups. */
export function addGemXp(s: Sockets, xp: number, heroLevel: number): { sockets: SkillSocket[]; levelled: GemLevelUp[] } {
  const levelled: GemLevelUp[] = [];
  const one = (item: Item | null, slot: number, link: number): Item | null => {
    if (!item?.gem) return item;
    const r = gemWithXp(item, xp, heroLevel);
    if (r.levels > 0) levelled.push({ slot, link, id: item.gem.id, name: itemName(item), level: r.item.gem!.level });
    return r.item;
  };
  const sockets = s.map((x) => ({ ...x, gem: one(x.gem, x.slot, -1), supports: (x.supports ?? []).map((g, k) => one(g, x.slot, k)) }));
  return { sockets, levelled };
}

/** `buildSkill` for a socket on a character (null for an empty slot). */
export function resolveSocket(socket: SkillSocket, sheet: StatSheet | null): ResolvedSkill | null {
  if (!socket.gem?.gem || !SKILLS.has(socket.gem.gem.id)) return null;
  const supports = socket.supports.filter((g): g is Item => !!g?.gem && SUPPORTS.has(g.gem.id)).map((g) => ({ gem: g.gem!.id, level: g.gem!.level }));
  return buildSkill(socket.gem.gem.id, supports, sheet ?? new StatSheet(), { level: skillLevel(socket, sheet) });
}

/** The skill panel's numbers: a pocket `npm run combat -- dps` (one target, no defences). */
export interface SkillNumbers {
  readonly id: string;
  /** The skill's name in the player's language. */
  readonly name: string;
  readonly level: number;
  readonly cost: number;
  readonly cooldown: number;
  /** Seconds per use after attack / cast speed. */
  readonly castTime: number;
  /** Seconds from one use to the next with the key held. */
  readonly period: number;
  readonly channel: boolean;
  /** Average damage of one hit (crits averaged in), 0 for skills that deal none. */
  readonly hit: number;
  /** Damage types of the hit, largest first. */
  readonly types: readonly string[];
  readonly hitsPerSecond: number;
  readonly dps: number;
  /** The weapon it can't be used without and the hero doesn't hold: it does nothing a second then. */
  readonly needs: NeededWeapon | null;
  readonly area: number;
  /** Projectiles per use (projectile skills), else 0. */
  readonly projectiles: number;
  readonly supports: readonly string[];
  readonly unsupported: readonly string[];
  readonly tags: readonly string[];
}

export function skillNumbers(socket: SkillSocket, sheet: StatSheet | null): SkillNumbers | null {
  const s = resolveSocket(socket, sheet);
  if (!s) return null;
  const d = s.delivery;
  const period = usePeriod(s);
  let uses = period > 0 ? 1 / period : 0;
  let scale = 1;
  if (s.channel) {
    uses = 1 / (d.kind === 'beam' ? Math.max(0.05, d.tick / s.speed) : Math.max(0.12, 0.3 / s.speed));
    scale = s.def.tickDamage ?? 1;
  } else if (d.kind === 'trap' && s.def.zone) {
    uses = 1 / Math.max(0.1, s.def.zone.tick);
    scale = s.def.tickDamage ?? 0.25;
  }
  let hit = 0;
  let types: string[] = [];
  if (s.damage) {
    const e = expectedHit(new StatQuery(sheet ?? new StatSheet(), s.mods), s.damage);
    hit = sumDamage(e.damage) * scale;
    types = (Object.entries(e.damage) as [string, number][])
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t);
  }
  const needs = sheet && missingWeapon(s.def.tags ?? [], sheet);
  const hitsPerSecond = s.damage && !needs ? uses * s.repeats : 0;
  return {
    id: s.id,
    name: gemName(s.id, false),
    level: s.level,
    cost: s.cost,
    cooldown: s.cooldown,
    castTime: s.castTime,
    period,
    channel: s.channel,
    hit,
    types,
    hitsPerSecond,
    dps: hit * hitsPerSecond,
    needs,
    area: s.area,
    projectiles: d.kind === 'projectile' ? d.count : 0,
    supports: s.supports,
    unsupported: s.unsupported,
    tags: s.tags,
  };
}
