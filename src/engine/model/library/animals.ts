import { animalParts, ringed, type BodyRing } from '../animalParts';
import { model } from '../helpers';
import type { Part, Slot } from '../types';

/**
 * Animals: jointed bodies that `Animal` (src/engine/animation/animal.ts) walks. Each is written from
 * the side, [height, forward] in metres; the sheet's side view is the drawing board. Silhouette
 * first: ears, muzzle, tail and the line of the back are what reads at 40 pixels.
 */

/**
 * A pair of eyes, each a cube sunk in the head but for one corner, whose tip is at (x, y, z): a
 * small dark diamond close by, a pixel at a game's size.
 */
const eyes = (x: number, y: number, z: number, c: Slot, size = 0.062, glow = false): Part => {
  const [out, ahead] = [Math.cos(0.4), Math.sin(0.4)]; // it looks a little forward
  const r = (size * Math.sqrt(3)) / 2;
  return { mirror: [{ box: [size, size, size], at: [x - r * out, y, z - r * ahead], rot: [0, 35.264 - (0.4 * 180) / Math.PI, -45], c, ...(glow ? { glow } : {}) }] };
};
/** A tail's links: a tube from each joint a little into the next. */
const links = (at: readonly (readonly [number, number])[], r: readonly number[], c: readonly Slot[], seg = 6): Part[][] =>
  c.map((slot, i) => {
    const [a, b] = [at[i]!, at[i + 1]!];
    const past = (u: number): BodyRing => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, r[i]! + (r[i + 1]! - r[i]!) * u, r[i]! + (r[i + 1]! - r[i]!) * u];
    return [ringed(slot, [past(-0.12), past(1.06)], { seg })];
  });

const FOX_TAIL = [[0.44, -0.29], [0.42, -0.4], [0.39, -0.52], [0.37, -0.64], [0.37, -0.78]] as const;
const DOG_TAIL = [[0.59, -0.33], [0.67, -0.41], [0.77, -0.43], [0.85, -0.36]] as const;
const WOLF_TAIL = [[0.79, -0.5], [0.71, -0.63], [0.59, -0.71], [0.46, -0.76], [0.33, -0.8]] as const;
const CAT_TAIL = [[0.3, -0.2], [0.34, -0.29], [0.43, -0.32], [0.52, -0.29], [0.6, -0.31]] as const;
const HORSE_TAIL = [[1.44, -0.78], [1.34, -0.93], [1.1, -1.0], [0.85, -1.0], [0.6, -0.98]] as const;
const COW_TAIL = [[1.36, -0.88], [1.12, -0.95], [0.86, -0.95], [0.6, -0.94]] as const;
const PIG_TAIL = [[0.62, -0.5], [0.68, -0.58], [0.61, -0.63]] as const;

/** Pig and boar: one build, another head of hair. */
const swine = (wild: boolean): Part[] =>
  animalParts({
    hips: [0.5, -0.27],
    chest: [0.5, 0.2],
    neck: [0.5, 0.34],
    head: [0.5, 0.45],
    fore: { x: 0.12, at: [[0.4, 0.26], [0.29, 0.2], [0.16, 0.24], [0.06, 0.25]], r: [[0.07, 0.095], [0.055, 0.07], 0.042, 0.04], c: ['leg', 'leg', 'leg'], foot: { w: 0.09, front: 0.06, back: 0.035, c: 'hoof', hoof: true } },
    hind: { x: 0.125, at: [[0.43, -0.27], [0.3, -0.18], [0.19, -0.33], [0.06, -0.28]], r: [[0.08, 0.095], [0.06, 0.075], 0.042, 0.04], c: ['leg', 'leg', 'leg'], foot: { w: 0.09, front: 0.06, back: 0.035, c: 'hoof', hoof: true } },
    parts: {
      hips: [
        ringed('coat', wild
          ? [[0.45, -0.5, 0.05, 0.06], [0.44, -0.44, 0.12, 0.14], [0.45, -0.24, 0.17, 0.18], [0.47, 0.02, 0.19, 0.21], [0.5, 0.24, 0.19, 0.25], [0.5, 0.4, 0.15, 0.2], [0.5, 0.48, 0.1, 0.13]]
          : [[0.48, -0.5, 0.06, 0.07], [0.47, -0.45, 0.14, 0.15], [0.46, -0.25, 0.2, 0.21], [0.44, 0.02, 0.215, 0.225], [0.45, 0.26, 0.2, 0.21], [0.48, 0.42, 0.15, 0.16], [0.49, 0.48, 0.1, 0.11]], { bend: 'chest' }),
        ...(wild ? [ringed('mane', [[0.64, -0.3, 0.03, 0.03], [0.68, -0.05, 0.05, 0.05], [0.745, 0.2, 0.055, 0.08], [0.69, 0.42, 0.05, 0.08], [0.62, 0.5, 0.03, 0.04]], { bend: 'chest', seg: 4 })] : []),
      ],
      head: [
        ringed('coat', [[0.51, 0.38, 0.09, 0.1], [0.52, 0.46, 0.135, 0.135], [0.49, 0.57, 0.115, 0.115], [0.44, 0.67, 0.072, 0.075]]),
        ringed('snout', wild ? [[0.445, 0.64, 0.066, 0.068], [0.41, 0.76, 0.058, 0.058]] : [[0.44, 0.66, 0.07, 0.07], [0.425, 0.73, 0.072, 0.07]], { seg: 7 }),
        eyes(0.138, 0.53, 0.57, 'eye'),
        ...(wild ? [{ mirror: [{ cone: [0.06, 0.13, 0.06], at: [0.075, 0.46, 0.71], rot: [14, 0, -22], seg: 4, c: 'tusk' } as Part] }] : []),
      ],
    },
    jaw: { at: [0.42, 0.53], parts: [ringed('coat', [[0.415, 0.52, 0.07, 0.04], [0.385, 0.68, 0.045, 0.03]], { seg: 6 })] },
    ear: wild
      ? { at: [0.085, 0.62, 0.46], parts: [{ cone: [0.1, 0.17, 0.07], at: [0.1, 0.69, 0.45], rot: [-14, 0, -16], seg: 4, c: 'mane' }] }
      : { at: [0.09, 0.62, 0.48], parts: [{ slab: [[-0.06, 0.03], [0.06, 0.03], [0.055, -0.07], [0.02, -0.14]], depth: 0.03, at: [0.105, 0.64, 0.54], rot: [-38, 18, 0], c: 'snout' }] },
    tail: { at: PIG_TAIL.slice(0, 2), parts: links(PIG_TAIL, [0.034, 0.032, 0.03], wild ? ['mane', 'mane'] : ['snout', 'snout'], 5) },
  });

/** A white horse, a shadow wolf: `palette` re-binds these slots at build time. */
export const ANIMALS = [
  model({
    id: 'fox',
    about: 'Fox with dark socks, a white bib and a brush of a tail with a white tip',
    tags: ['animal', 'character', 'forest', 'four-legged'],
    palette: { coat: 'orange', belly: 'white', sock: 'ink' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.43, -0.2],
      chest: [0.43, 0.14],
      neck: [0.46, 0.22],
      head: [0.6, 0.32],
      fore: { x: 0.07, at: [[0.38, 0.19], [0.25, 0.13], [0.115, 0.17], [0.045, 0.19]], r: [[0.045, 0.07], [0.036, 0.044], 0.032, 0.034], c: ['coat', 'sock', 'sock'], foot: { w: 0.085, front: 0.055, back: 0.03, c: 'sock' } },
      hind: { x: 0.075, at: [[0.4, -0.19], [0.27, -0.11], [0.15, -0.26], [0.045, -0.205]], r: [[0.055, 0.09], [0.042, 0.055], 0.032, 0.034], c: ['coat', 'coat', 'sock'], foot: { w: 0.085, front: 0.055, back: 0.03, c: 'sock' } },
      parts: {
        hips: [
          ringed('coat', [[0.42, -0.31, 0.03, 0.035], [0.415, -0.26, 0.075, 0.085], [0.42, -0.14, 0.09, 0.1], [0.42, 0.0, 0.08, 0.088], [0.41, 0.12, 0.095, 0.115], [0.42, 0.22, 0.085, 0.11], [0.44, 0.29, 0.04, 0.06]], { bend: 'chest' }),
          ringed('belly', [[0.36, -0.1, 0.05, 0.05], [0.36, 0.04, 0.055, 0.055], [0.33, 0.14, 0.07, 0.07], [0.36, 0.25, 0.07, 0.085], [0.42, 0.315, 0.04, 0.06]], { bend: 'chest', seg: 6 }),
        ],
        neck: [ringed('coat', [[0.43, 0.17, 0.085, 0.1], [0.53, 0.26, 0.08, 0.088], [0.61, 0.31, 0.07, 0.07]]), ringed('belly', [[0.41, 0.27, 0.07, 0.06], [0.52, 0.35, 0.062, 0.055]], { seg: 6 })],
        head: [
          ringed('coat', [[0.63, 0.23, 0.06, 0.05], [0.64, 0.28, 0.125, 0.095], [0.635, 0.36, 0.13, 0.095], [0.615, 0.42, 0.08, 0.06], [0.6, 0.5, 0.046, 0.036], [0.6, 0.545, 0.03, 0.026]]),
          { mirror: [{ ball: [0.13, 0.12, 0.17], at: [0.075, 0.59, 0.365], rot: [0, -24, 0], seg: 6, c: 'belly' }] },
          { box: [0.06, 0.06, 0.06], at: [0, 0.615, 0.55], c: 'sock' },
          eyes(0.128, 0.655, 0.39, 'sock'),
        ],
      },
      jaw: { at: [0.57, 0.38], parts: [ringed('belly', [[0.56, 0.38, 0.05, 0.03], [0.565, 0.52, 0.03, 0.03]], { seg: 6 })] },
      ear: { at: [0.085, 0.71, 0.28], parts: [{ cone: [0.13, 0.2, 0.08], at: [0.095, 0.79, 0.28], rot: [-6, 0, -10], seg: 4, c: 'coat' }, { cone: [0.075, 0.13, 0.05], at: [0.093, 0.77, 0.307], rot: [-6, 0, -10], seg: 4, c: 'sock' }] },
      tail: {
        at: FOX_TAIL.slice(0, 4),
        parts: [...links(FOX_TAIL, [0.04, 0.068, 0.095, 0.088], ['coat', 'coat', 'coat']), [ringed('belly', [[0.37, -0.63, 0.086, 0.086], [0.365, -0.7, 0.06, 0.06], [0.37, -0.78, 0.012, 0.012]], { seg: 6 })]],
      },
    }),
  }),
  model({
    id: 'wolf',
    about: 'Wolf, head low, with a dark saddle, a heavy ruff and a hanging tail; lit eyes',
    tags: ['animal', 'character', 'forest', 'four-legged', 'predator'],
    palette: { coat: 'slate', back: 'night', belly: 'mist', dark: 'ink', eye: 'sand' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.76, -0.36],
      chest: [0.78, 0.24],
      neck: [0.82, 0.36],
      head: [0.97, 0.56],
      fore: { x: 0.11, at: [[0.68, 0.33], [0.46, 0.23], [0.2, 0.29], [0.065, 0.32]], r: [[0.07, 0.12], [0.052, 0.07], 0.045, 0.045], c: ['back', 'belly', 'belly'], foot: { w: 0.125, front: 0.08, back: 0.045, c: 'belly' } },
      hind: { x: 0.115, at: [[0.72, -0.35], [0.49, -0.2], [0.28, -0.46], [0.065, -0.37]], r: [[0.08, 0.15], [0.06, 0.085], 0.045, 0.045], c: ['back', 'belly', 'belly'], foot: { w: 0.125, front: 0.08, back: 0.045, c: 'belly' } },
      parts: {
        hips: [
          ringed('coat', [[0.76, -0.54, 0.05, 0.06], [0.75, -0.47, 0.12, 0.13], [0.755, -0.28, 0.145, 0.165], [0.765, -0.02, 0.125, 0.145], [0.735, 0.2, 0.155, 0.205], [0.74, 0.38, 0.14, 0.2], [0.78, 0.5, 0.07, 0.11]], { bend: 'chest' }),
          ringed('back', [[0.84, -0.5, 0.05, 0.04], [0.865, -0.34, 0.11, 0.075], [0.865, -0.05, 0.1, 0.07], [0.89, 0.2, 0.125, 0.085], [0.93, 0.36, 0.12, 0.1], [0.95, 0.46, 0.06, 0.05]], { bend: 'chest', seg: 6 }),
          ringed('belly', [[0.655, -0.2, 0.07, 0.07], [0.67, 0.02, 0.085, 0.085], [0.6, 0.2, 0.11, 0.11], [0.62, 0.4, 0.1, 0.11]], { bend: 'chest', seg: 6 }),
        ],
        neck: [ringed('coat', [[0.78, 0.28, 0.14, 0.18], [0.89, 0.45, 0.14, 0.16], [0.975, 0.56, 0.115, 0.125]]), ringed('belly', [[0.7, 0.42, 0.12, 0.12], [0.83, 0.56, 0.115, 0.1], [0.91, 0.62, 0.09, 0.07]], { seg: 6 })],
        head: [
          ringed('coat', [[1.0, 0.45, 0.09, 0.08], [1.01, 0.52, 0.155, 0.13], [1.0, 0.63, 0.15, 0.125], [0.97, 0.7, 0.1, 0.085]]),
          ringed('belly', [[0.965, 0.68, 0.09, 0.07], [0.94, 0.82, 0.068, 0.055], [0.94, 0.89, 0.05, 0.042]], { seg: 6 }),
          { mirror: [{ cone: [0.14, 0.22, 0.12], at: [0.13, 0.92, 0.53], rot: [-128, 0, -14], seg: 4, c: 'belly' }] },
          { box: [0.07, 0.07, 0.07], at: [0, 0.965, 0.89], c: 'dark' },
          eyes(0.14, 1.02, 0.675, 'eye', 0.062, true),
        ],
      },
      jaw: { at: [0.9, 0.66], parts: [ringed('back', [[0.895, 0.65, 0.07, 0.035], [0.885, 0.84, 0.045, 0.03]], { seg: 6 })] },
      ear: { at: [0.095, 1.1, 0.52], parts: [{ cone: [0.13, 0.2, 0.09], at: [0.1, 1.18, 0.515], rot: [-8, 0, -8], seg: 4, c: 'back' }] },
      tail: { at: WOLF_TAIL.slice(0, 4), parts: links(WOLF_TAIL, [0.055, 0.085, 0.1, 0.085, 0.02], ['coat', 'coat', 'coat', 'back']) },
    }),
  }),
  model({
    id: 'dog',
    about: 'Farm dog with hanging ears, a broad muzzle, a curled tail and a collar',
    tags: ['animal', 'character', 'town', 'farm', 'four-legged'],
    palette: { coat: 'sand', patch: 'orange', belly: 'white', collar: 'blue', dark: 'ink' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.53, -0.24],
      chest: [0.54, 0.18],
      neck: [0.58, 0.27],
      head: [0.74, 0.36],
      fore: { x: 0.085, at: [[0.47, 0.24], [0.31, 0.17], [0.14, 0.21], [0.05, 0.23]], r: [[0.055, 0.09], [0.042, 0.055], 0.038, 0.038], c: ['patch', 'coat', 'belly'], foot: { w: 0.1, front: 0.065, back: 0.035, c: 'belly' } },
      hind: { x: 0.09, at: [[0.5, -0.24], [0.34, -0.13], [0.19, -0.31], [0.05, -0.25]], r: [[0.065, 0.095], [0.048, 0.06], 0.038, 0.038], c: ['patch', 'belly', 'belly'], foot: { w: 0.1, front: 0.065, back: 0.035, c: 'belly' } },
      parts: {
        hips: [
          ringed('coat', [[0.53, -0.36, 0.04, 0.05], [0.525, -0.31, 0.09, 0.1], [0.53, -0.17, 0.11, 0.125], [0.53, 0.0, 0.105, 0.118], [0.51, 0.14, 0.12, 0.15], [0.52, 0.27, 0.11, 0.14], [0.55, 0.36, 0.05, 0.08]], { bend: 'chest' }),
          ringed('patch', [[0.6, -0.3, 0.05, 0.045], [0.625, -0.14, 0.085, 0.05], [0.62, 0.04, 0.085, 0.05], [0.61, 0.14, 0.05, 0.03]], { bend: 'chest', seg: 6 }),
          ringed('belly', [[0.43, 0.06, 0.06, 0.06], [0.41, 0.2, 0.085, 0.09], [0.46, 0.33, 0.08, 0.1], [0.55, 0.385, 0.045, 0.06]], { bend: 'chest', seg: 6 }),
        ],
        neck: [ringed('coat', [[0.55, 0.22, 0.1, 0.12], [0.66, 0.31, 0.092, 0.1], [0.75, 0.355, 0.08, 0.08]]), ringed('collar', [[0.62, 0.3, 0.11, 0.115], [0.665, 0.33, 0.105, 0.108]])],
        head: [
          ringed('coat', [[0.765, 0.26, 0.07, 0.06], [0.78, 0.31, 0.13, 0.105], [0.77, 0.4, 0.125, 0.1], [0.74, 0.45, 0.085, 0.07]]),
          ringed('belly', [[0.735, 0.42, 0.085, 0.066], [0.72, 0.54, 0.07, 0.055], [0.72, 0.59, 0.05, 0.04]], { seg: 6 }),
          { box: [0.07, 0.06, 0.06], at: [0, 0.75, 0.585], c: 'dark' },
          eyes(0.126, 0.785, 0.425, 'dark'),
        ],
      },
      jaw: { at: [0.68, 0.41], parts: [ringed('belly', [[0.675, 0.4, 0.07, 0.035], [0.672, 0.55, 0.045, 0.03]], { seg: 6 })] },
      ear: { at: [0.1, 0.85, 0.33], parts: [{ slab: [[-0.055, 0.02], [0.05, 0.02], [0.06, -0.12], [0, -0.19], [-0.055, -0.13]], depth: 0.04, at: [0.135, 0.845, 0.34], rot: [0, 90, 14], c: 'patch' }] },
      tail: { at: DOG_TAIL.slice(0, 3), parts: links(DOG_TAIL, [0.045, 0.05, 0.05, 0.02], ['coat', 'coat', 'belly']) },
    }),
  }),
  model({
    id: 'cat',
    about: 'Cat with a ringed tail held up, a round face and a white bib',
    tags: ['animal', 'character', 'town', 'four-legged'],
    palette: { coat: 'mist', mark: 'slate', belly: 'white', dark: 'ink' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.27, -0.14],
      chest: [0.27, 0.1],
      neck: [0.29, 0.155],
      head: [0.37, 0.21],
      fore: { x: 0.052, at: [[0.24, 0.135], [0.155, 0.095], [0.08, 0.125], [0.032, 0.135]], r: [[0.032, 0.05], 0.032, 0.031, 0.031], c: ['coat', 'coat', 'belly'], seg: 5, foot: { w: 0.066, front: 0.04, back: 0.026, c: 'belly' } },
      hind: { x: 0.068, at: [[0.25, -0.13], [0.165, -0.065], [0.1, -0.175], [0.032, -0.135]], r: [[0.045, 0.085], [0.038, 0.05], 0.031, 0.031], c: ['coat', 'coat', 'belly'], seg: 5, foot: { w: 0.066, front: 0.04, back: 0.026, c: 'belly' } },
      parts: {
        hips: [
          ringed('coat', [[0.262, -0.22, 0.035, 0.035], [0.256, -0.185, 0.078, 0.07], [0.262, -0.09, 0.088, 0.08], [0.262, 0.01, 0.076, 0.072], [0.255, 0.1, 0.075, 0.084], [0.27, 0.17, 0.058, 0.07], [0.285, 0.205, 0.03, 0.038]], { bend: 'chest', seg: 7 }),
          ringed('mark', [[0.315, -0.18, 0.03, 0.03], [0.325, -0.07, 0.04, 0.03], [0.32, 0.07, 0.038, 0.03], [0.322, 0.15, 0.03, 0.03]], { bend: 'chest', seg: 5 }),
        ],
        neck: [ringed('coat', [[0.27, 0.13, 0.065, 0.068], [0.37, 0.21, 0.058, 0.058]], { seg: 6 }), ringed('belly', [[0.25, 0.17, 0.042, 0.05], [0.33, 0.225, 0.04, 0.035]], { seg: 5 })],
        head: [
          ringed('coat', [[0.388, 0.14, 0.055, 0.05], [0.395, 0.18, 0.1, 0.082], [0.39, 0.25, 0.1, 0.078], [0.374, 0.29, 0.066, 0.052]], { seg: 7 }),
          ringed('belly', [[0.36, 0.265, 0.055, 0.035], [0.358, 0.318, 0.036, 0.03]], { seg: 6 }),
          { box: [0.065, 0.06, 0.1], at: [0, 0.446, 0.2], rot: [6, 0, 0], c: 'mark' },
          eyes(0.106, 0.4, 0.246, 'dark'),
        ],
      },
      jaw: { at: [0.335, 0.25], parts: [{ box: [0.07, 0.03, 0.07], at: [0, 0.33, 0.28], c: 'belly' }] },
      ear: { at: [0.055, 0.445, 0.195], parts: [{ cone: [0.085, 0.115, 0.06], at: [0.06, 0.49, 0.195], rot: [-4, 0, -12], seg: 4, c: 'mark' }] },
      tail: { at: CAT_TAIL.slice(0, 4), parts: links(CAT_TAIL, [0.031, 0.034, 0.032, 0.035, 0.03], ['coat', 'mark', 'coat', 'mark'], 5) },
    }),
  }),
  model({
    id: 'deer',
    about: 'Deer on slender legs, a white rump and throat; antlers 0 is a doe',
    tags: ['animal', 'character', 'forest', 'four-legged', 'prey'],
    palette: { coat: 'orange', belly: 'white', back: 'red', antler: 'sand', hoof: 'ink' },
    params: { antlers: [1, 0, 1] },
    collider: 'cyl',
    parts: ({ antlers = 1 }) =>
      animalParts({
        hips: [1.0, -0.34],
        chest: [0.99, 0.27],
        neck: [1.03, 0.4],
        head: [1.44, 0.6],
        fore: { x: 0.1, at: [[0.86, 0.36], [0.66, 0.27], [0.37, 0.33], [0.075, 0.34]], r: [[0.065, 0.12], [0.05, 0.065], 0.038, 0.036], c: ['back', 'coat', 'back'], foot: { w: 0.085, front: 0.065, back: 0.035, c: 'hoof', hoof: true } },
        hind: { x: 0.11, at: [[0.94, -0.35], [0.67, -0.2], [0.45, -0.47], [0.075, -0.38]], r: [[0.08, 0.16], [0.058, 0.08], 0.04, 0.036], c: ['back', 'back', 'back'], foot: { w: 0.085, front: 0.065, back: 0.035, c: 'hoof', hoof: true } },
        parts: {
          hips: [
            ringed('coat', [[0.99, -0.54, 0.05, 0.07], [0.975, -0.47, 0.12, 0.135], [0.98, -0.28, 0.15, 0.17], [0.96, 0.0, 0.14, 0.16], [0.94, 0.24, 0.15, 0.195], [0.97, 0.4, 0.12, 0.17], [1.02, 0.49, 0.06, 0.1]], { bend: 'chest' }),
            ringed('back', [[1.11, -0.36, 0.05, 0.04], [1.105, -0.05, 0.08, 0.045], [1.115, 0.2, 0.08, 0.045], [1.13, 0.36, 0.05, 0.03]], { bend: 'chest', seg: 6 }),
            ringed('belly', [[0.87, -0.2, 0.08, 0.08], [0.85, 0.02, 0.095, 0.085], [0.82, 0.2, 0.1, 0.1]], { bend: 'chest', seg: 6 }),
            { ball: [0.2, 0.24, 0.14], at: [0, 0.97, -0.5], seg: 6, c: 'belly' },
          ],
          neck: [ringed('coat', [[0.99, 0.34, 0.1, 0.16], [1.2, 0.49, 0.078, 0.105], [1.44, 0.59, 0.07, 0.08]]), ringed('belly', [[1.16, 0.545, 0.06, 0.07], [1.36, 0.63, 0.055, 0.055]], { seg: 6 })],
          head: [
            ringed('coat', [[1.47, 0.53, 0.05, 0.05], [1.49, 0.59, 0.095, 0.09], [1.47, 0.69, 0.088, 0.08], [1.425, 0.79, 0.056, 0.05]]),
            ringed('belly', [[1.42, 0.765, 0.054, 0.046], [1.395, 0.87, 0.046, 0.04]], { seg: 6 }),
            { box: [0.07, 0.06, 0.06], at: [0, 1.415, 0.875], c: 'hoof' },
            eyes(0.108, 1.49, 0.69, 'hoof'),
            ...(antlers > 0.5
              ? [{ mirror: [
                  { tube: [[0.045, 1.56, 0.58], [0.13, 1.74, 0.5], [0.24, 1.9, 0.52], [0.25, 2.05, 0.62]], r: [0.036, 0.03], seg: 5, c: 'antler' } as Part,
                  { tube: [[0.08, 1.63, 0.555], [0.11, 1.72, 0.7]], r: [0.032, 0.03], seg: 4, c: 'antler' } as Part,
                  { tube: [[0.19, 1.82, 0.5], [0.15, 1.99, 0.42]], r: [0.032, 0.03], seg: 4, c: 'antler' } as Part,
                ] }]
              : []),
          ],
        },
        jaw: { at: [1.4, 0.7], parts: [ringed('belly', [[1.395, 0.69, 0.05, 0.03], [1.36, 0.85, 0.034, 0.03]], { seg: 5 })] },
        ear: { at: [0.07, 1.545, 0.55], parts: [{ tube: [[0.06, 1.54, 0.55], [0.15, 1.6, 0.54], [0.24, 1.63, 0.53]], r: [[0.03, 0.035], [0.035, 0.06], [0.01, 0.012]], seg: 4, c: 'back' }] },
        tail: { at: [[1.06, -0.51]], parts: [[ringed('belly', [[1.07, -0.5, 0.04, 0.04], [1.0, -0.59, 0.05, 0.05], [0.9, -0.62, 0.015, 0.015]], { seg: 5 })]] },
      }),
  }),
  model({
    id: 'horse',
    about: 'Horse with a dark mane and tail, a blaze and white socks',
    tags: ['animal', 'character', 'farm', 'town', 'four-legged', 'mount'],
    palette: { coat: 'red', mane: 'ink', sock: 'white', shade: 'plum', hoof: 'night' },
    collider: 'cyl',
    parts: animalParts({
      hips: [1.34, -0.55],
      chest: [1.34, 0.42],
      neck: [1.4, 0.58],
      head: [1.95, 1.0],
      fore: { x: 0.16, at: [[1.16, 0.56], [0.9, 0.43], [0.5, 0.5], [0.11, 0.52]], r: [[0.1, 0.19], [0.08, 0.11], 0.06, 0.055], c: ['shade', 'shade', 'sock'], foot: { w: 0.15, front: 0.11, back: 0.06, c: 'hoof', hoof: true } },
      hind: { x: 0.17, at: [[1.26, -0.56], [0.9, -0.36], [0.6, -0.69], [0.11, -0.58]], r: [[0.13, 0.26], [0.09, 0.13], 0.062, 0.055], c: ['shade', 'shade', 'sock'], foot: { w: 0.15, front: 0.11, back: 0.06, c: 'hoof', hoof: true } },
      parts: {
        hips: [ringed('coat', [[1.33, -0.84, 0.08, 0.1], [1.31, -0.76, 0.2, 0.2], [1.32, -0.5, 0.245, 0.25], [1.26, -0.05, 0.245, 0.245], [1.24, 0.35, 0.23, 0.28], [1.28, 0.6, 0.18, 0.25], [1.34, 0.74, 0.09, 0.14]], { bend: 'chest', seg: 9 })],
        neck: [
          ringed('coat', [[1.32, 0.54, 0.14, 0.27], [1.6, 0.78, 0.11, 0.18], [1.9, 0.97, 0.088, 0.13]]),
          ringed('mane', [[1.52, 0.42, 0.04, 0.05], [1.74, 0.62, 0.05, 0.1], [2.0, 0.83, 0.05, 0.1], [2.1, 0.96, 0.045, 0.06]], { seg: 5 }),
        ],
        head: [
          ringed('coat', [[1.99, 0.88, 0.06, 0.07], [1.98, 0.97, 0.11, 0.13], [1.92, 1.1, 0.105, 0.125], [1.8, 1.27, 0.075, 0.08], [1.73, 1.37, 0.072, 0.066]]),
          ringed('shade', [[1.75, 1.34, 0.076, 0.07], [1.69, 1.44, 0.062, 0.055]], { seg: 7 }),
          ringed('sock', [[2.05, 1.07, 0.03, 0.035], [1.915, 1.24, 0.035, 0.035], [1.84, 1.33, 0.03, 0.03]], { seg: 4 }),
          { tube: [[0, 2.1, 0.95], [0, 2.07, 1.06], [0, 1.98, 1.15]], r: [0.05, 0.03], seg: 5, c: 'mane' },
          eyes(0.13, 1.95, 1.1, 'mane', 0.08),
        ],
      },
      jaw: { at: [1.8, 1.08], parts: [ringed('shade', [[1.8, 1.07, 0.07, 0.06], [1.655, 1.36, 0.045, 0.035]], { seg: 6 })] },
      ear: { at: [0.065, 2.08, 0.94], parts: [{ cone: [0.09, 0.19, 0.07], at: [0.07, 2.16, 0.95], rot: [8, 0, -8], seg: 4, c: 'coat' }] },
      tail: { at: HORSE_TAIL.slice(0, 4), parts: links(HORSE_TAIL, [0.06, 0.09, 0.11, 0.1, 0.04], ['mane', 'mane', 'mane', 'mane']) },
    }),
  }),
  model({
    id: 'cow',
    about: 'Dairy cow, white with dark patches, short horns, a pink muzzle and an udder',
    tags: ['animal', 'character', 'farm', 'four-legged'],
    palette: { coat: 'white', patch: 'ink', skin: 'orange', horn: 'sand', hoof: 'night' },
    collider: 'cyl',
    parts: animalParts({
      hips: [1.26, -0.6],
      chest: [1.2, 0.42],
      neck: [1.2, 0.66],
      head: [1.34, 0.95],
      fore: { x: 0.19, at: [[0.98, 0.52], [0.76, 0.41], [0.43, 0.48], [0.1, 0.49]], r: [[0.1, 0.18], [0.08, 0.1], 0.066, 0.06], c: ['patch', 'coat', 'coat'], foot: { w: 0.15, front: 0.1, back: 0.055, c: 'hoof', hoof: true } },
      hind: { x: 0.2, at: [[1.14, -0.62], [0.82, -0.44], [0.54, -0.72], [0.1, -0.63]], r: [[0.11, 0.22], [0.085, 0.12], 0.068, 0.06], c: ['patch', 'patch', 'coat'], foot: { w: 0.15, front: 0.1, back: 0.055, c: 'hoof', hoof: true } },
      parts: {
        hips: [
          ringed('coat', [[1.22, -0.9, 0.12, 0.13], [1.16, -0.83, 0.25, 0.25], [1.12, -0.5, 0.3, 0.32], [1.07, 0.0, 0.33, 0.35], [1.09, 0.4, 0.27, 0.33], [1.13, 0.66, 0.18, 0.27], [1.16, 0.78, 0.1, 0.17]], { bend: 'chest', seg: 9 }),
          ringed('patch', [[1.33, -0.18, 0.05, 0.05], [1.27, -0.04, 0.3, 0.2], [1.26, 0.2, 0.28, 0.2], [1.34, 0.36, 0.06, 0.06]], { bend: 'chest', seg: 7 }),
          ringed('patch', [[1.34, -0.86, 0.08, 0.05], [1.28, -0.74, 0.22, 0.16], [1.3, -0.5, 0.2, 0.15], [1.38, -0.38, 0.05, 0.05]], { bend: 'chest', seg: 7 }),
          { ball: [0.3, 0.24, 0.34], at: [0, 0.79, -0.42], seg: 7, c: 'skin' },
        ],
        neck: [ringed('coat', [[1.13, 0.6, 0.16, 0.25], [1.27, 0.84, 0.13, 0.19], [1.35, 0.96, 0.12, 0.14]])],
        head: [
          ringed('patch', [[1.42, 0.85, 0.09, 0.08], [1.42, 0.94, 0.16, 0.14], [1.34, 1.08, 0.145, 0.13], [1.25, 1.19, 0.105, 0.095]]),
          ringed('coat', [[1.55, 0.97, 0.04, 0.03], [1.455, 1.11, 0.055, 0.04], [1.33, 1.24, 0.05, 0.03]], { seg: 5 }),
          ringed('skin', [[1.25, 1.17, 0.11, 0.096], [1.18, 1.29, 0.115, 0.085], [1.165, 1.33, 0.08, 0.06]], { seg: 7 }),
          { mirror: [{ tube: [[0.1, 1.53, 0.9], [0.24, 1.57, 0.92], [0.29, 1.69, 0.97]], r: [0.045, 0.03], seg: 5, c: 'horn' }] },
          eyes(0.168, 1.38, 1.07, 'skin', 0.07),
        ],
      },
      jaw: { at: [1.2, 1.05], parts: [ringed('coat', [[1.21, 1.04, 0.09, 0.05], [1.1, 1.27, 0.07, 0.04]], { seg: 6 })] },
      ear: { at: [0.13, 1.47, 0.9], parts: [{ tube: [[0.12, 1.46, 0.9], [0.24, 1.44, 0.89], [0.35, 1.39, 0.88]], r: [[0.03, 0.05], [0.035, 0.085], [0.012, 0.03]], seg: 5, c: 'coat' }] },
      tail: { at: COW_TAIL.slice(0, 3), parts: [...links(COW_TAIL, [0.045, 0.036, 0.034], ['coat', 'coat']), [ringed('patch', [[0.9, -0.95, 0.04, 0.04], [0.74, -0.95, 0.075, 0.075], [0.6, -0.94, 0.02, 0.02]], { seg: 5 })]] },
    }),
  }),
  model({
    id: 'sheep',
    about: 'Sheep in a thick fleece with a dark face and legs',
    tags: ['animal', 'character', 'farm', 'four-legged'],
    palette: { wool: 'white', face: 'night', fleece: 'mist', eye: 'sand' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.62, -0.24],
      chest: [0.62, 0.2],
      neck: [0.66, 0.32],
      head: [0.78, 0.44],
      fore: { x: 0.11, at: [[0.5, 0.24], [0.37, 0.18], [0.2, 0.22], [0.06, 0.23]], r: [[0.06, 0.08], 0.048, 0.04, 0.038], c: ['fleece', 'face', 'face'], foot: { w: 0.085, front: 0.06, back: 0.035, c: 'face', hoof: true } },
      hind: { x: 0.115, at: [[0.54, -0.25], [0.39, -0.16], [0.25, -0.31], [0.06, -0.25]], r: [[0.07, 0.11], 0.05, 0.04, 0.038], c: ['fleece', 'face', 'face'], foot: { w: 0.085, front: 0.06, back: 0.035, c: 'face', hoof: true } },
      parts: {
        hips: [
          ringed('wool', [[0.6, -0.48, 0.1, 0.11], [0.59, -0.41, 0.2, 0.21], [0.62, -0.24, 0.245, 0.25], [0.59, -0.06, 0.225, 0.23], [0.62, 0.12, 0.245, 0.25], [0.61, 0.28, 0.2, 0.21], [0.64, 0.36, 0.1, 0.12]], { bend: 'chest', seg: 9 }),
          ringed('fleece', [[0.48, -0.38, 0.11, 0.09], [0.45, -0.18, 0.17, 0.13], [0.44, 0.06, 0.175, 0.13], [0.47, 0.27, 0.11, 0.1]], { bend: 'chest', seg: 7 }),
        ],
        neck: [ringed('wool', [[0.64, 0.27, 0.15, 0.17], [0.74, 0.39, 0.12, 0.13], [0.79, 0.43, 0.09, 0.1]], { seg: 7 })],
        head: [
          ringed('face', [[0.8, 0.38, 0.06, 0.06], [0.81, 0.44, 0.1, 0.1], [0.77, 0.54, 0.085, 0.09], [0.71, 0.63, 0.058, 0.06], [0.69, 0.67, 0.04, 0.04]], { seg: 7 }),
          { ball: [0.19, 0.13, 0.17], at: [0, 0.9, 0.42], seg: 6, c: 'wool' },
          eyes(0.106, 0.8, 0.53, 'eye'),
        ],
      },
      jaw: { at: [0.7, 0.5], parts: [ringed('face', [[0.7, 0.49, 0.06, 0.035], [0.65, 0.64, 0.035, 0.03]], { seg: 5 })] },
      ear: { at: [0.085, 0.85, 0.43], parts: [{ tube: [[0.08, 0.85, 0.43], [0.15, 0.82, 0.43], [0.21, 0.77, 0.43]], r: [[0.03, 0.035], [0.03, 0.045], [0.012, 0.015]], seg: 4, c: 'face' }] },
      tail: { at: [[0.68, -0.46]], parts: [[ringed('wool', [[0.69, -0.45, 0.05, 0.05], [0.6, -0.54, 0.06, 0.06], [0.5, -0.56, 0.02, 0.02]], { seg: 5 })]] },
    }),
  }),
  model({
    id: 'pig',
    about: 'Pink pig with a flat snout, ears over its eyes and a curl of a tail',
    tags: ['animal', 'character', 'farm', 'four-legged'],
    palette: { coat: 'orange', leg: 'orange', snout: 'red', hoof: 'plum', eye: 'ink' },
    collider: 'cyl',
    parts: swine(false),
  }),
  model({
    id: 'boar',
    about: 'Wild boar: heavy shoulders, a ridge of bristles and white tusks',
    tags: ['animal', 'character', 'forest', 'four-legged', 'predator'],
    palette: { coat: 'plum', leg: 'night', mane: 'ink', snout: 'red', tusk: 'white', hoof: 'ink', eye: 'sand' },
    collider: 'cyl',
    parts: swine(true),
  }),
  model({
    id: 'rabbit',
    about: 'Rabbit with long ears, strong hind legs and a white scut',
    tags: ['animal', 'character', 'forest', 'farm', 'four-legged', 'prey'],
    palette: { coat: 'mist', belly: 'white', inner: 'orange', dark: 'ink' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.2, -0.1],
      chest: [0.18, 0.06],
      neck: [0.2, 0.11],
      head: [0.28, 0.15],
      fore: { x: 0.04, at: [[0.15, 0.1], [0.095, 0.07], [0.055, 0.095], [0.028, 0.105]], r: [[0.03, 0.04], 0.03, 0.03, 0.03], c: ['coat', 'coat', 'belly'], seg: 4, foot: { w: 0.07, front: 0.04, back: 0.022, c: 'belly' } },
      hind: { x: 0.055, at: [[0.17, -0.1], [0.12, 0.0], [0.075, -0.13], [0.028, -0.05]], r: [[0.036, 0.07], 0.036, 0.031, 0.031], c: ['coat', 'coat', 'belly'], seg: 4, foot: { w: 0.07, front: 0.055, back: 0.03, c: 'belly' } },
      parts: {
        hips: [ringed('coat', [[0.17, -0.2, 0.03, 0.035], [0.175, -0.16, 0.075, 0.085], [0.185, -0.07, 0.085, 0.095], [0.175, 0.03, 0.068, 0.075], [0.185, 0.11, 0.05, 0.062], [0.2, 0.145, 0.025, 0.03]], { bend: 'chest', seg: 7 })],
        neck: [ringed('coat', [[0.2, 0.09, 0.05, 0.055], [0.28, 0.15, 0.045, 0.05]], { seg: 5 })],
        head: [
          ringed('coat', [[0.285, 0.09, 0.04, 0.04], [0.295, 0.125, 0.065, 0.062], [0.285, 0.18, 0.06, 0.056], [0.27, 0.215, 0.035, 0.034]], { seg: 6 }),
          { ball: [0.075, 0.062, 0.07], at: [0, 0.262, 0.205], seg: 5, c: 'belly' },
          eyes(0.073, 0.298, 0.178, 'dark'),
        ],
      },
      jaw: { at: [0.25, 0.16], parts: [{ box: [0.062, 0.03, 0.065], at: [0, 0.243, 0.185], c: 'belly' }] },
      ear: { at: [0.03, 0.34, 0.11], parts: [{ tube: [[0.03, 0.33, 0.11], [0.05, 0.42, 0.095], [0.06, 0.52, 0.07]], r: [[0.022, 0.018], [0.034, 0.022], [0.012, 0.012]], seg: 4, c: 'coat' }, { slab: [[-0.03, -0.07], [0.03, -0.07], [0.033, 0.01], [0, 0.075], [-0.033, 0.01]], depth: 0.02, at: [0.05, 0.42, 0.108], rot: [-10, 0, -8], c: 'inner' }] },
      tail: { at: [[0.21, -0.19]], parts: [[{ ball: [0.085, 0.085, 0.08], at: [0, 0.215, -0.215], seg: 5, c: 'belly' }]] },
    }),
  }),
  model({
    id: 'bear',
    about: 'Black bear: a hump over heavy forelegs, round ears, a pale muzzle',
    tags: ['animal', 'character', 'forest', 'four-legged', 'predator'],
    palette: { coat: 'night', limb: 'ink', muzzle: 'sand', dark: 'ink' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.92, -0.42],
      chest: [0.95, 0.34],
      neck: [0.98, 0.52],
      head: [1.02, 0.78],
      fore: { x: 0.19, at: [[0.78, 0.44], [0.52, 0.34], [0.22, 0.42], [0.075, 0.43]], r: [[0.12, 0.19], [0.1, 0.125], 0.09, 0.085], c: ['limb', 'limb', 'limb'], foot: { w: 0.21, front: 0.14, back: 0.075, c: 'dark' } },
      hind: { x: 0.19, at: [[0.82, -0.44], [0.52, -0.28], [0.22, -0.5], [0.075, -0.4]], r: [[0.13, 0.23], [0.11, 0.14], 0.09, 0.085], c: ['limb', 'limb', 'limb'], foot: { w: 0.21, front: 0.14, back: 0.09, c: 'dark' } },
      parts: {
        hips: [ringed('coat', [[0.88, -0.74, 0.1, 0.11], [0.86, -0.66, 0.22, 0.23], [0.87, -0.4, 0.28, 0.29], [0.84, -0.02, 0.28, 0.28], [0.88, 0.32, 0.28, 0.33], [0.88, 0.56, 0.21, 0.27], [0.92, 0.68, 0.12, 0.16]], { bend: 'chest', seg: 9 })],
        neck: [ringed('coat', [[0.94, 0.5, 0.2, 0.24], [1.0, 0.7, 0.18, 0.2], [1.03, 0.78, 0.15, 0.16]], { seg: 8 })],
        head: [
          ringed('limb', [[1.06, 0.66, 0.12, 0.11], [1.07, 0.75, 0.205, 0.18], [1.05, 0.9, 0.18, 0.16], [1.0, 0.98, 0.11, 0.1]], { seg: 8 }),
          ringed('muzzle', [[0.995, 0.94, 0.11, 0.09], [0.97, 1.09, 0.085, 0.07], [0.97, 1.14, 0.06, 0.05]], { seg: 7 }),
          { box: [0.09, 0.07, 0.07], at: [0, 1.02, 1.13], c: 'dark' },
          eyes(0.174, 1.09, 0.93, 'muzzle'),
        ],
      },
      jaw: { at: [0.92, 0.9], parts: [ringed('muzzle', [[0.915, 0.89, 0.09, 0.045], [0.9, 1.07, 0.06, 0.035]], { seg: 6 })] },
      ear: { at: [0.14, 1.2, 0.73], parts: [{ ball: [0.14, 0.15, 0.08], at: [0.155, 1.25, 0.73], seg: 6, c: 'coat' }] },
      tail: { at: [[0.95, -0.72]], parts: [[{ ball: [0.13, 0.15, 0.14], at: [0, 0.94, -0.75], seg: 5, c: 'limb' }]] },
    }),
  }),
  model({
    id: 'hen',
    about: 'White hen with a red comb; two legs and wings',
    tags: ['animal', 'character', 'farm', 'bird'],
    palette: { coat: 'white', comb: 'red', leg: 'sand', wing: 'mist', dark: 'ink' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.27, -0.02],
      neck: [0.33, 0.08],
      head: [0.45, 0.11],
      hind: { x: 0.055, at: [[0.22, -0.01], [0.17, 0.04], [0.11, -0.03], [0.02, 0.0]], r: [[0.038, 0.05], 0.034, 0.03, 0.03], c: ['coat', 'coat', 'leg'], seg: 5, foot: { w: 0.08, front: 0.06, back: 0.035, c: 'leg' } },
      parts: {
        hips: [ringed('coat', [[0.34, -0.22, 0.03, 0.05], [0.3, -0.14, 0.08, 0.085], [0.27, -0.02, 0.105, 0.115], [0.29, 0.08, 0.085, 0.1], [0.33, 0.14, 0.035, 0.05]], { seg: 7 })],
        neck: [ringed('coat', [[0.32, 0.06, 0.07, 0.075], [0.45, 0.115, 0.042, 0.045]], { seg: 6 })],
        head: [
          { ball: [0.125, 0.125, 0.14], at: [0, 0.475, 0.125], seg: 7, c: 'coat' },
          { cone: [0.06, 0.09, 0.06], at: [0, 0.467, 0.218], rot: [90, 0, 0], seg: 4, c: 'leg' },
          { slab: [[-0.05, 0], [0.05, 0], [0.065, 0.055], [0.03, 0.035], [0.005, 0.07], [-0.02, 0.035], [-0.055, 0.05]], depth: 0.035, at: [0, 0.522, 0.125], rot: [0, 90, 0], c: 'comb' },
          { box: [0.03, 0.07, 0.062], at: [0, 0.405, 0.18], c: 'comb' },
          eyes(0.071, 0.49, 0.143, 'dark'),
        ],
      },
      wing: { at: [0.085, 0.33, 0.06], parts: [{ tube: [[0.095, 0.31, 0.07], [0.115, 0.29, -0.03], [0.1, 0.31, -0.19]], r: [[0.02, 0.05], [0.025, 0.08], [0.01, 0.02]], seg: 5, c: 'wing' }] },
      tail: { at: [[0.34, -0.17]], parts: [[{ slab: [[0, -0.05], [0.13, 0.02], [0.17, 0.13], [0.1, 0.16], [0.02, 0.07]], depth: 0.06, at: [0, 0.34, -0.17], rot: [0, 90, 0], c: 'coat' }]] },
    }),
  }),
  model({
    id: 'crow',
    about: 'Crow with a strong beak; two legs and wings that open',
    tags: ['animal', 'character', 'forest', 'town', 'bird'],
    palette: { coat: 'ink', wing: 'night', beak: 'slate', leg: 'slate', eye: 'white' },
    collider: 'cyl',
    parts: animalParts({
      hips: [0.21, -0.03],
      neck: [0.25, 0.07],
      head: [0.32, 0.11],
      hind: { x: 0.04, at: [[0.17, -0.02], [0.13, 0.02], [0.085, -0.03], [0.02, -0.01]], r: [[0.03, 0.04], 0.03, 0.03, 0.03], c: ['coat', 'coat', 'leg'], seg: 4, foot: { w: 0.066, front: 0.05, back: 0.035, c: 'leg' } },
      parts: {
        hips: [ringed('coat', [[0.19, -0.19, 0.025, 0.03], [0.205, -0.11, 0.06, 0.06], [0.215, 0.0, 0.075, 0.08], [0.24, 0.08, 0.055, 0.062], [0.26, 0.12, 0.025, 0.03]], { seg: 7 })],
        neck: [ringed('coat', [[0.25, 0.06, 0.05, 0.055], [0.33, 0.115, 0.044, 0.046]], { seg: 6 })],
        head: [
          { ball: [0.12, 0.115, 0.14], at: [0, 0.34, 0.125], seg: 7, c: 'coat' },
          { cone: [0.06, 0.12, 0.06], at: [0, 0.327, 0.235], rot: [96, 0, 0], seg: 4, c: 'beak' },
          eyes(0.067, 0.35, 0.145, 'eye'),
        ],
      },
      wing: { at: [0.06, 0.26, 0.04], parts: [{ tube: [[0.07, 0.24, 0.06], [0.085, 0.225, -0.05], [0.055, 0.2, -0.26]], r: [[0.018, 0.04], [0.02, 0.062], [0.01, 0.022]], seg: 5, c: 'wing' }] },
      tail: { at: [[0.2, -0.16]], parts: [[{ box: [0.08, 0.03, 0.17], at: [0, 0.185, -0.23], rot: [-8, 0, 0], c: 'wing' }]] },
    }),
  }),
];

