/**
 * What the hero raises, with bodies of the monsters' own making (`Combat.minionBody`): a skeleton
 * with a cleaver and a hooded spectre, built from fixed genomes, in bone and a cold cyan no enemy
 * wears, so a crowd still says who is whose. They walk, swing and cast with their plan's clips.
 */
import { Group } from 'three/webgpu';
import { PALETTE } from '../../engine/palette';
import type { MinionBody } from '../combat/minions';
import { Rng } from '../core/rng';
import type { Genome } from '../core/types';
import { buildMonster, generateGenome, type GenomeOptions, MonsterRuntime, MonsterSkins } from '../monsters';

const PALETTES = {
  // (a body no paler than this: `boneColour` darkens the skull of a pale one)
  minion: { primary: 0x8296aa, secondary: PALETTE.slate, accent: PALETTE.teal, glow: PALETTE.cyan, dark: PALETTE.ink },
  spectre: { primary: PALETTE.navy, secondary: PALETTE.teal, accent: PALETTE.cyan, glow: PALETTE.cyan, dark: PALETTE.night },
} as const;

const RAISED: Readonly<Record<keyof typeof PALETTES, GenomeOptions>> = {
  minion: {
    plan: 'biped',
    archetype: 'skirmisher',
    tags: ['undead'],
    genes: { girth: 0.12, headSize: 0.55, legLength: 0.6, armLength: 0.65, posture: 0.7 },
    parts: { head: 'head.skull', eyes: 'eye.pair', back: 'back.bones', weapon: 'weapon.blade', jaw: null, horns: null, helm: null, shoulders: null, tail: null, core: null, wings: null, hands: null, feet: null },
    elite: [],
  },
  spectre: {
    plan: 'floater',
    archetype: 'caster',
    tags: ['void', 'undead'],
    genes: { headSize: 0.55, tentacles: 0.7, hover: 0.5 },
    parts: { head: 'head.wraith', eyes: 'eye.pair', horns: null, helm: null, back: null, wings: null, core: null, tail: null, jaw: null, shoulders: null },
    elite: [],
  },
};
/** Heads stand about this high (the hero's is 1.75 m), and what plays as they strike. */
const TALL = { minion: 1.35, spectre: 1.5 } as const;
const STRIKE = { minion: 'Claw', spectre: 'Cast' } as const;

/** Their merged meshes, for every level: two bodies, whoever raises them. */
const SKINS = new MonsterSkins();

const genomes = new Map<string, Genome>();
function genomeOf(kind: keyof typeof RAISED): Genome {
  let g = genomes.get(kind);
  if (!g) {
    const made = generateGenome(new Rng('raised').fork(kind), { ...RAISED[kind], depth: 1, rank: 'normal' });
    const height = buildMonster({ ...made, scale: 1 }).height;
    genomes.set(kind, (g = { ...made, palette: PALETTES[kind], scale: TALL[kind] / height }));
  }
  return g;
}

/** A body for a raised `genome` ('minion', 'spectre'); null for one this makes none for. */
export function raisedBody(genome: string): MinionBody | null {
  if (!Object.hasOwn(RAISED, genome)) return null;
  const kind = genome as keyof typeof RAISED;
  const built = buildMonster(genomeOf(kind), { whole: true, skins: SKINS });
  const runtime = new MonsterRuntime(built);
  const root = new Group();
  root.add(built.object);
  let swinging = false;
  return {
    root,
    update(dt, { speed, swing }) {
      if (swing > 0 && !swinging) runtime.play(STRIKE[kind], { fade: 0.05, rate: 1.6, restart: true });
      else if (swing <= 0 && (!swinging || built.clipInfo(runtime.clip)?.loop)) runtime.locomote(speed);
      swinging = swing > 0;
      for (const e of runtime.update(dt)) if (e.type === 'end') runtime.locomote(speed);
    },
  };
}
