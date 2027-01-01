import { inc } from '../../core/mods';
import type { BodyPlanDef } from '../types';
import { SkeletonBuilder, gene } from './builder';
import { both } from './common';

/**
 * A little thief under a load: a small bent body on short quick legs, a big head with a long nose
 * and floppy ears, one fist over its shoulder round the neck of a sack far too big for it. The sack
 * is the body's `mass` (it squashes, swings and lags behind), and what sticks out of it is the
 * plan's default `back` part. Seen from above it is a ball of cloth with feet.
 */
export const packrat: BodyPlanDef = {
  id: 'packrat',
  name: 'Packrat',
  description: 'A little upright thief on quick legs, bent double under a sack far too big for it.',
  tags: ['legged', 'arms', 'laden'],
  weight: 0.5,
  genes: {
    girth: { mean: 0.6, spread: 0.15 },
    legLength: { mean: 0.45, spread: 0.15 },
    headSize: { mean: 0.55, spread: 0.15 },
    limbThickness: { mean: 0.4, spread: 0.15 },
    ears: { mean: 0.6, spread: 0.2 },
  },
  slots: { head: 1, eyes: 1 },
  mods: [inc('move.speed', 0.1)],
  defaults: { hands: 'hand.bare', feet: 'foot.bare', back: 'load.hoard' },
  baseScale: 1,
  build(ctx) {
    const g = (n: string, lo: number, hi: number) => gene(ctx.genes, n, lo, hi);
    const b = new SkeletonBuilder('packrat');
    const legLen = g('legLength', 0.34, 0.46);
    const ankle = 0.06;
    const hipH = legLen * 0.94;
    const thick = g('limbThickness', 0.07, 0.1);
    const hs = g('headSize', 0.64, 0.76);
    const r = g('girth', 0.46, 0.6); // the sack's radius
    const ear = g('ears', 0.44, 0.62);

    const root = b.joint('Body', null, [0, hipH, 0]);
    b.shape(root, 'sphere', [0.3, 0.2, 0.26], [0, 0.02, 0], 'dark');
    const chest = b.joint('Chest', root, [0, 0.1, 0]);
    // a pot belly in a ragged tunic
    b.shape(chest, 'sphere', [0.34, 0.34, 0.32], [0, 0.08, 0.03], 'primary');
    b.shape(chest, 'taper', [0.37, 0.24, 0.35], [0, 0.0, 0.02], 'accent', { taper: 0.8 });

    // the head hangs out in front of the load, looking up from under it
    const neck = b.joint('Neck', chest, [0, 0.2, 0.2]);
    b.limb(neck, 0.16, 0.13, 1, 0, 'primary', { at: [0, 0.03, 0] });
    const head = b.joint('Head', neck, [0, 0.06, 0.03]);
    const jaw = b.head(head, hs, ctx.head);
    both((side, sx) => {
      // a great floppy ear, straight out to the side, clear of the sack: it flaps as it runs
      const e = b.joint(`Ear${side}`, head, [sx * 0.34 * hs, 0.62 * hs, 0.06 * hs]);
      b.shape(e, 'cone', [0.3, ear, 0.1], [0, ear * 0.46, 0], 'primary', { plain: true });
      b.shape(e, 'cone', [0.17, ear * 0.72, 0.06], [0, ear * 0.38, 0.035], 'accent');
      b.stance[e] = [12, 0, -72 * sx];
    });

    // the sack, its lumps, its gathered neck behind and above
    const sack = b.joint('Sack', chest, [0, 0.16, -0.2]);
    const at: [number, number, number] = [0, r * 0.8, -r * 0.6];
    b.shape(sack, 'blob', [r * 2, r * 1.9, r * 1.95], at, 'secondary');
    b.shape(sack, 'box', [r * 0.72, r * 0.6, r * 0.5], [r * 0.58, at[1] + r * 0.06, at[2] - r * 0.28], 'secondary', { rot: [24, 32, 18] });
    b.shape(sack, 'blob', [r * 0.95, r * 0.9, r * 0.9], [-r * 0.5, at[1] - r * 0.24, at[2] - r * 0.34], 'secondary');
    // patches, sewn on
    b.shape(sack, 'box', [r * 0.5, r * 0.44, 0.03], [-r * 0.3, at[1] + r * 0.28, at[2] - r * 0.84], 'accent', { rot: [-20, 14, 8] });
    b.shape(sack, 'box', [0.03, r * 0.42, r * 0.46], [r * 0.94, at[1] - r * 0.12, at[2] + r * 0.12], 'accent', { rot: [6, 8, 6] });
    const top = b.joint('SackTop', sack, [0, at[1] + r * 0.86, at[2] + r * 0.06]);
    b.shape(top, 'taper', [r * 0.9, r * 0.34, r * 0.9], [0, r * 0.06, 0], 'secondary', { taper: 0.55 });
    b.shape(top, 'cyl', [r * 0.56, r * 0.12, r * 0.56], [0, r * 0.22, 0], 'accent');
    b.shape(top, 'taper', [r * 0.5, r * 0.3, r * 0.5], [0, r * 0.4, 0], 'secondary', { taper: 1.7 });
    b.socket('back', 'back', top, [0, r * 0.5, 0], r);

    const armLen = 0.44;
    both((side, sx) => {
      const a = b.arm(side, chest, [sx * (0.17 + thick * 0.3), 0.15, 0.02], armLen * 0.52, armLen * 0.48, thick, ['primary', 'primary']);
      // the right fist is over the shoulder round the rope, the left one is free
      b.stance[a.arm] = side === 'R' ? [-150, 0, -26 * sx] : [-20, 0, -14 * sx];
      b.stance[a.forearm] = side === 'R' ? [-58, 0, 0] : [-40, 0, 0];
    });
    b.socketPair('hand', 'hands', (s) => `Hand${s}`, [0, -thick * 0.9, 0.02], thick * 1.7);

    both((side, sx) => {
      b.leg({ pair: 0, side, parent: root, hip: [sx * 0.11, -0.03, 0], upper: (legLen - ankle) * 0.52, lower: (legLen - ankle) * 0.52, ankle, bend: 1, thick, sole: [0.18, 0.34], footZ: 0.05, colors: ['dark', 'primary', 'primary'] });
    });

    b.stance[chest] = [20, 0, 0];
    b.stance[neck] = [-16, 0, 0];
    b.stance[head] = [-8, 0, 0];

    const height = hipH + 0.26 + r * 2.1;
    return b.done({
      roles: { root, spine: [], chest, neck: [neck], head, jaw, mass: sack, ears: { R: 'EarR', L: 'EarL' } },
      locomotion: 'legs',
      gaits: {
        walk: { frames: 22, stance: 0.6, phase: { '0R': 0, '0L': 0.5 }, stride: 0.9, lift: 0.2, bob: 0.02, lean: 2, roll: 5, swing: 0.5 },
        run: { frames: 12, stance: 0.38, phase: { '0R': 0, '0L': 0.5 }, stride: 1.35, lift: 0.34, bob: 0.03, lean: 8, roll: 10, swing: 1, pace: 1.35 },
      },
      height,
      radius: r * 0.95,
      length: r * 2,
    });
  },
};
