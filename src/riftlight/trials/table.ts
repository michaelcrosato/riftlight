/**
 * Every trial (docs/game/trials.md), by kind. A trial is a stretch of a designed level: which
 * level, what it is about, where the hero starts and as whom. Its name and its goal are lines
 * (`lang/trials.ts`: `trial.<words>.name` and `.goal`, the goal at most 60 characters in English:
 * 52in1's tag shows it).
 *
 * Tune one with its set-up only (the hero, its level, the `tuning`, the placement, which packs),
 * never the game's balance, and measure it again: `npm run trial -- check <id>` plays it as a decent
 * player and idle on six seeds. A goal suits when the bot reaches it with a third to a half of the
 * time to spare, and standing still never does.
 */
import { Registry } from '../core/registry';
import type { TrialSpec } from './types';

const boss = { boss: true } as const;
/** A duel's stage: the boss of `depth` in its arena, nobody else about. */
const duel = (depth: number, back = 9) => ({ depth, target: boss, back, alone: true });

export const TRIALS = new Registry<TrialSpec>('trial', [
  // ---------------------------------------------------------------- moments: seconds, no buildup
  { id: 'vorgath', words: 'duel', kind: 'moment', verb: 'defeat', seconds: 15, hero: 'wanderer', level: 3, tuning: { playerDamage: 4 }, stages: [duel(1, 7)], aim: { is: 'defeat' } },
  { id: 'crypt-hall', kind: 'moment', verb: 'defeat', seconds: 12, hero: 'wanderer', level: 2, tuning: { playerDamage: 1.7 }, stages: [{ depth: 2, target: { packs: [0, 1] }, back: 6 }], aim: { is: 'defeat' } },
  { id: 'skraal', words: 'hold', kind: 'moment', verb: 'survive', seconds: 15, hero: 'wanderer', level: 5, tuning: { enemyDamage: 3 }, stages: [duel(3, 6)], aim: { is: 'survive' } },
  { id: 'gale-escape', kind: 'moment', verb: 'escape', seconds: 6, hero: 'wanderer', level: 2, stages: [{ depth: 3, target: { packs: [0] }, back: 6 }], aim: { is: 'reach', spot: { x: 76.5, z: 3.5 } } },
  { id: 'thorn-fire', kind: 'moment', verb: 'defeat', seconds: 12, hero: 'ember', level: 9, tuning: { playerDamage: 3, playerLife: 3, enemyLife: 1.6 }, stages: [{ depth: 5, target: { packs: [3] }, back: 9 }], aim: { is: 'defeat' } },
  { id: 'ice-run', kind: 'moment', verb: 'reach', seconds: 12, hero: 'frost', level: 7, stages: [{ depth: 4, target: { packs: [1] }, back: 12 }], aim: { is: 'reach', spot: { on: 22 } } },
  { id: 'pylon-storm', words: 'hold', kind: 'moment', verb: 'dodge', seconds: 12, hero: 'storm', level: 11, tuning: { enemyDamage: 1.6 }, stages: [duel(6, 8)], aim: { is: 'survive' } },
  { id: 'bog-bombers', kind: 'moment', verb: 'shoot', seconds: 12, hero: 'archer', level: 13, tuning: { playerDamage: 0.65 }, stages: [{ depth: 7, target: { packs: [0] }, back: 11 }], aim: { is: 'defeat' } },
  { id: 'gate-run', kind: 'moment', verb: 'reach', seconds: 12, hero: 'blade', level: 17, tuning: { playerLife: 4 }, stages: [{ depth: 9, target: { packs: [1] }, back: 10 }], aim: { is: 'reach', spot: { on: 26 } } },
  { id: 'blood-tide', words: 'hunt', kind: 'moment', verb: 'defeat', seconds: 15, hero: 'blade', level: 19, tuning: { playerDamage: 1, playerLife: 4, enemyLife: 3 }, stages: [{ depth: 10, target: { packs: [0, 1, 15] }, back: 8 }], aim: { is: 'kills', n: 12 } },
  { id: 'hollow-star', words: 'hold', kind: 'moment', verb: 'dodge', seconds: 12, hero: 'archer', level: 21, tuning: { playerLife: 2 }, stages: [duel(11, 8)], aim: { is: 'survive' } },
  { id: 'ruin-run', kind: 'moment', verb: 'escape', seconds: 12, hero: 'warden', level: 23, tuning: { playerLife: 4 }, stages: [{ depth: 12, target: { packs: [0] }, back: 6 }], aim: { is: 'reach', spot: { on: 26 } } },
  { id: 'bone-army', kind: 'moment', verb: 'defeat', seconds: 15, hero: 'summoner', level: 15, tuning: { playerDamage: 1.32, playerLife: 3 }, stages: [{ depth: 8, target: { packs: [2, 0] }, back: 8 }], aim: { is: 'defeat' } },
  { id: 'gold-dash', kind: 'moment', verb: 'collect', seconds: 12, hero: 'wanderer', level: 3, stages: [{ depth: 1, target: { packs: [0] }, back: 14 }], aim: { is: 'gold', target: 60, piles: 24 } },
  // ---------------------------------------------------------------- short: a duel or a small level, 2½ minutes
  { id: 'clear-embers', words: 'clear', kind: 'short', verb: 'defeat', seconds: 150, hero: 'wanderer', level: 3, tuning: { enemyLife: 1.13 }, stages: [{ depth: 1, target: boss }], aim: { is: 'clear' } },
  { id: 'duel-nyx-hollow', words: 'duel', kind: 'short', verb: 'defeat', seconds: 150, hero: 'ember', level: 5, tuning: { playerDamage: 0.44, playerLife: 1.69, enemyLife: 4 }, stages: [duel(2)], aim: { is: 'defeat' } },
  { id: 'duel-kryssa', words: 'duel', kind: 'short', verb: 'defeat', seconds: 150, hero: 'blade', level: 9, tuning: { playerDamage: 0.8, playerLife: 4, enemyDamage: 0.6, enemyLife: 4 }, stages: [duel(4)], aim: { is: 'defeat' } },
  { id: 'duel-bramblemaw', words: 'duel', kind: 'short', verb: 'defeat', seconds: 150, hero: 'ember', level: 11, tuning: { playerDamage: 0.74, playerLife: 4, enemyLife: 4 }, stages: [duel(5)], aim: { is: 'defeat' } },
  { id: 'duel-volthorn', words: 'duel', kind: 'short', verb: 'defeat', seconds: 150, hero: 'archer', level: 13, tuning: { playerDamage: 0.9, playerLife: 3, enemyLife: 2.7 }, stages: [duel(6)], aim: { is: 'defeat' } },
  { id: 'duel-gulgoth', words: 'duel', kind: 'short', verb: 'defeat', seconds: 150, hero: 'frost', level: 15, tuning: { playerDamage: 1.3, playerLife: 4, enemyLife: 2.93 }, stages: [duel(7)], aim: { is: 'defeat' } },
  { id: 'duel-aurelion', words: 'duel', kind: 'short', verb: 'defeat', seconds: 150, hero: 'summoner', level: 11, tuning: { playerDamage: 1.3, playerLife: 4, enemyDamage: 0.7, enemyLife: 3.3 }, stages: [duel(8)], aim: { is: 'defeat' } },
  { id: 'duel-xal-vey', words: 'duel', kind: 'short', verb: 'defeat', seconds: 150, hero: 'storm', level: 19, tuning: { playerDamage: 0.25, playerLife: 4 }, stages: [duel(9)], aim: { is: 'defeat' } },
  { id: 'duel-korrak', words: 'duel', kind: 'short', verb: 'defeat', seconds: 150, hero: 'warden', level: 25, tuning: { playerDamage: 1.7, playerLife: 4, enemyDamage: 0.7 }, stages: [duel(12)], aim: { is: 'defeat' } },
  { id: 'bounty', words: 'hunt', kind: 'short', verb: 'defeat', seconds: 120, hero: 'archer', level: 7, stages: [{ depth: 3, target: { packs: [0] } }], aim: { is: 'kills', n: 30 } },
  // ---------------------------------------------------------------- medium: a level, 5 minutes
  { id: 'clear-gloom', words: 'clear', kind: 'medium', verb: 'defeat', seconds: 300, hero: 'ember', level: 6, tuning: { playerDamage: 0.4, playerLife: 2.4, enemyLife: 4 }, stages: [{ depth: 2, target: boss }], aim: { is: 'clear' } },
  { id: 'clear-frostglass', words: 'clear', kind: 'medium', verb: 'defeat', seconds: 300, hero: 'blade', level: 10, tuning: { playerDamage: 1.15, playerLife: 4, enemyDamage: 0.6, enemyLife: 4 }, stages: [{ depth: 4, target: boss }], aim: { is: 'clear' } },
  { id: 'clear-echoes', words: 'clear', kind: 'medium', verb: 'defeat', seconds: 300, hero: 'storm', level: 18, tuning: { playerLife: 4, enemyDamage: 0.6, enemyLife: 3.33 }, stages: [{ depth: 8, target: boss }], aim: { is: 'clear' } },
  // ---------------------------------------------------------------- long: 10 minutes
  { id: 'boss-rush', kind: 'long', verb: 'defeat', seconds: 600, hero: 'archer', level: 14, tuning: { playerDamage: 0.5, playerLife: 4, enemyDamage: 0.6, enemyLife: 1.65 }, stages: [1, 2, 4, 5, 6].map((depth) => duel(depth)), aim: { is: 'bosses' } },
  { id: 'first-descent', kind: 'long', verb: 'defeat', seconds: 600, hero: 'archer', level: 9, tuning: { playerLife: 1.6 }, stages: [1, 2, 3].map((depth) => ({ depth, target: boss })), aim: { is: 'bosses' } },
]);
