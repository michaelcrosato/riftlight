import { more } from '../../core/mods';
import { Registry } from '../../core/registry';
import type { DamageType, SkillDef } from '../../core/types';
import type { SkillGem } from '../../skills/types';

/**
 * Monster skills as core `SkillDef`s (combat runs them like any skill) plus what a brain
 * needs: range, role and a telegraph. `anim` names a generated monster clip; its hit frame
 * (clip.userData.hit) is when combat applies the effects.
 */
export interface TelegraphSpec {
  readonly shape: 'circle' | 'cone' | 'line';
  /** Circle radius / cone length / line length (m, scaled by the monster's size). */
  readonly size: number;
  /** Cone angle (deg) or line width (m). */
  readonly width?: number;
  /** Where it's drawn: at the caster, or at the target's position. */
  readonly at: 'self' | 'target';
}

/** `antic`: something it does that is no attack and touches nobody (a clip with its time): its own brain asks for it. */
export type SkillRole = 'melee' | 'ranged' | 'charge' | 'leap' | 'summon' | 'explode' | 'support' | 'area' | 'antic';

export interface MonsterSkillDef extends SkillDef {
  readonly role: SkillRole;
  /** Use when the target is within [minRange, range] (m). */
  readonly range: number;
  readonly minRange?: number;
  readonly telegraph?: TelegraphSpec;
  /** Looping clip to hold during the delivery (charge run). */
  readonly loopAnim?: string;
  /** The monster dies when it fires (bombers). */
  readonly selfDestruct?: boolean;
  /** Where an area lands: round the monster (default), or on what it aims at. */
  readonly target?: SkillGem['target'];
  /** Its own look (default: its element's). */
  readonly look?: SkillGem['look'];
  /** Knits this share of the worst hurt ally's life within its range (menders): used only while one is hurt. */
  readonly mend?: number;
}

const dmg = (type: DamageType, lo: number, hi: number) => ({ kind: 'damage' as const, base: { [type]: [lo, hi] as [number, number] } });

const S = (s: Omit<MonsterSkillDef, 'cost' | 'description'> & { description?: string }): MonsterSkillDef => ({ cost: 0, description: s.description ?? s.name, ...s });

/** An antic: the clip of its name, `seconds` to the clip's hit frame. */
function antic(id: string, anim: string, seconds: number): MonsterSkillDef {
  return S({ id, name: anim, tags: ['antic'], role: 'antic', range: 0, cooldown: 0, castTime: seconds, anim, delivery: { kind: 'aura', radius: 0 }, effects: [] });
}

export const MONSTER_SKILLS = new Registry<MonsterSkillDef>('monster skills', [
  S({ id: 'bite', name: 'Bite', tags: ['attack', 'melee'], role: 'melee', range: 1.0, cooldown: 1.1, castTime: 0.6, anim: 'Bite', delivery: { kind: 'strike', range: 1.0, arc: 70 }, effects: [dmg('physical', 4, 7), { kind: 'ailment', ailment: 'bleed', chance: 0.1 }] }),
  S({ id: 'claw', name: 'Claw Swipe', tags: ['attack', 'melee'], role: 'melee', range: 1.15, cooldown: 1.2, castTime: 0.65, anim: 'Claw', delivery: { kind: 'strike', range: 1.15, arc: 120 }, effects: [dmg('physical', 4, 8)] }),
  S({ id: 'swing', name: 'Weapon Swing', tags: ['attack', 'melee'], role: 'melee', range: 1.4, cooldown: 1.4, castTime: 0.75, anim: 'Claw', delivery: { kind: 'strike', range: 1.4, arc: 110 }, effects: [dmg('physical', 6, 10), { kind: 'knockback', force: 2 }] }),
  S({ id: 'slam', name: 'Ground Slam', tags: ['attack', 'melee', 'area'], role: 'area', range: 1.8, cooldown: 5, castTime: 1.1, anim: 'Slam', delivery: { kind: 'slam', radius: 2.2, delay: 0 }, effects: [dmg('physical', 9, 14), { kind: 'knockback', force: 5 }, { kind: 'particles', preset: 'impact', count: 20 }], telegraph: { shape: 'circle', size: 2.2, at: 'self' } }),
  S({ id: 'spikes', name: 'Row of Spikes', tags: ['attack', 'area'], role: 'ranged', range: 6, minRange: 2, cooldown: 7, castTime: 1.1, anim: 'Slam', delivery: { kind: 'spikes', length: 7, width: 1.8, count: 7, every: 0.09 }, effects: [dmg('physical', 9, 14), { kind: 'knockback', force: 3 }], telegraph: { shape: 'line', size: 7, width: 1.8, at: 'self' }, look: { color: 'mist', glow: ['sand'], burst: 'impactSmall', sound: { cast: 'swing', impact: 'explode', hit: 'hit' }, shake: 0.2 } }),
  S({ id: 'charge', name: 'Charge', tags: ['attack', 'melee', 'movement', 'charge'], role: 'charge', range: 8, minRange: 3, cooldown: 6, castTime: 0.8, anim: 'ChargeWindup', loopAnim: 'Charge', delivery: { kind: 'dash', distance: 8, hitWidth: 1 }, effects: [dmg('physical', 8, 13), { kind: 'knockback', force: 7 }], telegraph: { shape: 'line', size: 8, width: 2.3, at: 'self' } }),
  S({ id: 'leap', name: 'Pounce', tags: ['attack', 'melee', 'area', 'movement'], role: 'leap', range: 6.5, minRange: 2.5, cooldown: 5, castTime: 0.9, anim: 'Leap', delivery: { kind: 'slam', radius: 1.5, delay: 0 }, effects: [dmg('physical', 7, 11), { kind: 'knockback', force: 3 }], telegraph: { shape: 'circle', size: 1.5, at: 'target' } }),
  S({ id: 'tailwhip', name: 'Tail Whip', tags: ['attack', 'melee', 'area'], role: 'melee', range: 1.6, cooldown: 4, castTime: 0.8, anim: 'TailWhip', delivery: { kind: 'strike', range: 1.6, arc: 240 }, effects: [dmg('physical', 6, 9), { kind: 'knockback', force: 4 }, { kind: 'ailment', ailment: 'poison', chance: 0.2 }] }),
  S({ id: 'spit', name: 'Acid Spit', tags: ['attack', 'projectile', 'chaos'], role: 'ranged', range: 8, minRange: 2, cooldown: 2.2, castTime: 0.7, anim: 'Spit', delivery: { kind: 'projectile', speed: 9, count: 1, spread: 0, pierce: 0, chain: 0, range: 10 }, effects: [dmg('chaos', 4, 7), { kind: 'ailment', ailment: 'poison', chance: 0.3 }] }),
  S({ id: 'firebolt', name: 'Firebolt', tags: ['spell', 'projectile', 'fire'], role: 'ranged', range: 9, minRange: 3, cooldown: 2, castTime: 0.8, anim: 'Cast', delivery: { kind: 'projectile', speed: 10, count: 1, spread: 0, pierce: 0, chain: 0, range: 11 }, effects: [dmg('fire', 5, 9), { kind: 'ailment', ailment: 'ignite', chance: 0.2 }, { kind: 'light', color: 0xef7d57, intensity: 2, radius: 3, duration: 0.6 }] }),
  S({ id: 'frostbolt', name: 'Frost Shard', tags: ['spell', 'projectile', 'cold'], role: 'ranged', range: 9, minRange: 3, cooldown: 2, castTime: 0.8, anim: 'Cast', delivery: { kind: 'projectile', speed: 9, count: 3, spread: 18, pierce: 0, chain: 0, range: 10 }, effects: [dmg('cold', 3, 6), { kind: 'ailment', ailment: 'chill', chance: 0.4 }] }),
  S({ id: 'sparkbolt', name: 'Spark', tags: ['spell', 'projectile', 'lightning'], role: 'ranged', range: 9, minRange: 3, cooldown: 1.8, castTime: 0.7, anim: 'Cast', delivery: { kind: 'projectile', speed: 12, count: 1, spread: 0, pierce: 0, chain: 2, range: 11 }, effects: [dmg('lightning', 2, 11), { kind: 'ailment', ailment: 'shock', chance: 0.2 }] }),
  S({ id: 'voidbolt', name: 'Void Orb', tags: ['spell', 'projectile', 'chaos'], role: 'ranged', range: 9, minRange: 3, cooldown: 2.4, castTime: 0.9, anim: 'Cast', delivery: { kind: 'projectile', speed: 6, count: 1, spread: 0, pierce: 1, chain: 0, range: 11 }, effects: [dmg('chaos', 6, 10)] }),
  S({ id: 'nova', name: 'Nova', tags: ['spell', 'area'], role: 'area', range: 3, cooldown: 6, castTime: 1.0, anim: 'Cast', delivery: { kind: 'nova', radius: 3.2 }, effects: [dmg('fire', 6, 10), { kind: 'particles', preset: 'sparkle', count: 30 }], telegraph: { shape: 'circle', size: 3.2, at: 'self' } }),
  S({ id: 'snipe', name: 'Snipe', tags: ['attack', 'projectile'], role: 'ranged', range: 14, minRange: 5, cooldown: 3.5, castTime: 1.3, anim: 'Spit', delivery: { kind: 'projectile', speed: 20, count: 1, spread: 0, pierce: 1, chain: 0, range: 16 }, effects: [dmg('physical', 10, 15)], telegraph: { shape: 'line', size: 14, width: 1.1, at: 'self' } }), // (as wide as the shot is to whoever stands in its way)
  S({ id: 'summon', name: 'Call Minions', tags: ['spell', 'minion'], role: 'summon', range: 14, cooldown: 9, castTime: 1.4, anim: 'Summon', delivery: { kind: 'summon', genome: 'minion', count: 3, duration: 20 }, effects: [{ kind: 'particles', preset: 'smoke', count: 16 }] }),
  S({ id: 'explode', name: 'Detonate', tags: ['attack', 'area', 'fire'], role: 'explode', range: 1.6, cooldown: 99, castTime: 1.0, anim: 'Explode', selfDestruct: true, delivery: { kind: 'nova', radius: 2.6 }, effects: [dmg('fire', 12, 18), { kind: 'knockback', force: 6 }, { kind: 'particles', preset: 'impact', count: 40 }], telegraph: { shape: 'circle', size: 2.6, at: 'self' } }),
  S({ id: 'ward', name: 'Warding Pulse', tags: ['spell', 'aura'], role: 'support', range: 12, cooldown: 8, castTime: 0.9, anim: 'Cast', delivery: { kind: 'aura', radius: 6 }, effects: [{ kind: 'buff', mods: [{ stat: 'damage', kind: 'inc', value: 0.25 }, { stat: 'armour', kind: 'flat', value: 30 }], duration: 6, target: 'allies' }] }),
  S({ id: 'mend', name: 'Mend', tags: ['spell'], role: 'support', range: 13, cooldown: 5, castTime: 1.5, anim: 'Summon', delivery: { kind: 'aura', radius: 9 }, effects: [], mend: 0.35 }),
  S({ id: 'hex', name: 'Hex of Lead', tags: ['spell', 'curse', 'area'], role: 'area', range: 11, minRange: 2, cooldown: 7, castTime: 1.2, anim: 'Cast', target: 'aim', delivery: { kind: 'curse', radius: 2.2 }, effects: [{ kind: 'curse', mods: [more('move.speed', -0.3), more('action.speed', -0.15)], duration: 4, color: 'plum' }], telegraph: { shape: 'circle', size: 2.2, at: 'target' }, look: { color: 'plum', glow: ['plum', 'mist'], burst: 'hex', sound: { cast: 'cast', impact: 'hex' } } }),
  S({ id: 'mortar', name: 'Mortar', tags: ['attack', 'area', 'fire'], role: 'ranged', range: 12, minRange: 3.5, cooldown: 3.6, castTime: 1.1, anim: 'Spit', target: 'aim', delivery: { kind: 'slam', radius: 1.6, delay: 0.35 }, effects: [dmg('fire', 9, 15), { kind: 'ailment', ailment: 'ignite', chance: 0.15 }, { kind: 'knockback', force: 3 }], telegraph: { shape: 'circle', size: 1.6, at: 'target' }, look: { color: 'orange', shape: 'rock', glow: ['sand', 'orange', 'red'], burst: 'fire', sound: { cast: 'cast', impact: 'explode' }, light: { color: 'orange', intensity: 4, radius: 4 }, shake: 0.15 } }),
  // what the bosses' signature attacks borrow (`bosses/attacks.ts`): a burst of their own element round them, a shot of wind, and
  // the bare motion where the attack's pattern is all there is
  ...(
    [
      ['nova-cold', 'Ice Nova', 'cold'],
      ['nova-lightning', 'Lightning Nova', 'lightning'],
      ['nova-chaos', 'Void Nova', 'chaos'],
      ['nova-physical', 'Cutting Wind', 'physical'],
    ] as const
  ).map(([id, name, type]) =>
    S({ id, name, tags: ['spell', 'area', type], role: 'area', range: 3, cooldown: 6, castTime: 1.0, anim: 'Cast', delivery: { kind: 'nova', radius: 3.2 }, effects: [dmg(type, 6, 10), { kind: 'particles', preset: 'sparkle', count: 30 }], telegraph: { shape: 'circle', size: 3.2, at: 'self' } }),
  ),
  S({ id: 'gale-shot', name: 'Blast of Wind', tags: ['attack', 'projectile'], role: 'ranged', range: 8, minRange: 2, cooldown: 2.2, castTime: 0.7, anim: 'Spit', delivery: { kind: 'projectile', speed: 9, count: 1, spread: 0, pierce: 0, chain: 0, range: 10 }, effects: [dmg('physical', 4, 7)] }),
  S({ id: 'gesture', name: 'Gesture', tags: ['spell', 'area'], role: 'area', range: 5, cooldown: 6, castTime: 1.0, anim: 'Cast', delivery: { kind: 'nova', radius: 3.2 }, effects: [{ kind: 'particles', preset: 'sparkle', count: 30 }] }),
  S({ id: 'beckon', name: 'Beckon', tags: ['spell', 'minion'], role: 'summon', range: 14, cooldown: 9, castTime: 1.4, anim: 'Summon', delivery: { kind: 'summon', genome: 'minion', count: 0, duration: 20 }, effects: [{ kind: 'particles', preset: 'smoke', count: 16 }] }),
  // the Hoarder's (brains/hoarder.ts): each as long as its clip, its `castTime` the clip's hit frame
  antic('rummage', 'Rummage', 1.4),
  antic('startle', 'Startle', 0.47),
  antic('puff', 'Puff', 1.17),
  antic('tear', 'Tear', 1.2),
  antic('squeeze', 'Squeeze', 2.23),
]);

/**
 * The sign of an attack that has none of its own, where every blow is a heavy one (a boss's): the way of what it
 * throws, and for a swing the half circle before it. Its aim is fixed as the sign goes down, and a narrower arc
 * is left by whoever only walks on round it.
 */
export function heavySign({ delivery: d, effects, range }: MonsterSkillDef): TelegraphSpec | null {
  if (!effects.some((e) => e.kind === 'damage')) return null;
  if (d.kind === 'strike') return { shape: 'cone', size: d.range, width: Math.max(180, d.arc), at: 'self' };
  if (d.kind !== 'projectile') return null;
  return d.count > 1 ? { shape: 'cone', size: range, width: d.spread + 12, at: 'self' } : { shape: 'line', size: range, width: 1.1, at: 'self' };
}

/** Element bolt for a theme. */
export function boltFor(tags: readonly string[]): string {
  if (tags.some((t) => t === 'fire' || t === 'blood')) return 'firebolt';
  if (tags.some((t) => t === 'ice' || t === 'water' || t === 'crystal')) return 'frostbolt';
  if (tags.some((t) => t === 'storm' || t === 'construct')) return 'sparkbolt';
  return 'voidbolt';
}
