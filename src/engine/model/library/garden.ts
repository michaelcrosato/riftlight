import { sq } from '../../math';
import { model } from '../helpers';
import type { Part, Vec3 } from '../types';
import { polar } from './nature';

export const hedge = model({
  id: 'hedge',
  about: 'Clipped garden hedge, `len` long and `h` high: a dark block of leaves under a shoulder of green clumps with lime tips; square ends, so lengths join into walls and mazes',
  tags: ['garden', 'nature', 'plant', 'wall'],
  palette: { deep: 'teal', leaf: 'green', tip: 'lime' },
  params: { len: [2, 0.8, 4], h: [1.1, 0.5, 2.2] },
  collider: 'box',
  parts: (p, rng) => {
    const [len, h] = [p.len!, p.h!];
    const d = 0.7;
    const n = Math.max(2, Math.round(len / 0.62));
    const step = len / n;
    const along = (i: number): number => (i + 0.5) * step - len / 2;
    const clump = (w: number, k: number, at: Vec3, c: string): Part => ({ lump: [w, k, w * 0.9], at, rot: [0, rng.range(0, 360), 0], seed: rng.int(1, 999), c });
    return [
      { box: [len, h * 0.86, d], at: [0, h * 0.43, 0], c: 'deep', name: 'body' },
      // leaves over its shoulders and a few on its faces, never past the ends
      ...Array.from({ length: n }, (_, i) => clump(step * 1.02, 0.34, [along(i), h - 0.16 + rng.range(-0.03, 0.03), rng.range(-0.06, 0.06)], 'leaf')),
      ...[-1, 1].flatMap((side) => {
        const rows = h > 0.85 ? 2 : 1;
        return Array.from({ length: n * rows }, (_, k): Part => {
          const row = Math.floor(k / n);
          const w = step * rng.range(0.8, 1.02);
          const tall = (h / (rows + 0.35)) * 0.62;
          const x = along(k % n) + (row ? step * 0.3 : 0) * (k % n === n - 1 ? -0.4 : 1);
          return { lump: [w, tall, 0.2], at: [Math.min(len / 2 - w / 2, Math.max(w / 2 - len / 2, x)), h * (rows === 1 ? 0.42 : 0.24 + 0.34 * row), side * (d / 2 - 0.02)], seed: rng.int(1, 999), c: 'leaf' };
        });
      }),
      ...Array.from({ length: Math.max(1, Math.round(n * 0.6)) }, () => clump(0.24, 0.16, [rng.range(-0.5, 0.5) * (len - 0.4), h + 0.01, rng.range(-0.18, 0.18)], 'tip')),
    ];
  },
});

export const hedgeArch = model({
  id: 'hedge-arch',
  about: 'Archway clipped out of a hedge, 2.6 m tall with an opening a hero walks through: two leafy pillars and a round head of green clumps, white flowers in it',
  tags: ['garden', 'nature', 'plant', 'gate', 'door'],
  palette: { deep: 'teal', leaf: 'green', tip: 'lime', flower: 'white' },
  params: { gap: [1.4, 1.1, 2.4] },
  collider: 'parts',
  parts: (p, rng) => {
    const half = p.gap! / 2;
    const w = 0.5;
    const top = 1.55; // where the head springs from
    const r = half + w / 2;
    const n = 7;
    const clump = (k: number, at: Vec3, c: string): Part => ({ lump: [k, k * 0.86, 0.72], at, rot: [0, 0, rng.range(0, 360)], seed: rng.int(1, 999), c, collide: false });
    return [
      ...[-1, 1].flatMap((s): Part[] => [
        { box: [w, top + 0.1, 0.6], at: [s * r, (top + 0.1) / 2, 0], c: 'deep', name: s < 0 ? 'pillar' : 'pillar2' },
        ...[0.36, 0.8, 1.26].map((y, i) => clump(0.6, [s * r + (i % 2 ? 0.05 : -0.05), y, 0], 'leaf')),
      ]),
      ...Array.from({ length: n }, (_, i) => {
        const a = (Math.PI * i) / (n - 1);
        return clump(0.68, [Math.cos(a) * r, top + Math.sin(a) * r * 0.82, 0], i % 2 ? 'leaf' : 'deep');
      }),
      ...Array.from({ length: 4 }, (_, i) => {
        const a = (Math.PI * (i + 1)) / 5;
        return clump(0.3, [Math.cos(a) * (r + 0.22), top + Math.sin(a) * (r * 0.82 + 0.22), 0.1], 'tip');
      }),
      ...Array.from({ length: 6 }, (_, i): Part => {
        const a = Math.PI * ((i + 0.5) / 6);
        return { ball: [0.12, 0.12, 0.1], at: [Math.cos(a) * r, top + Math.sin(a) * r * 0.82, (i % 2 ? 1 : -1) * 0.37], seg: 6, c: 'flower', collide: false };
      }),
    ];
  },
});

export const topiary = model({
  id: 'topiary',
  about: 'Clipped tree in a white planter, 1.9 m tall: three green balls one on another on a red stem, the top one lime',
  tags: ['garden', 'nature', 'plant', 'tree'],
  palette: { pot: 'white', band: 'mist', soil: 'plum', stem: 'red', leaf: 'green', leaf2: 'lime' },
  params: { h: [1.9, 1.2, 2.6] },
  collider: 'cyl',
  parts: (p) => {
    const s = p.h! / 1.9;
    return [
      { cyl: [0.5 * s, 0.4 * s, 0.5 * s], at: [0, 0.2 * s, 0], top: 1, seg: 8, c: 'pot', name: 'pot' },
      { cyl: [0.58 * s, 0.09 * s, 0.58 * s], at: [0, 0.4 * s, 0], seg: 8, c: 'band' },
      { cyl: [0.42 * s, 0.04 * s, 0.42 * s], at: [0, 0.45 * s, 0], seg: 8, c: 'soil' },
      { cyl: [0.1 * s, 1.1 * s, 0.1 * s], at: [0, 0.95 * s, 0], seg: 5, c: 'stem' },
      { ball: [0.72 * s, 0.6 * s, 0.72 * s], at: [0, 0.86 * s, 0], seg: 9, c: 'leaf' },
      { ball: [0.54 * s, 0.46 * s, 0.54 * s], at: [0, 1.33 * s, 0], seg: 8, c: 'leaf' },
      { ball: [0.36 * s, 0.32 * s, 0.36 * s], at: [0, 1.72 * s, 0], seg: 7, c: 'leaf2' },
    ];
  },
});

export const blossomTree = model({
  id: 'blossom-tree',
  about: 'Tree in blossom (cherry, plum, apple): a crooked plum trunk forking into three boughs under loose white and cream clouds of flowers, fallen petals about its foot; give `bloom` another colour for spring or autumn; `h` is its height',
  tags: ['garden', 'nature', 'tree', 'spring'],
  palette: { bark: 'plum', bloom: 'white', bloom2: 'sand', shade: 'mist', bud: 'red' },
  params: { h: [3.6, 2.4, 5] },
  collider: 'cyl',
  parts: (p, rng) => {
    const s = p.h! / 3.6;
    const phase = rng.range(0, 360);
    const fork = 1.25 * s;
    const boughs = [0, 1, 2].map((i) => {
      const [x, z] = polar(phase + i * 120 + rng.range(-18, 18), s * rng.range(0.85, 1.1));
      return [x, s * (2.3 + 0.28 * i), z] as const;
    });
    const cloud = (k: number, at: Vec3, c: string): Part => ({ lump: [k, k * 0.66, k * 0.94], at, rot: [0, rng.range(0, 360), 0], seed: rng.int(1, 999), c });
    return [
      { tube: [[0, 0, 0], [0, 0.16 * s, 0], [0.1 * s, 0.65 * s, 0.05 * s], [0, fork, 0]], r: [0.2 * s, 0.14 * s], seg: 6, c: 'bark', name: 'trunk' },
      ...boughs.map(([x, y, z]): Part => ({ tube: [[0, fork - 0.05 * s, 0], [x * 0.55, (fork + y) / 2 - 0.08 * s, z * 0.55], [x, y, z]], r: [0.12 * s, 0.06 * s], seg: 5, c: 'bark' })),
      ...boughs.flatMap(([x, y, z], i): Part[] => [cloud(s * 1.25, [x, y, z], 'shade'), cloud(s * 0.85, [x * 1.15, y + 0.34 * s, z * 1.15], i === 1 ? 'bloom2' : 'bloom'), { ball: [0.14 * s, 0.14 * s, 0.14 * s], at: [x * 1.5, y + 0.12 * s, z * 1.5], seg: 5, c: 'bud' }]),
      cloud(s * 1.3, [0, 3.1 * s, 0], 'bloom'),
      ...Array.from({ length: 7 }, (): Part => {
        const [x, z] = polar(rng.range(0, 360), s * rng.range(0.5, 1.5));
        return { box: [0.18, 0.04, 0.15], at: [x, 0.02, z], rot: [0, rng.range(0, 90), 0], c: 'bloom', collide: false };
      }),
    ];
  },
});

export const pond = model({
  id: 'pond',
  about: 'Garden pond, `w` by `d`: still navy water with sky in it inside a rim of pale stones in two sizes, lily pads at one end; shallow enough to stand on any floor',
  tags: ['garden', 'nature', 'water'],
  palette: { water: 'navy', shine: 'blue', stone: 'mist', stone2: 'white', pad: 'green', pad2: 'lime', petal: 'white', heart: 'sand' },
  params: { w: [3.4, 2, 6], d: [2.4, 1.6, 5] },
  collider: 'cyl',
  parts: (p, rng) => {
    const [rx, rz] = [p.w! / 2 - 0.2, p.d! / 2 - 0.2];
    const round = Math.PI * (3 * (rx + rz) - Math.sqrt((3 * rx + rz) * (rx + 3 * rz)));
    const n = Math.round(round / 0.42);
    const sheen = (x: number, z: number, w: number): Part => ({ box: [w, 0.02, 0.08], at: [x * rx, 0.08, z * rz], c: 'shine' });
    return [
      { cyl: [rx * 2, 0.07, rz * 2], at: [0, 0.035, 0], seg: 14, c: 'water', name: 'water' },
      sheen(0.25, -0.35, rx * 0.7),
      sheen(0.05, -0.16, rx * 0.42),
      sheen(0.42, 0.28, rx * 0.34),
      ...Array.from({ length: n }, (_, i): Part => {
        const a = (Math.PI * 2 * (i + rng.range(-0.18, 0.18))) / n;
        const k = rng.range(0.34, 0.5) * (i % 3 ? 0.86 : 1.1);
        return { lump: [k, k * 0.62, k * 0.8], at: [Math.cos(a) * rx, k * 0.31, Math.sin(a) * rz], rot: [0, rng.range(0, 360), 0], seed: rng.int(1, 999), c: i % 3 ? 'stone' : 'stone2' };
      }),
      { use: 'lily-pads', params: { r: Math.max(0.5, Math.min(0.8, rz * 0.55)) }, scale: Math.min(1, rz), at: [-rx * 0.24, 0.08, rz * 0.08], palette: { pad: 'pad', pad2: 'pad2', petal: 'petal', heart: 'heart' } },
    ];
  },
});

export const paperLantern = model({
  id: 'paper-lantern',
  about: 'Round paper lantern on a bent post, 1.9 m tall: an orange globe with glowing bands, dark caps and a tassel; `lit` 0 is a red one gone dark (leave its light out)',
  tags: ['garden', 'lighting', 'festival'],
  palette: { post: 'plum', iron: 'night', paper: 'orange', band: 'sand', out: 'red', foot: 'mist' },
  params: { lit: [1, 0, 1] },
  collider: 'cyl',
  light: { at: [0.48, 1.24, 0], c: 'band', intensity: 1.5, radius: 4, flicker: 'candle' },
  parts: (p) => {
    const lit = p.lit! >= 0.5;
    return [
      { cyl: [0.34, 0.1, 0.34], at: [0, 0.05, 0], seg: 7, c: 'foot' },
      { tube: [[0, 0.05, 0], [0, 1.45, 0], [0.14, 1.76, 0], [0.5, 1.8, 0]], r: [0.05, 0.04], seg: 6, c: 'post', name: 'post' },
      { box: [0.06, 0.16, 0.06], at: [0.48, 1.7, 0], c: 'iron' },
      {
        name: 'lantern',
        at: [0.48, 1.36, 0],
        pivot: true,
        group: [
          { cyl: [0.2, 0.07, 0.2], at: [0, 0.25, 0], seg: 8, c: 'iron' },
          { ball: [0.5, 0.46, 0.5], seg: 9, c: lit ? 'paper' : 'out' },
          ...[-0.08, 0.06].map((y): Part => {
            const w = 0.53 * Math.sqrt(1 - sq(y / 0.27));
            return { cyl: [w, 0.05, w], at: [0, y, 0], seg: 9, c: lit ? 'band' : 'foot', glow: lit };
          }),
          { cyl: [0.2, 0.07, 0.2], at: [0, -0.24, 0], seg: 8, c: 'iron' },
          { box: [0.07, 0.2, 0.07], at: [0, -0.37, 0], c: 'post' },
        ],
      },
    ];
  },
});

export const steppingStones = model({
  id: 'stepping-stones',
  about: 'Path of flat stepping stones that wanders `len` metres along Z, in two greys; lengths join end to end',
  tags: ['garden', 'nature', 'stone', 'path', 'ground'],
  palette: { stone: 'slate', stone2: 'mist' },
  params: { len: [3, 1.2, 6] },
  collider: 'none',
  parts: (p, rng) => {
    const n = Math.max(2, Math.round(p.len! / 0.6));
    const step = p.len! / n;
    return Array.from({ length: n }, (_, i): Part => {
      const k = step * rng.range(0.78, 0.94);
      const wander = Math.sin((i / n) * Math.PI * 2) * 0.16;
      return { cyl: [k, 0.06, k * rng.range(0.8, 0.95)], at: [wander + rng.range(-0.05, 0.05), 0.03, (i + 0.5) * step - p.len! / 2], rot: [0, rng.range(0, 60), 0], top: 0.9, seg: rng.int(5, 7), c: rng.chance(0.35) ? 'stone2' : 'stone' };
    });
  },
});

export const GARDEN = [hedge, hedgeArch, topiary, blossomTree, pond, paperLantern, steppingStones];
