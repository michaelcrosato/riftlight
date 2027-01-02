/**
 * Death recap: what hurt the hero, by whom, and what would have helped. It keeps what the level did
 * to them (by damage type and by source: the recap's tables) and each blow of the last seconds with
 * how it came (a slam, the ground they stood on, a poison still at work); as the hero falls it notes
 * what they had left to do about it (the flask, their resistances). `recap()` tells it: the last
 * seconds' causes, the worst first, and tips (`tipsOf`), each only where the numbers bear it out.
 * Fed from `hit` events.
 *
 * Its state keeps what names an attacker (a monster's genome, a boss's id and English name), never
 * the name in some language (docs/game/lang.md): `recap()` names them in today's language.
 */
import type { Actor } from '../actors/Actor';
import { AILMENTS } from '../combat/ailments';
import { physicalReduction, resistance, resistanceCap } from '../combat/damage';
import type { StatSheet } from '../core/mods';
import { SCALING } from '../core/scaling';
import type { DamageType, Delivery, Genome, Hit, HitResult } from '../core/types';
import { DAMAGE_TYPES } from '../core/types';
import { lang, t } from '../lang';
import { lineKey } from '../lang/area';
import { bossHint, bossNameShown, bossShortName } from '../lang/monsters';
import { ailmentName } from '../lang/skills';
import { monsterNameParts } from '../monsters/names';
import { monsterGems } from '../wire/hazards';
import { monsterName, unitOf } from '../wire/monsters';
import type { HeroPort } from './ports';

/** The recap's numbers: what counts as the last seconds, and what each tip asks of them before it is told. */
export const RECAP = {
  /** Seconds before the fall the recap looks at. */
  seconds: 5,
  /** Causes it lists. */
  causes: 3,
  /** A blow that took this much of all the hero can lose, at once, is one to roll through. */
  blow: 0.5,
  /** Standing in it: this share of the last seconds was the ground's (or one mechanic's). */
  ground: 0.4,
  /** So many attackers within so many seconds are a crowd. */
  crowd: { attackers: 4, seconds: 3 },
  /** Draughts unused though life had been under half this long (s): there was time to drink. */
  flask: { under: 0.5, seconds: 1.5 },
  /** One type did this share of it, and its resistance had `room` to grow; for physical hits, armour stopped under `armour`. */
  resist: { share: 0.5, room: 0.25, armour: 0.3 },
  /** Levels behind the monsters a hero must be: well over what one clear of each level on the way leaves (`npm run balance`'s XP curve: 4 behind at depth 10, 15 at 40). */
  behind: (depth: number) => 4 + 0.4 * depth,
} as const;

/** What names an attacker in any language: a monster's genome, or a boss (its id and English name). */
export type RecapWho = { readonly genome: Genome } | { readonly boss: { readonly id: string; readonly name: string } };

export interface RecapSource {
  /** What names it (absent: `name` is shown, as a line where it is one of `NAMELESS`). */
  who?: RecapWho;
  /** The attacker's key (kinds of monster add up under one). */
  name: string;
  total: number;
  hits: number;
}

/** A value of a tip's line: a count, a share shown as a percentage, or a damage type's name. */
export type RecapValue = number | { readonly share: number } | { readonly type: DamageType };

/** A tip as its line and what fills it: told when drawn (`recapTip`), as it names the controls of the device in use then. */
export interface RecapTip {
  readonly id: string;
  readonly values?: Readonly<Record<string, RecapValue>>;
}

export interface Recap {
  /** Damage taken per type this level. */
  byType: Record<DamageType, number>;
  total: number;
  hits: number;
  /** Biggest damage dealers, descending. */
  sources: { name: string; total: number; hits: number }[];
  killer: string | null;
  killingBlow: { total: number; type: DamageType; crit: boolean } | null;
  /** The last seconds: what they cost and the causes of it, the worst first ("Vexithas: blast", "Thorns"). */
  last: { seconds: number; total: number; causes: { label: string; type: DamageType; total: number }[] };
  /** What to do differently, the most telling first. */
  tips: RecapTip[];
  /** The designed boss the hero fell to, or fell fighting: its name and the hint for beating it. */
  hint: { boss: string; hint: string } | null;
}

/**
 * A tip in today's language, naming the controls of the device in use now (`{key:dodge}`): told
 * each time it is drawn, so a recap opened on a pad says Space once the keyboard is used.
 */
export function recapTip(tip: RecapTip): string {
  const values: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(tip.values ?? {})) values[k] = typeof v === 'number' ? v : 'share' in v ? percent(v.share) : t(lineKey('panel.death.type', v.type));
  return t(tip.id, values);
}

const percent = (v: number): string => lang().formatNumber(v, { style: 'percent', maximumFractionDigits: 0 });

/** What hit the hero when it has no name of its own: kept under these keys (snapshots hold them), shown as lines. */
const NAMELESS: Readonly<Record<string, string>> = { 'a monster': 'death.source.monster', 'the level': 'death.source.level', yourself: 'death.source.self' };
/** What of a level hurts by itself: its mechanics that do, and a fall (`death.cause.<id>`, `death.tip.<id>`). */
export const LEVEL_CAUSES = ['embers', 'thornweave', 'stormspire', 'bloodmoon', 'fall'] as const;
/** How a monster's blow came, when it was no plain one (`death.how.<how>`; an ailment is its own name). */
export const HOWS = ['slam', 'charge', 'shot', 'blast', 'ground', 'thorns'] as const;

/** What names an attacker, and the key it counts under (every monster of a kind under one, as its name does). */
function whoOf(hit: Hit): { name: string; who?: RecapWho } {
  const { source } = hit;
  if (!source) return { name: LEVEL_CAUSES.find((c) => hit.tags.includes(c)) ?? 'the level' };
  const unit = unitOf(source);
  if (unit?.boss) return { name: `boss:${unit.boss.id}`, who: { boss: { id: unit.boss.id, name: unit.boss.name } } };
  if (unit) {
    const p = monsterNameParts(unit.genome);
    return { name: `monster:${p.elite ?? ''}:${p.theme}:${p.body}`, who: { genome: unit.genome } };
  }
  if (source.faction === 'hero') return { name: 'yourself' }; // the hero's own blow (a skill's cost, a test)
  return { name: source.name ?? 'a monster' };
}

/** How each kind of a monster's attack comes ('': a plain blow). */
const HOW: Readonly<Record<Delivery['kind'], (typeof HOWS)[number] | ''>> = { strike: '', slam: 'slam', spikes: 'slam', dash: 'charge', projectile: 'shot', beam: 'shot', nova: 'blast', trap: 'blast', curse: '', summon: '', aura: '' };

/** How a blow came: what the hit says of itself, else by the skill it is of ('' for a plain one). */
function howOf({ tags, skill }: Hit): string {
  if (tags.includes('dot')) return skill ?? '';
  if (tags.includes('hazard')) return HOWS.find((h) => tags.includes(h)) ?? ''; // (`Hazards.hit`)
  if (skill === 'thorns') return skill;
  const gem = skill === undefined ? undefined : monsterGems(skill);
  return gem ? HOW[gem.delivery.kind] : '';
}

/** An attacker's name in the player's language. */
function shown(s: { readonly name: string; readonly who?: RecapWho }): string {
  if (s.who) return 'boss' in s.who ? bossNameShown(s.who.boss) : monsterName(s.who.genome);
  if ((LEVEL_CAUSES as readonly string[]).includes(s.name)) return t(lineKey('death.cause', s.name));
  return NAMELESS[s.name] ? t(NAMELESS[s.name]!) : s.name;
}

/** A cause as the list names it: who, and how when it was no plain blow. */
function causeShown(b: Pick<Blow, 'name' | 'who' | 'how'>): string {
  const who = b.who && 'boss' in b.who ? bossShortName(shown(b)) : shown(b);
  return b.how ? t('death.cause', { who, how: AILMENTS.has(b.how) ? ailmentName(b.how) : t(lineKey('death.how', b.how)) }) : who;
}

/** One blow of the last seconds. */
interface Blow {
  /** When, in seconds of play. */
  readonly at: number;
  readonly name: string;
  readonly who?: RecapWho;
  readonly how: string;
  /** The attacker's actor id (null: the level). */
  readonly by: number | null;
  readonly type: DamageType;
  readonly total: number;
  readonly crit: boolean;
  /** Of all the hero can lose (life and shield), the share they had before it, and the share it took. */
  readonly before: number;
  readonly took: number;
  /** What it did, by type. */
  readonly byType: HitResult['byType'];
  /** A direct hit's physical damage: as it came, the share the hero's armour took off it, and what landed (none of an ailment's: armour doesn't meet it). */
  readonly physical: readonly [came: number, stopped: number, landed: number];
}

type Resists = Readonly<Record<DamageType, readonly [has: number, cap: number]>>;

const resistsOf = (stats: StatSheet): Resists => Object.fromEntries(DAMAGE_TYPES.map((d) => [d, [resistance(stats, d), resistanceCap(stats, d)]])) as unknown as Resists;

/** What the hero had and could do as they fell. */
interface Fall {
  readonly at: number;
  /** Whole draughts in the flask; none while one was going down (one at a time). */
  readonly draughts: number;
  readonly rolls: boolean;
  /** Each type's resistance as the last blow met it, and the most gear can make it (physical: `Blow.physical`). */
  readonly resist: Resists;
  /** They had an energy shield beside their life. */
  readonly shield: boolean;
  readonly level: number;
  readonly depth: number;
  /** The boss they fell to or fell fighting (its id). */
  readonly boss: string | null;
}

/** `RecapTracker.save`. */
export interface RecapState {
  readonly byType: Record<DamageType, number>;
  readonly total: number;
  readonly hits: number;
  readonly sources: readonly RecapSource[];
  readonly blows: readonly Blow[];
  readonly fall: Fall | null;
}

export class RecapTracker {
  private byType = zero();
  private total = 0;
  private hits = 0;
  private readonly sources = new Map<string, RecapSource>();
  private blows: Blow[] = [];
  private fall: Fall | null = null;
  /** The sheet's resistances as the killing blow landed (what a fall ends, charges, counted): `fell` takes them. */
  private stood: Resists | null = null;

  /** What it has counted, as data (save-states). */
  save(): RecapState {
    return { byType: { ...this.byType }, total: this.total, hits: this.hits, sources: [...this.sources.values()].map((s) => ({ ...s })), blows: [...this.blows], fall: this.fall };
  }

  load(s: RecapState): void {
    this.byType = { ...s.byType };
    this.total = s.total;
    this.hits = s.hits;
    this.sources.clear();
    for (const x of s.sources) this.sources.set(x.name, { ...x });
    this.blows = [...s.blows];
    this.fall = s.fall;
  }

  reset(): void {
    this.byType = zero();
    this.total = 0;
    this.hits = 0;
    this.sources.clear();
    this.blows = [];
    this.fall = null;
    this.stood = null;
  }

  /** A hit the hero took at `at` (`hero`: as it has just left them, before they fall): what it took of them, however much more it was (`HitResult.spared`). */
  record(hit: Hit, result: HitResult, at: number, hero: Pick<HeroPort, 'actor' | 'vitals'>): void {
    const total = result.total - (result.spared ?? 0);
    if (total <= 0) return;
    const byType: Partial<Record<DamageType, number>> = {};
    let type: DamageType = 'physical';
    for (const d of DAMAGE_TYPES) {
      const v = ((result.byType[d] ?? 0) * total) / result.total;
      if (v > 0) byType[d] = v;
      this.byType[d] += v;
      if (v > (byType[type] ?? 0)) type = d;
    }
    this.total += total;
    this.hits++;
    // all they can have to lose: life (but what an aura holds of it) and a shield that stands before it
    const { stats } = hero.actor;
    const v = hero.vitals();
    const shield = stats.has('es.protectsMana') ? 0 : 1;
    const pool = Math.max(1, ((hero.actor as Partial<Actor>).unreservedLife ?? v.maxLife) + shield * v.maxEs);
    const lost = total - (result.mana ?? 0);
    const before = Math.min(1, (v.life + shield * v.es + lost) / pool);
    const came = hit.tags.includes('dot') ? 0 : (hit.damage.physical ?? 0);
    if (result.killed) this.stood = resistsOf(stats);
    const named = whoOf(hit);
    const s = this.sources.get(named.name) ?? { ...named, total: 0, hits: 0 };
    s.total += total;
    s.hits++;
    this.sources.set(named.name, s);
    while (this.blows.length && this.blows[0]!.at < at - RECAP.seconds) this.blows.shift();
    this.blows.push({
      ...named,
      at,
      how: howOf(hit),
      by: hit.source?.id ?? null,
      type,
      total,
      crit: result.crit,
      before,
      took: Math.min(before, lost / pool),
      byType,
      physical: [came, came > 0 ? physicalReduction(stats, came) : 0, came > 0 ? (byType.physical ?? 0) : 0],
    });
  }

  /** The hero falls at `depth`: what they had left to do about it. `boss`: the one they were fighting. */
  fell(at: number, hero: Pick<HeroPort, 'actor' | 'vitals' | 'flask'>, depth: number, boss: { readonly id: string } | null): void {
    const { stats, level } = hero.actor;
    const flask = hero.flask?.();
    const killer = this.blows.at(-1)?.who;
    this.fall = {
      at,
      draughts: flask && !flask.drinking ? flask.draughts : 0,
      rolls: !stats.has('cannotDodge'),
      resist: this.stood ?? resistsOf(stats),
      shield: hero.vitals().maxEs > 0 && !stats.has('es.protectsMana'),
      level,
      depth,
      boss: (killer && 'boss' in killer ? killer.boss.id : boss?.id) ?? null,
    };
  }

  /** The blows of the last seconds before `at`. */
  private within(at: number): Blow[] {
    return this.blows.filter((b) => b.at >= at - RECAP.seconds);
  }

  recap(): Recap {
    const { fall } = this;
    const last = this.blows.at(-1) ?? null;
    const blows = last ? this.within(fall?.at ?? last.at) : [];
    const causes = new Map<string, { label: string; type: DamageType; total: number }>();
    for (const b of blows) {
      const key = `${b.name}|${b.how}`;
      const c = causes.get(key) ?? { label: causeShown(b), type: b.type, total: 0 };
      c.total += b.total;
      causes.set(key, c);
    }
    return {
      byType: { ...this.byType },
      total: this.total,
      hits: this.hits,
      sources: [...this.sources.values()].sort((a, b) => b.total - a.total).slice(0, 4).map((s) => ({ name: shown(s), total: s.total, hits: s.hits })),
      killer: last ? shown(last) : null,
      killingBlow: last ? { total: last.total, type: last.type, crit: last.crit } : null,
      last: { seconds: RECAP.seconds, total: sum(blows), causes: [...causes.values()].sort((a, b) => b.total - a.total).slice(0, RECAP.causes) },
      tips: fall ? tipsOf(blows, fall) : [],
      hint: fall?.boss ? bossHint(fall.boss) : null,
    };
  }
}

/**
 * What would have helped, by the last seconds' blows and what the hero had: first what to do about
 * what did it (a level's hazard, the ground, one great blow, a crowd), then the flask, then what to
 * wear. Each is told only where the numbers say so; none at all is fine.
 */
function tipsOf(blows: readonly Blow[], fall: Fall): RecapTip[] {
  const last = blows.at(-1);
  if (!last) return [];
  const all = sum(blows);
  const share = (of: (b: Blow) => boolean) => sum(blows.filter(of)) / all;
  const tips: RecapTip[] = [];

  const struck = (b: Blow) => b.by !== null && b.name !== 'yourself' && b.how !== 'thorns' && !AILMENTS.has(b.how); // a monster's own blow, not its answer to the hero's
  const blow = Math.max(0, ...blows.filter(struck).map((b) => b.took));
  const hazard = LEVEL_CAUSES.find((c) => last.name === c || share((b) => b.name === c) >= RECAP.ground);
  const ground = share((b) => b.how === 'ground');
  const crowd = new Set(blows.filter((b) => struck(b) && b.at >= fall.at - RECAP.crowd.seconds).map((b) => b.by)).size;
  if (hazard) tips.push({ id: `death.tip.${hazard}` });
  else if (ground >= RECAP.ground) tips.push({ id: 'death.tip.ground', values: { share: { share: ground } } });
  else if (blow >= RECAP.blow && fall.rolls) tips.push({ id: fall.shield ? 'death.tip.blow_shield' : 'death.tip.blow', values: { share: { share: blow } } });
  else if (crowd >= RECAP.crowd.attackers) tips.push({ id: 'death.tip.crowd', values: { count: crowd, seconds: RECAP.crowd.seconds } });

  // under half since when: back from the fall to the blow that took them there
  let under = fall.at;
  for (const b of [...blows].reverse()) {
    if (b.before - b.took < RECAP.flask.under) under = b.at;
    if (b.before >= RECAP.flask.under) break;
  }
  if (fall.draughts > 0 && fall.at - under >= RECAP.flask.seconds) tips.push({ id: 'death.tip.flask', values: { count: fall.draughts } });

  const did = (d: DamageType) => blows.reduce((n, b) => n + (b.byType[d] ?? 0), 0) / all;
  const worst = DAMAGE_TYPES.reduce((a, b) => (did(b) > did(a) ? b : a));
  const most = did(worst);
  const [has, cap] = fall.resist[worst];
  if (worst !== 'physical' && most >= RECAP.resist.share && has <= cap - RECAP.resist.room) tips.push({ id: 'death.tip.resist', values: { type: { type: worst }, share: { share: most }, resist: { share: has }, cap: { share: cap } } });
  const physical = blows.reduce((n, b) => n + b.physical[2], 0) / all;
  const armour = blows.reduce((n, b) => n + b.physical[0] * b.physical[1], 0) / Math.max(1e-9, blows.reduce((n, b) => n + b.physical[0], 0));
  if (physical >= RECAP.resist.share && armour < RECAP.resist.armour) tips.push({ id: 'death.tip.armour', values: { share: { share: physical }, armour: { share: armour } } });

  const area = SCALING.monsterLevel(fall.depth);
  if (area - fall.level > RECAP.behind(fall.depth)) tips.push({ id: 'death.tip.behind', values: { area, level: fall.level } });
  return tips;
}

const sum = (blows: readonly Blow[]): number => blows.reduce((n, b) => n + b.total, 0);

function zero(): Record<DamageType, number> {
  return { physical: 0, fire: 0, cold: 0, lightning: 0, chaos: 0 };
}
