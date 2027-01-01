/**
 * The heroes trials are played with (docs/game/trials.md): each a way of fighting made of gems, a
 * weapon and little else, so a trial shows skills a player may not have found yet. The same on every
 * copy: nothing in them is rolled from the run's seed.
 */
import { flat, inc, type Mod } from '../core/mods';
import { Registry } from '../core/registry';
import { Rng } from '../core/rng';
import type { Item, SaveData } from '../core/types';
import { NORMAL, sanitizeTuning } from '../game/difficulty';
import { newSave } from '../game/save';
import { rollItem } from '../loot/generate';
import { emptySockets, gemItem } from '../loot/sockets';
import type { TrialHero, TrialSpec } from './types';

export const TRIAL_HEROES = new Registry<TrialHero>('trial hero', [
  // the hero every run starts as
  { id: 'wanderer', gems: [['cleave'], ['frost-nova'], ['dash'], ['war-cry']], weapon: 'rusted-blade' },
  { id: 'blade', gems: [['cleave', 'multistrike', 'melee-physical'], ['whirlwind', 'increased-area'], ['leap-slam', 'stun'], ['war-cry']], weapon: 'greatsword' },
  { id: 'ember', gems: [['fireball', 'lmp', 'added-fire'], ['flame-wall', 'burning-damage'], ['meteor', 'increased-area'], ['blink']], weapon: 'driftwood-wand', offhand: 'twig-focus' },
  { id: 'frost', gems: [['ice-spear', 'pierce', 'added-cold'], ['frost-nova', 'increased-area'], ['frost-mine'], ['blink']], weapon: 'gnarled-staff' },
  { id: 'storm', gems: [['arc', 'lightning-penetration', 'added-lightning'], ['storm-call', 'increased-area'], ['searing-beam'], ['blink']], weapon: 'driftwood-wand', offhand: 'twig-focus' },
  { id: 'archer', gems: [['split-arrow', 'pierce', 'faster-attacks'], ['rain-of-arrows', 'increased-area'], ['explosive-arrow'], ['dash']], weapon: 'short-bow', offhand: 'hide-quiver' },
  { id: 'warden', gems: [['ground-slam', 'melee-physical', 'increased-area'], ['shield-charge', 'knockback'], ['molten-shell'], ['enduring-cry']], weapon: 'club', offhand: 'kite-shield', mods: [inc('armour', 0.5)] },
  { id: 'summoner', gems: [['summon-skeletons', 'minion-damage', 'minion-speed'], ['chaos-bolt', 'faster-casting'], ['vulnerability'], ['blink']], weapon: 'stone-sceptre', offhand: 'buckler', mods: [inc('minion.life', 0.5)] },
]);

/**
 * What every ready-made hero has beyond its level: mana that keeps its skills going, for a trial is
 * over before a player could find gear or gems that do.
 */
const SUSTAIN = [flat('mana', 60), flat('mana.regen', 10)];

/** What `hero` has beyond its level, its gems and its weapon. */
export const heroMods = (hero: TrialHero): readonly Mod[] => [...SUSTAIN, ...(hero.mods ?? [])];

/** A gem's level for its hero's: gems found on the way lag behind. */
const GEMS_LAG = 0.6;

/** `hero`'s gems and what it holds, at a hero's `level`: the same items every time. */
export function heroOutfit(hero: TrialHero, level: number): Pick<SaveData['hero'], 'skills' | 'equipment'> {
  const rng = new Rng(`trial:${hero.id}`);
  const gem = (id: string): Item => gemItem(rng.fork(id), id, Math.max(1, Math.min(20, Math.ceil(level * GEMS_LAG))));
  const worn = (base: string): Item => rollItem(rng.fork(`worn:${base}`), { itemLevel: level, base, rarity: 'normal' });
  return {
    skills: emptySockets().map((s, i) => {
      const [skill, ...supports] = hero.gems[i] ?? [];
      return skill ? { ...s, gem: gem(skill), supports: s.supports.map((_, k) => (supports[k] ? gem(supports[k]!) : null)) } : s;
    }),
    equipment: { weapon: worn(hero.weapon), ...(hero.offhand ? { offhand: worn(hero.offhand) } : {}) },
  };
}

/** A trial's run: a save of its own with the hero as the trial wants it (never one of the player's slots). */
export function trialSave(trial: TrialSpec, seed: number): SaveData {
  const save = newSave(seed);
  save.hero.level = trial.level;
  save.difficulty = sanitizeTuning({ ...NORMAL, ...trial.tuning });
  Object.assign(save.hero, heroOutfit(TRIAL_HEROES.get(trial.hero), trial.level));
  return save;
}
