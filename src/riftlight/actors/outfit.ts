/**
 * What the hero wears shows: a helm, a coat, gloves and boots on the hero's model, in the shape of what they protect
 * by (`ar` plate, `ev` leather, `es` cloth; an ornate one from the middle of the tiers on) and the colours of their
 * tier, the ones of their icon (`loot/finish.ts`). The stats say what is worn (`look.<slot>`, set by `itemMods.ts`),
 * so a guest's copy, a trial's hero and a save-state show it with nothing more to do.
 *
 *   const outfit = new Outfit(model);
 *   outfit.wear((slot) => sheet.get(`look.${slot}`));   // cheap to call again: nothing happens unless it changed
 *
 * A piece is parts for joints of the hero's rig (`game/hero/rig.ts`), in metres from the joint; `Arm`, `Forearm`,
 * `Hand`, `Leg`, `Shin` and `Foot` are the left one's and mirrored for the right. Look at them on the body:
 * `npm run anim -- sheet Idle --wear titan-helm,ruinforged-plate`.
 */
import type { Mesh, Object3D } from 'three/webgpu';
import { buildModel } from '../../engine/model';
import type { ModelDef, Part, Prim } from '../../engine/model/types';
import { PALETTE, type PaletteColor } from '../../engine/palette';
import { toonMaterial } from '../../engine/render/toon';
import { type ArmourLine, type Finish, FINISHES, readLook } from '../loot/finish';
import { drop, freeOwn, like } from './weapons';

export const WORN_SLOTS = ['helm', 'body', 'gloves', 'boots'] as const;
export type WornSlot = (typeof WORN_SLOTS)[number];

/** The colours of a piece: its material lit, plain and shaded, its trim lit, plain and shaded (`g`: the trim's light, glowing). */
type Tone = 'l' | 'm' | 'd' | 'u' | 't' | 'v';
type Joint = 'Head' | 'Torso' | 'Arm' | 'Forearm' | 'Hand' | 'Leg' | 'Shin' | 'Foot';
const PAIRED: ReadonlySet<Joint> = new Set(['Arm', 'Forearm', 'Hand', 'Leg', 'Shin', 'Foot']);

interface Piece {
  /** What of the body itself takes its colours; `R` / `L` are added for the names of pairs. */
  readonly tint?: Readonly<Record<string, Tone>>;
  /** What of the body it covers. */
  readonly hide?: readonly string[];
  readonly parts: Partial<Record<Joint, readonly Part[]>>;
  /** What the ornate one has besides. */
  readonly ornate: Partial<Record<Joint, readonly Part[]>>;
}

type V3 = readonly [number, number, number];
const box = (size: V3, at: V3, c: Tone, rot?: V3): Prim => ({ box: size, at, c, ...(rot ? { rot } : {}) });
const gem = (size: V3, at: V3, rot?: V3): Prim => ({ box: size, at, c: 'u', glow: true, ...(rot ? { rot } : {}) });
/** On both sides of the body's middle. */
const both = (...parts: Part[]): Part => ({ mirror: parts });

const HAIR = ['Hat', 'Brim', 'HairBack', 'LockR', 'LockL'] as const;

const PIECES: Readonly<Record<WornSlot, Readonly<Record<ArmourLine, Piece>>>> = {
  helm: {
    ar: {
      hide: [...HAIR, 'Nose'],
      parts: {
        Head: [
          box([0.54, 0.2, 0.52], [0, 0.43, -0.01], 'm'),
          box([0.4, 0.08, 0.4], [0, 0.56, -0.01], 'm'),
          box([0.07, 0.1, 0.44], [0, 0.6, -0.02], 't'),
          box([0.56, 0.06, 0.54], [0, 0.335, -0.01], 't'),
          box([0.54, 0.28, 0.1], [0, 0.2, -0.22], 'm'),
          box([0.06, 0.2, 0.04], [0, 0.22, 0.24], 'm'),
          both(box([0.06, 0.28, 0.36], [0.25, 0.2, -0.02], 'm'), box([0.12, 0.15, 0.05], [0.19, 0.08, 0.225], 'm')),
        ],
      },
      ornate: {
        Head: [
          both(box([0.12, 0.1, 0.11], [0.31, 0.44, 0], 't'), box([0.08, 0.2, 0.09], [0.37, 0.56, 0], 'u', [0, 0, -14])),
          box([0.5, 0.09, 0.05], [0, 0.35, 0.25], 'd'),
          gem([0.09, 0.09, 0.03], [0, 0.44, 0.26], [0, 0, 45]),
        ],
      },
    },
    ev: {
      hide: [...HAIR, 'Tail', 'Tie'],
      parts: {
        Head: [
          box([0.54, 0.16, 0.5], [0, 0.45, -0.02], 'm'),
          box([0.36, 0.1, 0.36], [0, 0.56, -0.08], 'm'),
          box([0.18, 0.14, 0.18], [0, 0.5, -0.3], 'd'),
          box([0.54, 0.44, 0.1], [0, 0.2, -0.23], 'm'),
          box([0.5, 0.06, 0.06], [0, 0.4, 0.235], 't'),
          both(box([0.07, 0.42, 0.42], [0.255, 0.2, -0.04], 'm'), box([0.05, 0.38, 0.05], [0.24, 0.2, 0.19], 't')),
        ],
      },
      ornate: {
        Head: [both(box([0.05, 0.26, 0.13], [0.29, 0.58, -0.08], 't', [0, 0, -20])), box([0.46, 0.13, 0.04], [0, 0.06, 0.225], 'd')],
      },
    },
    es: {
      parts: {
        Head: [
          box([0.54, 0.06, 0.52], [0, 0.4, -0.01], 'm'),
          both(box([0.05, 0.08, 0.04], [0.14, 0.46, 0.24], 'm')),
          gem([0.09, 0.11, 0.04], [0, 0.44, 0.255]),
        ],
      },
      ornate: {
        Head: [
          both(box([0.05, 0.16, 0.04], [0.14, 0.5, 0.24], 't'), box([0.04, 0.14, 0.05], [0.265, 0.48, 0.1], 't'), box([0.04, 0.14, 0.05], [0.265, 0.48, -0.12], 't')),
          // the halo over it
          both(gem([0.04, 0.03, 0.36], [0.18, 0.72, -0.02])),
          gem([0.32, 0.03, 0.04], [0, 0.72, 0.14]),
          gem([0.32, 0.03, 0.04], [0, 0.72, -0.18]),
        ],
      },
    },
  },
  body: {
    ar: {
      tint: { Tunic: 'd', Chest: 'd', Sleeve: 'd', Forearm_Mesh: 'd' },
      hide: ['Trim'],
      parts: {
        Torso: [box([0.6, 0.32, 0.42], [0, 0.4, 0], 'm'), box([0.57, 0.12, 0.39], [0, 0.23, 0], 'l'), box([0.07, 0.32, 0.03], [0, 0.4, 0.215], 't')],
        Arm: [box([0.22, 0.14, 0.25], [0.02, 0.03, 0], 'm'), box([0.23, 0.04, 0.26], [0.02, -0.05, 0], 't')],
        Leg: [box([0.22, 0.18, 0.25], [0, -0.06, 0], 'm')],
      },
      ornate: {
        Torso: [gem([0.14, 0.14, 0.03], [0, 0.44, 0.225], [0, 0, 45]), box([0.5, 0.64, 0.04], [0, 0.2, -0.26], 'v', [7, 0, 0])],
        Arm: [box([0.26, 0.08, 0.28], [0.04, 0.12, 0], 't'), box([0.08, 0.14, 0.1], [0.12, 0.2, 0], 'u', [0, 0, -20])],
        Leg: [box([0.23, 0.04, 0.26], [0, -0.14, 0], 't')],
      },
    },
    ev: {
      tint: { Tunic: 'm', Chest: 'm', Sleeve: 'd', Forearm_Mesh: 'd' },
      parts: {
        Torso: [
          box([0.08, 0.62, 0.03], [0, 0.34, 0.19], 't', [0, 0, 38]),
          both(box([0.25, 0.28, 0.03], [0.15, -0.07, -0.18], 'm', [5, 0, 0]), box([0.25, 0.05, 0.035], [0.15, -0.2, -0.19], 't', [5, 0, 0])),
        ],
        Arm: [box([0.21, 0.09, 0.23], [0.01, 0.04, 0], 't')],
      },
      ornate: {
        Torso: [both(box([0.2, 0.26, 0.03], [0.14, -0.28, -0.21], 'm', [8, 0, 0]), box([0.21, 0.05, 0.035], [0.14, -0.4, -0.225], 't', [8, 0, 0])), box([0.48, 0.16, 0.06], [0, 0.66, -0.2], 't', [-10, 0, 0])],
        Arm: [box([0.25, 0.06, 0.27], [0.03, 0.1, 0], 'u'), box([0.05, 0.18, 0.2], [0.15, 0.14, -0.03], 't', [0, 0, -30])],
      },
    },
    es: {
      tint: { Tunic: 'm', Chest: 'm', Sleeve: 'm', Forearm_Mesh: 'm', Trim: 't' },
      parts: {
        Torso: [
          box([0.59, 0.1, 0.39], [0, 0.13, 0], 't'),
          box([0.34, 0.46, 0.03], [0, -0.12, 0.19], 'm', [-6, 0, 0]),
          box([0.1, 0.46, 0.035], [0, -0.12, 0.195], 't', [-6, 0, 0]),
          box([0.48, 0.5, 0.03], [0, -0.14, -0.19], 'm', [7, 0, 0]),
        ],
        Forearm: [box([0.21, 0.13, 0.22], [0, -0.1, 0], 'm'), box([0.22, 0.04, 0.23], [0, -0.17, 0], 't')],
        Leg: [box([0.24, 0.34, 0.27], [0, -0.15, 0], 'd')],
      },
      ornate: {
        Torso: [both(box([0.05, 0.22, 0.28], [0.23, 0.7, -0.08], 't', [0, 0, -8])), box([0.44, 0.24, 0.05], [0, 0.7, -0.22], 't', [-8, 0, 0]), gem([0.13, 0.13, 0.03], [0, 0.46, 0.19], [0, 0, 45])],
        Arm: [box([0.28, 0.06, 0.28], [0.05, 0.08, 0], 't'), box([0.12, 0.05, 0.24], [0.2, 0.13, 0], 'u', [0, 0, 24])],
      },
    },
  },
  gloves: {
    ar: {
      tint: { Glove: 'm' },
      parts: { Forearm: [box([0.18, 0.13, 0.19], [0, -0.09, 0], 'm'), box([0.2, 0.04, 0.21], [0, -0.02, 0], 't')] },
      ornate: { Forearm: [box([0.05, 0.18, 0.11], [0.11, -0.05, 0], 't', [0, 0, -10])], Hand: [box([0.2, 0.05, 0.2], [0, -0.01, 0.01], 't')] },
    },
    ev: {
      tint: { Glove: 'm' },
      parts: { Forearm: [box([0.16, 0.11, 0.17], [0, -0.1, 0], 'm'), box([0.17, 0.035, 0.18], [0, -0.05, 0], 't')] },
      ornate: { Forearm: [box([0.17, 0.035, 0.18], [0, -0.12, 0], 't')], Hand: [box([0.19, 0.04, 0.19], [0, -0.09, 0.01], 'u')] },
    },
    es: {
      tint: { Glove: 'm' },
      parts: { Forearm: [box([0.18, 0.05, 0.19], [0, -0.13, 0], 't')] },
      ornate: { Forearm: [box([0.19, 0.03, 0.2], [0, -0.07, 0], 't')], Hand: [gem([0.03, 0.08, 0.08], [0.095, -0.06, 0.01])] },
    },
  },
  boots: {
    ar: {
      tint: { Shoe: 'm', Shin_Mesh: 'd', Cuff: 't' },
      parts: { Shin: [box([0.2, 0.2, 0.22], [0, -0.1, 0], 'm'), box([0.16, 0.13, 0.06], [0, 0, 0.12], 't')], Foot: [box([0.22, 0.06, 0.1], [0, -0.03, 0.18], 't')] },
      ornate: { Shin: [box([0.04, 0.2, 0.12], [0.12, -0.05, -0.02], 'u', [0, 0, -8])] },
    },
    ev: {
      tint: { Shoe: 'm', Shin_Mesh: 'm', Cuff: 't' },
      parts: { Shin: [box([0.21, 0.09, 0.23], [0, 0, 0], 't')] },
      ornate: { Shin: [box([0.03, 0.16, 0.18], [0.115, -0.1, -0.1], 'u', [24, 0, 0])], Foot: [box([0.22, 0.04, 0.12], [0, 0, 0.02], 't')] },
    },
    es: {
      tint: { Shoe: 'm', Shin_Mesh: 'd', Cuff: 't' },
      parts: { Foot: [box([0.1, 0.07, 0.07], [0, 0, 0.21], 't')] },
      ornate: { Shin: [box([0.03, 0.14, 0.16], [0.11, -0.14, -0.1], 'u', [24, 0, 0])], Foot: [box([0.22, 0.035, 0.33], [0, 0.015, 0.05], 't')] },
    },
  },
};

/** A part of a pair (a box: see `box`, `gem`) on the other side of the body. */
function flip(part: Part): Part {
  const { at: [x, y, z] = [0, 0, 0], rot } = part as Prim;
  return { ...(part as Prim), at: [-x, y, z], ...(rot ? { rot: [rot[0], -rot[1], -rot[2]] } : {}) };
}

const colorsOf = ({ m, t }: Finish): Record<Tone, PaletteColor> => ({ l: m[0], m: m[1], d: m[2], u: t[0], t: t[1], v: t[2] });

/** The models of a piece, by joint: made once (`buildModel` shares their geometry). */
const defs = new Map<string, readonly (readonly [joint: string, def: ModelDef])[]>();
function defsOf(slot: WornSlot, line: ArmourLine, ornate: boolean): readonly (readonly [string, ModelDef])[] {
  const key = `${slot}:${line}:${ornate ? 'ornate' : 'plain'}`;
  const had = defs.get(key);
  if (had) return had;
  const piece = PIECES[slot][line];
  const made: [string, ModelDef][] = [];
  for (const joint of new Set([...Object.keys(piece.parts), ...(ornate ? Object.keys(piece.ornate) : [])]) as Set<Joint>) {
    const parts = [...(piece.parts[joint] ?? []), ...(ornate ? (piece.ornate[joint] ?? []) : [])];
    const def = (side: string, of: readonly Part[]): [string, ModelDef] => [joint + side, { id: `worn:${key}:${joint}${side}`, about: `The ${slot} on the hero's ${joint}`, tags: ['worn'], palette: { m: 'mist', l: 'white', d: 'slate', t: 'sand', u: 'white', v: 'orange' }, parts: of }];
    if (PAIRED.has(joint)) made.push(def('L', parts), def('R', parts.map(flip)));
    else made.push(def('', parts));
  }
  defs.set(key, made);
  return made;
}

export interface OutfitHost {
  /** Runs `change`, in which meshes of the body get other materials (`BodyFx.renew`: a flash's clones step aside). */
  change?(change: () => void): void;
}

export class Outfit {
  /** Each new or recoloured mesh goes through here (another player's hero is drawn see-through: `ghostly`). */
  made: ((mesh: Object3D) => void) | null = null;
  private readonly worn: Record<WornSlot, number> = { helm: 0, body: 0, gloves: 0, boots: 0 };
  private readonly pieces: Record<WornSlot, Object3D[]> = { helm: [], body: [], gloves: [], boots: [] };
  /** The body's own meshes, as they came (`own`) and as they are with nothing on. */
  private readonly body = new Map<string, { readonly mesh: Mesh; readonly own: Mesh['material']; material: Mesh['material'] }>();

  constructor(
    private readonly model: Object3D,
    private readonly host: OutfitHost = {},
  ) {
    model.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh && mesh.name) this.body.set(mesh.name, { mesh, own: mesh.material, material: mesh.material });
    });
  }

  /** What is in `slot`, as its stat says (0: nothing). */
  look(slot: WornSlot): number {
    return this.worn[slot];
  }

  /** The scarf in a player's own colour (any CSS colour; null: as it came), whatever is worn over the rest. */
  scarf(color: string | null): void {
    const change = () => {
      for (const name of ['Scarf', 'ScarfTail', 'Tie']) {
        const b = this.body.get(name);
        if (b) b.material = color ? toonMaterial(color) : b.own;
      }
      this.dress(WORN_SLOTS.map((s) => this.worn[s]));
    };
    if (this.host.change) this.host.change(change);
    else change();
  }

  /** Put on what `of` says each slot holds (`look.<slot>`), and take off what it no longer does. */
  wear(of: (slot: WornSlot) => number): void {
    const next = WORN_SLOTS.map((s) => of(s) || 0);
    if (WORN_SLOTS.every((s, i) => this.worn[s] === next[i])) return;
    const change = () => this.dress(next);
    if (this.host.change) this.host.change(change);
    else change();
  }

  private dress(next: readonly number[]): void {
    const made: Object3D[] = [];
    WORN_SLOTS.forEach((slot, i) => {
      if (this.worn[slot] === next[i]) return;
      this.worn[slot] = next[i]!;
      for (const o of this.pieces[slot]) drop(o);
      this.pieces[slot] = [];
      const look = readLook(next[i]!);
      if (!look) return;
      const colors = colorsOf(FINISHES[look.line][look.finish]!);
      for (const [joint, def] of defsOf(slot, look.line, look.ornate)) {
        const at = this.model.getObjectByName(joint);
        if (!at) continue; // a model without that joint wears nothing there
        const o = buildModel(def, { palette: Object.fromEntries(Object.entries(colors).map(([k, c]) => [k, PALETTE[c]])) }).object;
        o.name = def.id;
        like(o, this.model);
        o.traverse((x) => void (x.castShadow &&= x.name.endsWith(':m'))); // (its trim lies within the shadow of the rest)
        at.add(o);
        this.pieces[slot].push(o);
        made.push(o);
      }
    });
    // the body under it: its own colours, then those of what is on it
    for (const { mesh, material } of this.body.values()) {
      if (mesh.material !== material) freeOwn(mesh.material);
      [mesh.material, mesh.visible] = [material, true];
    }
    for (const slot of WORN_SLOTS) {
      const look = readLook(this.worn[slot]);
      if (!look) continue;
      const piece = PIECES[slot][look.line];
      const colors = colorsOf(FINISHES[look.line][look.finish]!);
      for (const name of piece.hide ?? []) {
        const b = this.body.get(name);
        if (b) b.mesh.visible = false;
      }
      for (const [name, tone] of Object.entries(piece.tint ?? {})) {
        const [stem, rest] = [name.replace('_Mesh', ''), name.endsWith('_Mesh') ? '_Mesh' : ''];
        for (const n of [name, `${stem}R${rest}`, `${stem}L${rest}`]) {
          const b = this.body.get(n);
          if (b) b.mesh.material = toonMaterial(PALETTE[colors[tone]]);
        }
      }
    }
    if (this.made) for (const o of [...[...this.body.values()].map((b) => b.mesh), ...made]) this.made(o);
  }
}
