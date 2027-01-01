import { BoxGeometry, type BufferGeometry, Group, type Material, Mesh, type Object3D, OctahedronGeometry, Quaternion, Vector3 } from 'three/webgpu';
import { buildModel, type ModelBuild, modelDef } from '../../engine/model';
import { BOW_SHAPE } from '../../engine/model/library/weapons';
import { PALETTE, type PaletteColor } from '../../engine/palette';
import { glowMaterial, toonMaterial } from '../../engine/render/toon';
import { type Finish, handFinish } from '../loot/finish';

/**
 * The hero's weapons: the engine library's weapon models (src/engine/model/library/weapons.ts,
 * one per class, shared with the loot on the ground), one per weapon class the loot can equip
 * (`weapon.<class>` flags, WEAPON_CLASS_TAGS):
 *
 *   sword, axe, mace, sceptre, dagger, wand, staff  in the right fist
 *   bow                                             in the left fist, its string drawn to the right hand
 *
 * Conventions (src/game/hero/clips/combat.ts): a one-hand weapon's grip runs through the fist
 * along the hand's +Z, tipped 20° toward the fingers, so with the wrist curled back (wrist
 * −60) it extends the arm and with a straight wrist it stands up off the fist; edges and axe
 * heads face the hand's ±X (the way a flat swing travels). The bow stands along the left
 * hand's Z (upright when the arm points ahead), bulging away from the archer (the hand's −Y).
 *
 * The off hand (`offhand.<look>` flags) carries a second weapon in the left fist, a shield on the
 * forearm side of it, a quiver on the back or a floating focus; made the first time it is held.
 *
 * `HeroWeapons` holds one of each under the hands and shows the equipped one; the anim CLI
 * attaches the same meshes for contact sheets (`npm run anim -- sheet BowDraw --weapon bow`).
 */
export type WeaponClass = 'sword' | 'axe' | 'mace' | 'sceptre' | 'dagger' | 'wand' | 'staff' | 'bow';
export const WEAPON_KINDS: readonly WeaponClass[] = ['sword', 'axe', 'mace', 'sceptre', 'dagger', 'wand', 'staff', 'bow'];

/** Blade tilt toward the fingers (see src/game/hero/clips/combat.ts). */
export const SWORD_TILT = (20 * Math.PI) / 180;

/** Where a right-hand weapon's grip sits in the fist (hand space), and the bow's in the left. */
const GRIP: [number, number, number] = [0, -0.08, 0.02];
const BOW_GRIP: [number, number, number] = [0, -0.08, 0.0];

/** Bow geometry (bow space: limbs along ±Z, the archer at +Y). */
export const BOW = {
  /** Half the bow's height (m) and how far its tips curl back toward the archer (the model's). */
  half: BOW_SHAPE.half,
  curl: BOW_SHAPE.curl,
  /** The string at rest lies this far behind the grip (toward the archer). */
  brace: 0.2,
  /** The nock follows the drawing hand within this reach of the string's middle (m). */
  reach: 0.75,
  /** The arrow shows once the string is drawn back this far (m). */
  nockAt: 0.12,
} as const;

type Mat = (color: number) => Material;

const geo = new Map<string, BufferGeometry>();
function boxGeo(key: string, w: number, h: number, d: number, x = 0, y = 0, z = 0): BufferGeometry {
  const k = `${key}:${w}:${h}:${d}:${x}:${y}:${z}`;
  let g = geo.get(k);
  if (!g) {
    g = new BoxGeometry(w, h, d).translate(x, y, z);
    g.userData.shared = true;
    geo.set(k, g);
  }
  return g;
}

function part(parent: Object3D, name: string, mat: Mat, color: number, size: [number, number, number], at: [number, number, number] = [0, 0, 0]): Mesh {
  const m = new Mesh(boxGeo(name, ...size, ...at), mat(color));
  m.name = name;
  m.castShadow = true;
  parent.add(m);
  return m;
}

const P = PALETTE;

/**
 * A weapon model in hand space: its `grip` anchor at the origin and the weapon (the model's +Y)
 * along +Z, edges ±X, the bow's belly at −Y; `palette` re-binds its slots (a rarity colour on
 * `grip`). Named for the class (`Sword`).
 */
export function weaponModel(kind: WeaponClass, palette?: Readonly<Record<string, number>>): Group {
  const b: ModelBuild = buildModel(kind, palette ? { palette } : {});
  const grip = b.anchors.grip;
  if (!grip) throw new Error(`weapon model '${kind}' has no grip anchor`);
  const turn = new Group(); // a quarter turn about X: the model's +Y onto +Z
  turn.rotation.x = Math.PI / 2;
  b.object.position.set(-grip.at[0], -grip.at[1], -grip.at[2]);
  turn.add(b.object);
  const g = new Group();
  g.name = kind[0]!.toUpperCase() + kind.slice(1);
  g.add(turn);
  return g;
}

/** What of a model's slots takes which colour of its finish (`loot/finish.ts`): its material lit, plain and shaded, its trim. */
const SLOTS: Readonly<Record<string, (f: Finish) => PaletteColor>> = {
  blade: (f) => f.m[0], edge: (f) => f.m[0], bit: (f) => f.m[0],
  head: (f) => f.m[1], flange: (f) => f.m[1], fuller: (f) => f.m[1], limb: (f) => f.m[1], field: (f) => f.m[1], board: (f) => f.m[1],
  iron: (f) => f.m[2],
  gold: (f) => f.t[1], tip: (f) => f.t[1], rim: (f) => f.t[1], trim: (f) => f.t[1], steel: (f) => f.t[1],
};
/** Models whose `grip` is most of them, not a handle. */
const ALL_GRIP = new Set(['staff', 'wand', 'sceptre', 'quiver']);

/** The colours of a weapon's, shield's or quiver's model made of `finish`, by its slots; none for null. */
export function finishPalette(kind: string, finish: Finish | null): Record<string, number> {
  if (!finish) return {};
  const out: Record<string, number> = {};
  const slots = Object.keys(modelDef(kind).palette);
  for (const slot of slots) {
    // (the iron fittings of a model with no gold on it are its trim)
    const of = slot === 'iron' && !slots.includes('gold') ? SLOTS.gold! : SLOTS[slot] ?? (slot === 'grip' && ALL_GRIP.has(kind) ? (f: Finish) => f.m[1] : null);
    if (of) out[slot] = PALETTE[of(finish)];
  }
  return out;
}

/** The bow: grip in the left fist, limbs along ±Z curling back to the archer (+Y), a drawable string and a nocked arrow. */
export class Bow {
  readonly group = new Group();
  private readonly strings: [Mesh, Mesh];
  private readonly arrow = new Group();
  private readonly top = new Vector3(0, BOW.curl, BOW.half);
  private readonly bottom = new Vector3(0, BOW.curl, -BOW.half);
  private readonly nock = new Vector3();
  /** How far the string is drawn now (m). */
  draw = 0;

  constructor(mat: Mat) {
    const g = this.group;
    g.name = 'Bow';
    // the grip and limbs: the library's bow model; the string and the arrow move, so they're built here
    const body = weaponModel('bow');
    body.name = 'BowBody';
    g.add(body);
    this.strings = [part(g, 'BowStringTop', mat, P.white, [0.018, 0.018, 1]), part(g, 'BowStringBottom', mat, P.white, [0.018, 0.018, 1])];
    for (const s of this.strings) s.castShadow = false;
    // the arrow points from the nock (origin) away from the archer (−Y)
    const a = this.arrow;
    a.name = 'BowArrow';
    const shaft = part(a, 'BowArrowShaft', mat, P.sand, [0.025, 0.66, 0.025], [0, -0.33, 0]);
    shaft.castShadow = false;
    part(a, 'BowArrowHead', mat, P.mist, [0.05, 0.08, 0.05], [0, -0.68, 0]);
    part(a, 'BowArrowFletch', mat, P.red, [0.012, 0.1, 0.06], [0, -0.06, 0]);
    a.visible = false;
    g.add(a);
    this.setString(null);
  }

  /**
   * Draw the string to `hand` (world position of the drawing hand) by `engage` (0 = at rest,
   * 1 = in the hand: the hand taking the string eases it over), or let it rest (null, or a
   * hand out of reach). Call after the model is posed and its matrices are current.
   */
  setString(hand: Vector3 | null, engage = 1): void {
    const rest = V0.set(0, BOW.brace, 0);
    let pull = rest;
    if (hand && engage > 0) {
      this.group.updateWorldMatrix(true, false);
      const local = V1.copy(hand);
      this.group.worldToLocal(local);
      // only behind the string (toward the archer) and roughly at its middle
      if (local.y > BOW.brace - 0.02 && Math.abs(local.z) < 0.35 && local.distanceTo(rest) < BOW.reach) pull = local.setX(local.x * 0.3).lerpVectors(rest, local, Math.min(1, engage));
    }
    this.nock.copy(pull);
    this.draw = pull.y - BOW.brace;
    span(this.strings[0], this.top, this.nock);
    span(this.strings[1], this.bottom, this.nock);
    this.arrow.visible = this.draw > BOW.nockAt;
    this.arrow.position.copy(this.nock);
  }
}

const V0 = new Vector3();
const V1 = new Vector3();
const DIR = new Vector3();
const Z = new Vector3(0, 0, 1);
const Q = new Quaternion();

/** Stretch a unit-length (along Z) box from `a` to `b`. */
function span(m: Mesh, a: Vector3, b: Vector3): void {
  DIR.subVectors(b, a);
  const len = Math.max(1e-3, DIR.length());
  m.position.addVectors(a, b).multiplyScalar(0.5);
  m.quaternion.copy(Q.setFromUnitVectors(Z, DIR.divideScalar(len)));
  m.scale.set(1, 1, len);
}

const CLASS_ORDER = ['bow', 'staff', 'wand', 'dagger', 'axe', 'mace', 'sceptre', 'sword'] as const;

/** Which weapon class the main hand holds (`weapon.<class>` flags, less what only the off hand gives); no flag = the starter sword. */
export function weaponClassOf(has: (flag: string) => boolean): WeaponClass {
  const held = CLASS_ORDER.filter((k) => has(`weapon.${k}`));
  return held.find((k) => !has(`offhand.${k}`)) ?? held[0] ?? 'sword';
}

/** What the off hand can show: a second weapon, a shield, the archer's quiver, a caster's focus. */
export type OffhandLook = 'sword' | 'axe' | 'mace' | 'sceptre' | 'dagger' | 'shield' | 'kite-shield' | 'quiver' | 'focus';
export const OFFHAND_LOOKS: readonly OffhandLook[] = ['sword', 'axe', 'mace', 'sceptre', 'dagger', 'shield', 'kite-shield', 'quiver', 'focus'];

/** What the off hand holds (`offhand.<look>` flags), or null: nothing (a weapon worn there alone is the one the right hand strikes with). */
export function offhandOf(has: (flag: string) => boolean): OffhandLook | null {
  const look = OFFHAND_LOOKS.find((k) => has(`offhand.${k}`)) ?? null;
  return look && (CLASS_ORDER as readonly string[]).includes(look) && !has('weapon.dual') ? null : look;
}

/** Where each joint carries it: a shield faces ahead and out from the left fist, a quiver leans over the right shoulder. */
function offhandModel(look: OffhandLook, finish: Finish | null): { joint: 'HandL' | 'Torso'; object: Object3D } {
  if (look === 'shield' || look === 'kite-shield') {
    const kind = look === 'shield' ? 'round-shield' : look;
    const b = buildModel(kind, { palette: finishPalette(kind, finish) });
    const grip = b.anchors.grip!;
    b.object.position.set(-grip.at[0], -grip.at[1], -grip.at[2]);
    const g = new Group();
    g.add(b.object);
    g.position.set(0.05, -0.06, 0.04);
    g.rotation.y = Math.PI / 3;
    return { joint: 'HandL', object: g };
  }
  if (look === 'quiver') {
    const b = buildModel('quiver', { palette: finishPalette('quiver', finish) });
    const mount = b.anchors.mount!;
    b.object.position.set(-mount.at[0], -mount.at[1], -mount.at[2]);
    const g = new Group();
    g.add(b.object);
    g.position.set(-0.04, 0.3, -0.2);
    g.rotation.set(0, Math.PI, -0.45);
    return { joint: 'Torso', object: g };
  }
  if (look === 'focus') {
    let shard = geo.get('focus');
    if (!shard) {
      shard = new OctahedronGeometry(0.085).scale(1, 1.5, 1);
      shard.userData.shared = true;
      geo.set('focus', shard);
    }
    const m = new Mesh(shard, glowMaterial(P.cyan));
    m.position.set(0, -0.1, 0.17);
    return { joint: 'HandL', object: m };
  }
  const w = weaponModel(look, finishPalette(look, finish));
  w.position.set(...GRIP);
  w.rotation.set(SWORD_TILT, 0, 0);
  return { joint: 'HandL', object: w };
}

/** Take `o` off for good: what is its own goes with it, a geometry (`buildModel` keeps one of each model, but for the seeded ones) and a ghost's materials. */
export function drop(o: Object3D | undefined): void {
  o?.removeFromParent();
  o?.traverse((x) => {
    const { geometry, material } = x as Mesh;
    if (geometry && !geometry.userData.shared) geometry.dispose();
    freeOwn(material);
  });
}

/** Free a material made for one body (`ghostly`), not one the scene shares. */
export function freeOwn(material: Mesh['material'] | undefined): void {
  for (const m of [material ?? []].flat()) if (m.userData.shared === false) m.dispose();
}

/** `o`, put on `model` now, is drawn as the rest of it is: in its place in the order (after its silhouette: `silhouette.ts`), with a shadow if it has one. */
export function like(o: Object3D, model: Object3D): void {
  const body = model.getObjectByProperty('isMesh', true);
  o.traverse((x) => {
    x.renderOrder = body?.renderOrder ?? 0;
    x.castShadow = body?.castShadow ?? true;
  });
}

/**
 * Every weapon in the hero's hands, one shown at a time. Two-handers are drawn larger.
 *
 *   const weapons = new HeroWeapons(model);   // the sword shows
 *   weapons.equip('bow', false);
 *   weapons.update(model, engage);            // per frame, after posing: the bow string follows the right hand
 */
export class HeroWeapons {
  readonly meshes = new Map<WeaponClass, Object3D>();
  readonly bow: Bow;
  kind: WeaponClass = 'sword';
  twoHand = false;
  /** What the off hand shows now. */
  offhand: OffhandLook | null = null;
  /** What the off hand takes for the first time goes through here (another player's hero is drawn see-through: `ghostly`). */
  made: ((o: Object3D) => void) | null = null;
  /** Runs a change of its meshes (`BodyFx.renew`: a flash's clones step aside). */
  change: (f: () => void) => void = (f) => f();
  private readonly offhands = new Map<OffhandLook, { readonly object: Object3D; readonly made: number }>();
  /** What each class is made of now, as its look says (`handFinish`). */
  private readonly looks = new Map<WeaponClass, number>();
  private readonly handR: Object3D;
  private readonly hand = new Vector3();

  constructor(
    private readonly model: Object3D,
    mat: Mat = toonMaterial,
  ) {
    const handR = model.getObjectByName('HandR');
    const handL = model.getObjectByName('HandL');
    if (!handR || !handL) throw new Error('HeroWeapons: the model has no HandR / HandL joint');
    this.handR = handR;
    for (const k of WEAPON_KINDS) {
      if (k === 'bow') continue;
      const w = weaponModel(k);
      w.position.set(...GRIP);
      w.rotation.set(SWORD_TILT, 0, 0);
      handR.add(w);
      this.meshes.set(k, w);
    }
    this.bow = new Bow(mat);
    this.bow.group.position.set(...BOW_GRIP);
    handL.add(this.bow.group);
    this.meshes.set('bow', this.bow.group);
    this.equip('sword', false);
  }

  /** Show the weapon of class `kind` (two-handed: drawn a size up), made of what `look` says (the stat `look.weapon`; 0: as its model comes). */
  equip(kind: WeaponClass, twoHand: boolean, look = 0): void {
    this.kind = kind;
    this.twoHand = twoHand;
    if ((this.looks.get(kind) ?? 0) !== look) {
      this.looks.set(kind, look);
      this.change(() => {
        // the same holder, another body in it (the bow's string and arrow stay)
        const holder = this.meshes.get(kind)!;
        const was = kind === 'bow' ? [holder.getObjectByName('BowBody')!] : [...holder.children];
        for (const o of was) drop(o);
        const body = weaponModel(kind, finishPalette(kind, handFinish(kind, look)));
        like(body, this.model);
        this.made?.(body);
        if (kind === 'bow') holder.add(Object.assign(body, { name: 'BowBody' }));
        else holder.add(...body.children);
      });
    }
    for (const [k, m] of this.meshes) {
      m.visible = k === kind;
      const s = twoHand && k !== 'bow' && k !== 'staff' ? 1.3 : 1;
      m.scale.setScalar(s);
    }
  }

  /** Show `look` in (or on) the left hand, made of what `made` says (the stat `look.offhand`); a bow there keeps it free but for a quiver. */
  hold(look: OffhandLook | null, made = 0): void {
    const shown = this.kind === 'bow' && look !== 'quiver' ? null : look;
    this.offhand = shown;
    if (shown && this.offhands.get(shown)?.made !== made) {
      const { joint, object } = offhandModel(shown, handFinish(shown, made));
      const at = this.model.getObjectByName(joint);
      if (!at) return; // a model without that joint carries nothing there
      object.name = `offhand:${shown}`;
      this.change(() => {
        drop(this.offhands.get(shown)?.object);
        like(object, this.model);
        at.add(object);
        this.made?.(object);
      });
      this.offhands.set(shown, { object, made });
    }
    for (const [k, { object }] of this.offhands) object.visible = k === shown;
  }

  /** The shown weapon. */
  get current(): Object3D {
    return this.meshes.get(this.kind)!;
  }

  /**
   * Per frame, after the model is posed: the bow's string follows the drawing hand by
   * `engage` (0..1; HeroController eases it in over a bow clip's `draw` frames and lets go at
   * its hit frame).
   */
  update(model: Object3D, engage = 0): void {
    if (this.kind !== 'bow') return;
    model.updateMatrixWorld(true);
    this.handR.localToWorld(this.hand.set(0, -0.07, 0.01)); // the glove's middle
    this.bow.setString(this.hand, engage);
  }
}

/** The sword alone (kept for callers of the old API): a `HeroWeapons`' sword. */
export function createSword(): Group {
  return weaponModel('sword');
}

/** Put the sword in the hero's right hand (the glove's centre, blade tilted toward the fingers). */
export function attachSword(model: Object3D, sword: Object3D = createSword()): Object3D {
  const hand = model.getObjectByName('HandR');
  if (!hand) throw new Error('attachSword: the model has no HandR joint');
  sword.position.set(...GRIP);
  sword.rotation.set(SWORD_TILT, 0, 0);
  hand.add(sword);
  return sword;
}
