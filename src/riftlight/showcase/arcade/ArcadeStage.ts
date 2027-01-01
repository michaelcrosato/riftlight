/**
 * The arcade side-scroller as a self-contained stage: build it anywhere in the world (an
 * `origin`), drive it from any `Game`, throw it away. It owns its meshes (under `root`), its
 * Rapier colliders, coin and goal triggers, the hero (a `Visitor`: the hero model on the
 * engine's `PlatformerCharacter`), the timer and the HUD it draws. Two hosts use it:
 *
 *   - `ArcadeGame` (`?game=arcade`): the stage as a whole game, the template to copy for a
 *     new side-scroller (camera `side`, a filter look, one class).
 *   - Riftlight's arcade cabinet (`ArcadeMode`): the same stage built next to the town, entered
 *     and left without `engine.loadGame`, paying out gold and keeping the best time in the save.
 *
 *   const stage = new ArcadeStage(ctx, { origin: new Vector3(-1000, 0, 0) });
 *   await stage.build();                    // meshes, colliders, coins, the hero
 *   stage.start();                          // READY → GO, the timer runs
 *   // fixedUpdate: stage.fixedUpdate(dt, readArcadeInput(ctx.input, input))
 *   // update:      stage.update(dt); stage.drawHud(ctx.hud); camera follows stage.cameraTarget()
 *   stage.dispose();                        // everything above is gone again
 */
import { AnimationMixer, BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, type Object3D, Vector3 } from 'three/webgpu';
import { type GameContext, type Hud, type Input, mergeStaticMeshes, type MoveInput, type PaintedSky, paintSky, PALETTE, type PaletteColor, toonMaterial, type Trigger } from '../../../engine';
import type RAPIER from '@dimforge/rapier3d';
import { t } from '../../lang';
import { wrapRow } from '../../ui/kit';
import { hintRows, hints, touchFloor, touchLeft } from '../hints';
import { moveInput, Visitor } from '../visitor';
import { ARCADE_COLORS, ARCADE_STAGE, type ArcadeBlock, type ArcadeScenery } from './stage';

export type ArcadePhase = 'ready' | 'play' | 'done';

/** What a finished run reports to its host (which answers with the record and a reward). */
export interface ArcadeRun {
  time: number;
  coins: number;
  total: number;
}

export interface ArcadeResult extends ArcadeRun {
  best: number;
  newBest: boolean;
  reward: number;
}

export interface ArcadeStageOptions {
  /** World position of the stage's (0, 0, 0). */
  origin?: Vector3;
  /** A finished run: return the record (best time, reward) to show on the results card. */
  onFinish?: (run: ArcadeRun) => { best: number; newBest: boolean; reward: number };
  /** Best time to show before the first finish (seconds, 0 = none). */
  best?: number;
  /** Whether pause leaves the cabinet (Riftlight's; default true): the hints promise it only then. */
  canLeave?: boolean;
}

/**
 * Keys for the side-scroller (keyboard, the engine's pad codes and the touch buttons): on a pad
 * Cross (A) jumps, Circle (B) or L2 crouches, Square (X) attacks and R2 held walks.
 */
export const ARCADE_KEYS = {
  jump: ['Space', 'PadA', 'KeyK'],
  crouch: ['KeyC', 'ControlLeft', 'ControlRight', 'PadB', 'PadLT'],
  down: ['KeyS', 'ArrowDown'],
  attack: ['KeyJ', 'PadX'],
  walk: ['ShiftLeft', 'ShiftRight', 'PadRT'],
} as const;

/**
 * The side camera's zoom on a screen of this aspect (width / height): 1 on anything as wide as
 * 3:4, less on a phone in portrait, so the course ahead stays in view (at least 9 m across with
 * the camera's 12 m view height) at the cost of a smaller hero.
 */
export function arcadeZoom(aspect: number): number {
  return Math.max(0.4, Math.min(1, (12 * aspect) / 9));
}

/** What starts the course again once it is done ("again" on the results card): Enter, Cross, a tap on the screen or the phone's jump. */
export const ARCADE_AGAIN = ['Enter', 'NumpadEnter', 'PadA', 'Touch', 'Space'] as const;

/**
 * Side-scroller input: the stick's x runs along the course (world +x), down or C crouches
 * (in the air: ground pound), Space jumps. Fills `out` in place.
 */
export function readArcadeInput(input: Input, out: MoveInput): MoveInput {
  const axis = input.moveAxis();
  out.move.set(Math.abs(axis.x) > 0.15 ? axis.x : 0, 0, 0);
  if (out.move.lengthSq() > 1) out.move.normalize();
  const downHeld = axis.y < -0.55;
  out.walk = input.anyDown(ARCADE_KEYS.walk);
  out.jump = input.consumeAny(ARCADE_KEYS.jump);
  out.jumpHeld = input.anyDown(ARCADE_KEYS.jump);
  out.crouch = input.anyDown(ARCADE_KEYS.crouch) || downHeld;
  out.crouchPressed = input.consumeAny(ARCADE_KEYS.crouch) || input.consumeAny(ARCADE_KEYS.down);
  out.attack = input.consumeAny(ARCADE_KEYS.attack);
  out.grab = false;
  out.face = null;
  return out;
}

interface Coin {
  root: Object3D;
  mixer: AnimationMixer | null;
  trigger: Trigger;
  taken: boolean;
  at: Vector3;
}

interface Slab {
  mesh: Object3D;
  collider: RAPIER.Collider | null;
  x: readonly [number, number];
  y: readonly [number, number];
}

const READY_TIME = 1.1;
/** Art pixels kept clear between the HUD's coins, title and best time. */
const GAP = 6;
const S = ARCADE_STAGE;

export class ArcadeStage {
  /** Add this to the scene: the course (offset to `origin`) and the hero (world space). */
  readonly root = new Group();
  /** The course's meshes, in stage-local coordinates. */
  readonly course = new Group();
  readonly origin: Vector3;
  readonly visitor: Promise<Visitor>;
  hero: Visitor | null = null;
  phase: ArcadePhase = 'ready';
  /** Seconds since GO (frozen at the finish). */
  time = 0;
  /** Seconds in the current phase. */
  phaseTime = 0;
  coins = 0;
  respawns = 0;
  /** Cracked slabs broken (ground pound). */
  broken = false;
  result: ArcadeResult | null = null;
  best: number;
  /** Driven by the host (an autopilot or a script) instead of the keyboard, when set. */
  autopilot: ((stage: ArcadeStage, out: MoveInput) => MoveInput) | null = null;
  private readonly bodies: RAPIER.RigidBody[] = [];
  private readonly colliders: RAPIER.Collider[] = [];
  private readonly triggers: Trigger[] = [];
  private readonly coinList: Coin[] = [];
  private readonly slabs: Slab[] = [];
  private readonly parallax: { object: Object3D; factor: number; x: number }[] = [];
  private flagCloth!: Object3D;
  private checkpoint = 0;
  private readonly input = moveInput();
  private readonly target = new Vector3();
  private readonly feet = new Vector3();
  private built = false;
  private disposed = false;

  constructor(
    private readonly ctx: GameContext,
    private readonly options: ArcadeStageOptions = {},
  ) {
    this.origin = options.origin?.clone() ?? new Vector3();
    this.root.name = 'arcade';
    this.course.position.copy(this.origin);
    this.root.add(this.course);
    this.best = options.best ?? 0;
    this.visitor = Visitor.load(ctx);
  }

  get total(): number {
    return this.coinList.length;
  }

  /** Stage-local → world. */
  world(x: number, y: number, z = 0): [number, number, number] {
    return [this.origin.x + x, this.origin.y + y, this.origin.z + z];
  }

  // ------------------------------------------------------------------ build

  private sky: PaintedSky | null = null;

  async build(): Promise<void> {
    if (this.built) return;
    this.built = true;
    const { ctx } = this;
    const physics = ctx.physics;
    // behind the stage's own hills: farther ones, and clouds, that pass by more slowly
    this.sky = paintSky(ctx.engine, { land: [{ kind: 'peaks', height: 0.2, haze: 0.5 }, { kind: 'hills', height: 0.12, haze: 0.3 }], clouds: 0.25, disc: 0.03, discAt: [0.16, 0.24, -1], horizon: -0.2 });
    ctx.particles.register('arcade.debris', { count: [12, 16], life: [0.5, 0.9], speed: [3, 6], direction: [0, 1, 0], spread: 75, gravity: 16, drag: 0.5, size: [2, 3], colors: ['sand', 'orange', 'plum'] });
    ctx.particles.register('arcade.coin', { count: [8, 10], life: [0.3, 0.5], speed: [1.5, 3], direction: [0, 1, 0], spread: 180, gravity: 0, drag: 2, size: [1, 2], colors: ['white', 'sand', 'orange'] });

    // solid blocks: one merged mesh per material, one collider per block
    const statics: Object3D[] = [];
    for (const b of S.blocks as readonly ArcadeBlock[]) {
      statics.push(...blockMeshes(b));
      const [x0, x1] = b.x;
      const [y0, y1] = b.y;
      const [z0, z1] = b.z ?? [-S.depth, S.depth];
      const c = physics.addStaticBox({ position: this.world((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), halfExtents: [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2] });
      if (b.tags?.length) physics.tag(c, ...b.tags);
      this.colliders.push(c);
    }
    statics.push(...this.flagPole());
    const merged = new Group();
    merged.add(...mergeStaticMeshes(statics));
    this.course.add(merged);

    // cracked slabs: their own meshes and colliders (they break)
    for (const s of S.breakable) {
      const mesh = crackedSlab(s.x[1] - s.x[0], s.y[1] - s.y[0]);
      mesh.position.set((s.x[0] + s.x[1]) / 2, (s.y[0] + s.y[1]) / 2, 0);
      this.course.add(mesh);
      this.slabs.push({ mesh, collider: null, x: s.x, y: s.y });
    }
    this.restoreSlabs();

    // scenery: parallax layers (no colliders)
    for (const sc of S.scenery) {
      const mesh = sceneryMesh(sc.shape ?? 'box', sc.size, sc.color);
      mesh.position.set(sc.at[0], sc.at[1], sc.at[2]);
      this.course.add(mesh);
      this.parallax.push({ object: mesh, factor: sc.parallax, x: sc.at[0] });
    }

    // coins: the spinning coin model, collected by trigger volumes
    const coin = await ctx.loadModel('assets/coin.glb', { castShadow: false });
    if (this.disposed) return;
    for (const [x, y] of S.coins) {
      const root = coin.scene.clone(true);
      root.position.set(x, y, 0);
      root.scale.setScalar(0.8);
      const clip = coin.animations[0];
      const mixer = clip ? new AnimationMixer(root) : null;
      if (mixer && clip) {
        mixer.clipAction(clip).play();
        mixer.setTime(x * 0.37);
      }
      this.course.add(root);
      const c: Coin = { root, mixer, taken: false, at: new Vector3(x, y, 0), trigger: null! };
      c.trigger = physics.trigger({ cylinder: { halfHeight: 0.55, radius: 0.5 } }, this.world(x, y + 0.45, 0), {
        tag: 'character',
        filter: (other) => other === this.hero?.hero?.collider,
        onEnter: () => this.collect(c),
      });
      this.triggers.push(c.trigger);
      this.coinList.push(c);
    }
    // the goal: a tall box at the flag pole
    this.triggers.push(
      physics.trigger({ box: [0.6, 3, 2] }, this.world(S.flag, 3, 0), {
        tag: 'character',
        filter: (other) => other === this.hero?.hero?.collider,
        onEnter: () => this.finish(),
      }),
    );

    const visitor = await this.visitor;
    if (this.disposed) return;
    this.hero = visitor;
    // the hero model and its shadow are in world space (the character writes world positions)
    this.root.add(visitor.model, visitor.shadow);
    visitor.spawn(physics, this.world(S.spawn[0], S.spawn[1], 0), { facing: Math.PI / 2, lockDepth: true });
  }

  private flagPole(): Mesh[] {
    const out: Mesh[] = [];
    const add = (geo: BoxGeometry | CylinderGeometry, color: PaletteColor, x: number, y: number, z = 0) => {
      const m = new Mesh(geo, toonMaterial(PALETTE[color]));
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      out.push(m);
    };
    add(new BoxGeometry(1, 0.5, 1), 'slate', S.flag, 0.25);
    add(new CylinderGeometry(0.08, 0.08, 5.2, 6), 'white', S.flag, 3.1);
    add(new BoxGeometry(0.34, 0.34, 0.34), 'sand', S.flag, 5.8);
    // the cloth is animated (it slides down at the finish)
    const cloth = new Group();
    const flag = new Mesh(new ConeGeometry(0.55, 1.4, 3), toonMaterial(PALETTE.red));
    flag.rotation.z = Math.PI / 2;
    flag.scale.set(1, 1, 0.25);
    flag.position.set(-0.7, 0, 0);
    flag.castShadow = true;
    cloth.add(flag);
    cloth.position.set(S.flag, 5.0, 0);
    this.flagCloth = cloth;
    this.course.add(cloth);
    return out;
  }

  // ------------------------------------------------------------------ flow

  /** READY → GO: put the hero at the start, coins back, timer at zero. */
  start(): void {
    this.phase = 'ready';
    this.phaseTime = 0;
    this.time = 0;
    this.coins = 0;
    this.respawns = 0;
    this.checkpoint = 0;
    this.result = null;
    this.broken = false;
    for (const c of this.coinList) {
      c.taken = false;
      c.root.visible = true;
    }
    this.restoreSlabs();
    this.flagCloth.position.y = 5.0;
    this.hero?.teleport(this.world(S.spawn[0], S.spawn[1], 0), Math.PI / 2);
  }

  /** Straight to GO (the film tool, agents): the timer starts now. */
  skipIntro(): void {
    if (this.phase !== 'ready') return;
    this.phase = 'play';
    this.phaseTime = 0;
  }

  private restoreSlabs(): void {
    for (const s of this.slabs) {
      s.mesh.visible = true;
      if (!s.collider) {
        s.collider = this.ctx.physics.addStaticBox({
          position: this.world((s.x[0] + s.x[1]) / 2, (s.y[0] + s.y[1]) / 2, 0),
          halfExtents: [(s.x[1] - s.x[0]) / 2, (s.y[1] - s.y[0]) / 2, S.depth],
        });
      }
    }
  }

  private collect(c: Coin): void {
    if (c.taken || this.phase !== 'play') return;
    c.taken = true;
    c.root.visible = false;
    this.coins++;
    this.ctx.audio.play('coin', { pitch: Math.min(7, this.coins % 8) });
    this.ctx.particles.burst('arcade.coin', this.world(c.at.x, c.at.y + 0.5, 0));
  }

  private finish(): void {
    if (this.phase !== 'play') return;
    this.phase = 'done';
    this.phaseTime = 0;
    const run: ArcadeRun = { time: this.time, coins: this.coins, total: this.total };
    const rec = this.options.onFinish?.(run) ?? { best: this.best <= 0 || run.time < this.best ? run.time : this.best, newBest: this.best <= 0 || run.time < this.best, reward: 0 };
    this.best = rec.best;
    this.result = { ...run, ...rec };
    this.hero?.hero?.celebrate();
    this.ctx.audio.play('fanfare');
    this.ctx.particles.burst('sparkle', this.world(S.flag, 5.8, 0), { count: 24, scale: 2, colors: ['white', 'sand', 'cyan'] });
  }

  /** Ground pound on a cracked slab: the whole run breaks and the hero drops through. */
  private breakSlabs(): void {
    if (this.broken) return;
    this.broken = true;
    for (const s of this.slabs) {
      if (s.collider) this.ctx.physics.remove(s.collider);
      s.collider = null;
      s.mesh.visible = false;
      this.ctx.particles.burst('arcade.debris', this.world((s.x[0] + s.x[1]) / 2, s.y[1], 0));
    }
    this.ctx.audio.play('punch', { pitch: -9 });
    // the floor is gone: drop through it (not stand on air in the landing pose)
    this.hero?.hero?.enter('fall');
  }

  // ------------------------------------------------------------------ per step / frame

  fixedUpdate(dt: number, input: MoveInput | null): void {
    const v = this.hero;
    const h = v?.hero;
    if (!v || !h) return;
    this.phaseTime += dt;
    if (this.phase === 'ready' && this.phaseTime >= READY_TIME) {
      this.phase = 'play';
      this.phaseTime = 0;
      this.ctx.audio.play('coin', { pitch: 12 });
    }
    let i = input ?? this.idle();
    if (this.phase === 'play' && this.autopilot) i = this.autopilot(this, this.input);
    if (this.phase !== 'play') i = this.idle();
    v.fixedUpdate(dt, i);
    if (this.phase === 'play') this.time += dt;
    const f = h.feetInto(this.feet).sub(this.origin);
    // a ground pound landing on the cracked slabs breaks them (the state can switch a step
    // before the feet touch, so look for a moment after it starts)
    if (!this.broken && h.state === 'groundPoundLand' && h.stateTime < 0.3) {
      const s0 = S.breakable[0]!;
      const s1 = S.breakable[S.breakable.length - 1]!;
      if (f.x > s0.x[0] - 0.4 && f.x < s1.x[1] + 0.4 && Math.abs(f.y - s0.y[1]) < 0.6) this.breakSlabs();
    }
    // checkpoints and the kill plane
    for (let k = this.checkpoint + 1; k < S.checkpoints.length; k++) {
      const [cx, cy] = S.checkpoints[k]!;
      if (f.x >= cx && f.y >= cy - 0.1 && h.grounded) this.checkpoint = k;
    }
    if (f.y < S.killY) this.respawn();
  }

  private respawn(): void {
    const [x, y] = S.checkpoints[this.checkpoint]!;
    this.respawns++;
    this.hero?.teleport(this.world(x, y, 0), Math.PI / 2);
    this.ctx.audio.play('hurt');
    this.ctx.particles.burst('smoke', this.world(x, y + 0.5, 0));
  }

  private idle(): MoveInput {
    const i = this.input;
    i.move.set(0, 0, 0);
    i.jump = i.jumpHeld = i.crouch = false;
    i.crouchPressed = i.attack = false;
    return i;
  }

  update(dt: number): void {
    const v = this.hero;
    if (!v?.hero) return;
    v.update(dt, true);
    for (const c of this.coinList) if (!c.taken) c.mixer?.update(dt);
    if (this.phase === 'done') this.flagCloth.position.y = Math.max(1.0, this.flagCloth.position.y - dt * 4);
    // parallax: far layers follow the camera a little, so they drift slower than the course
    const camX = this.ctx.camera.focus.x - this.origin.x;
    for (const p of this.parallax) p.object.position.x = p.x + camX * p.factor;
  }

  /** Where the side camera looks: ahead of the hero, never so low the sky fills the screen. */
  cameraTarget(): Vector3 {
    const v = this.hero;
    if (!v) return this.target.set(...this.world(S.spawn[0] + 2, 3.8, 0));
    const p = v.model.position;
    const ahead = v.hero ? Math.sin(v.hero.facing) * 1.6 : 0;
    return this.target.set(p.x + ahead, Math.max(this.origin.y + 3.8, p.y + 1.6), this.origin.z);
  }

  /**
   * Coins, timer and best on the pixel HUD (the caller clears it first). Words are lines
   * (lang/showcase.ts). Laid out by the HUD's width: fill gives a phone in portrait 130 art
   * columns, so what doesn't fit beside the coins goes under them, and the controls and the
   * results card wrap.
   */
  drawHud(hud: Hud): void {
    const W = hud.width;
    const coins = `${String(this.coins).padStart(2, '0')}/${this.total}`;
    const best = this.best > 0 ? t('showcase.arcade.best', { time: formatRace(this.best) }) : t('showcase.arcade.best_none');
    const title = t('showcase.arcade.name');
    // right of a phone's top-left button (≡), when it has one
    const left = Math.max(6, touchLeft(this.ctx.engine) + 3);
    const coinsEnd = left + 10 + hud.measure(coins).width + GAP;
    const bestStart = W - 6 - hud.measure(best).width - GAP;
    // the best time beside the coins (top right), or under them; the title and the timer
    // between the two, or under everything
    const bestY = coinsEnd <= bestStart ? 6 : 16;
    const titleW = hud.measure(title).width;
    const titleX = Math.floor((W - titleW) / 2);
    const titleY = bestY === 6 && titleX >= coinsEnd && titleX + titleW <= bestStart ? 5 : bestY + 12;
    hud.sprite(left, 6, COIN_ICON, COIN_COLORS);
    hud.text(left + 10, 6, coins, { color: 'sand', shadow: 'ink' });
    hud.text(0, titleY, title, { anchor: 'top', color: 'white', shadow: 'ink' });
    hud.text(0, titleY + 10, formatRace(this.time), { anchor: 'top', color: this.phase === 'done' ? 'lime' : 'sand', shadow: 'ink' });
    hud.text(6, bestY, best, { anchor: 'top-right', color: 'mist', shadow: 'ink' });
    if (this.phase === 'ready') {
      const word = this.phaseTime < READY_TIME * 0.6 ? t('showcase.arcade.ready') : t('showcase.arcade.go');
      const scale = [3, 2].find((k) => hud.measure(word, k).width <= W - 8) ?? 1;
      hud.text(0, -10, word, { anchor: 'center', scale, color: 'sand', shadow: 'ink' });
    } else if (this.phase === 'play' && this.time < 4) {
      const rows = hintRows(this.options.canLeave === false ? ['run', 'jump', 'pound'] : ['run', 'jump', 'pound', 'leave'], W - 8);
      // over a phone's stick and buttons where they share the rows' columns
      const lift = Math.max(8, hud.height - touchFloor(this.ctx.engine, 0, W) + 2);
      rows.forEach((row, i) => hud.text(0, lift + (rows.length - 1 - i) * 10, row, { anchor: 'bottom', color: 'white', shadow: 'ink' }));
    }
    const r = this.result;
    if (this.phase === 'done' && r) this.drawResults(hud, r);
  }

  /** The results card: it grows to its words (a longer language), never past the screen, where its title shrinks and its lines wrap. */
  private drawResults(hud: Hud, r: ArcadeResult): void {
    const title = t('showcase.arcade.clear');
    const rows: [string, PaletteColor][] = [
      [r.newBest ? t('showcase.arcade.time_new_best', { time: formatRace(r.time) }) : t('showcase.arcade.time', { time: formatRace(r.time) }), r.newBest ? 'lime' : 'white'],
      [t('showcase.arcade.coins_par', { coins: r.coins, total: r.total, par: formatRace(S.par) }), 'white'],
      [r.reward > 0 ? t('showcase.arcade.reward', { gold: r.reward }) : t('showcase.arcade.best', { time: formatRace(r.best) }), 'sand'],
    ];
    const again = this.options.canLeave === false ? (['again'] as const) : (['again', 'leave'] as const);
    const help = hints(again, '   ');
    const w = Math.min(hud.width - 8, Math.max(180, hud.measure(title, 2).width + 16, ...[...rows.map(([x]) => x), help].map((x) => hud.measure(x).width + 12)));
    const ts = hud.measure(title, 2).width + 16 <= w ? 2 : 1;
    // a line too wide breaks between its parts (two or more spaces apart: "Coins 20/20   Par 00:30.00")
    const fit = (text: string): string[] => (hud.measure(text).width <= w - 12 ? [text] : wrapRow(text.split(/ {2,}/), w - 12));
    // centre heights from the card's top: the title, then a line every 11 px, the controls 2 px lower
    const lines: [string, PaletteColor, number][] = [];
    let at = ts === 2 ? 29 : 19;
    for (const [text, color] of rows) {
      for (const line of fit(text)) {
        lines.push([line, color, at]);
        at += 11;
      }
    }
    const helpAt = at + 2;
    const helpRows = hintRows(this.options.canLeave === false ? ['again'] : ['again', 'leave'], w - 12);
    const h = helpAt + (helpRows.length - 1) * 11 + 10;
    const top = -6 - h / 2; // the card's centre stays 6 px above the screen's
    hud.rect(0, -6, w, h, 'ink', 'center');
    hud.rect(0, -6, w - 4, h - 4, 'navy', 'center');
    hud.text(0, Math.round(top + (ts === 2 ? 9 : 6)), title, { anchor: 'center', scale: ts, color: 'sand', shadow: 'ink' });
    for (const [line, color, y] of lines) hud.text(0, Math.round(top + y), line, { anchor: 'center', color });
    if (this.phaseTime > 0.8) helpRows.forEach((row, i) => hud.text(0, Math.round(top + helpAt + i * 11), row, { anchor: 'center', color: 'mist' }));
  }

  /** Where the hero is, stage-local (agents, the autopilot). */
  heroLocal(out = new Vector3()): Vector3 {
    const h = this.hero?.hero;
    if (!h) return out.set(0, 0, 0);
    return h.feetInto(out).sub(this.origin);
  }

  /** Everything this stage added to the scene and the physics world goes. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sky?.dispose();
    const physics = this.ctx.physics;
    for (const t of this.triggers) t.remove();
    for (const c of this.colliders) physics.remove(c);
    for (const s of this.slabs) if (s.collider) physics.remove(s.collider);
    for (const b of this.bodies) physics.remove(b);
    this.hero?.despawn();
    for (const c of this.coinList) c.mixer?.stopAllAction();
    this.root.removeFromParent();
    this.root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh || m.geometry.userData.shared) return;
      m.geometry.dispose();
    });
  }
}

/** 01:23.45 */
export function formatRace(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
}

const COIN_ICON = ['..ooo..', '.oyyyo.', 'oyywyyo', 'oyywyyo', 'oyywyyo', '.oyyyo.', '..ooo..'];
const COIN_COLORS = { o: 'orange', y: 'sand', w: 'white' } as const;

// ------------------------------------------------------------------ meshes

function box(w: number, h: number, d: number, top: PaletteColor, side: PaletteColor): Mesh {
  const s = toonMaterial(PALETTE[side]);
  const mesh = new Mesh(new BoxGeometry(w, h, d), [s, s, toonMaterial(PALETTE[top]), s, s, s]);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** A block's meshes (merged later): grass caps on dirt, mortar lines on bricks, a studded gate. */
function blockMeshes(b: ArcadeBlock): Mesh[] {
  const [x0, x1] = b.x;
  const [y0, y1] = b.y;
  const [z0, z1] = b.z ?? [-S.depth, S.depth];
  const w = x1 - x0;
  const h = y1 - y0;
  const d = z1 - z0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const cz = (z0 + z1) / 2;
  const [top, side] = ARCADE_COLORS[b.kind];
  const out: Mesh[] = [];
  const at = (m: Mesh, x: number, y: number, z: number) => {
    m.position.set(x, y, z);
    out.push(m);
    return m;
  };
  if (b.kind === 'ground') {
    at(box(w, h - 0.3, d, side, side), cx, y0 + (h - 0.3) / 2, cz);
    at(box(w, 0.3, d + 0.06, top, 'green'), cx, y1 - 0.15, cz);
    // pebbles in the dirt face
    for (let x = x0 + 0.8; x < x1 - 0.4; x += 2.3) at(box(0.32, 0.22, 0.05, 'plum', 'plum'), x, y1 - 1.1 - ((x * 7) % 3) * 0.55, z1 + 0.01);
  } else if (b.kind === 'brick') {
    at(box(w, h, d, top, side), cx, cy, cz);
    // mortar lines on the face toward the camera
    for (let y = y0 + 0.4; y < y1 - 0.05; y += 0.4) at(box(w, 0.05, 0.04, 'plum', 'plum'), cx, y, z1 + 0.01);
    for (let y = y0, row = 0; y < y1 - 0.05; y += 0.4, row++) {
      for (let x = x0 + (row % 2 ? 0.5 : 1); x < x1 - 0.05; x += 1) at(box(0.05, 0.4, 0.04, 'plum', 'plum'), x, y + 0.2, z1 + 0.01);
    }
  } else if (b.kind === 'gate') {
    at(box(w, h, d, top, side), cx, cy, cz);
    for (let y = y0 + 0.5; y < y1; y += 1.2) at(box(w + 0.08, 0.14, d + 0.08, 'slate', 'slate'), cx, y, cz);
    // spikes along the bottom edge
    for (let z = z0 + 0.3; z < z1; z += 0.6) {
      const c = new Mesh(new ConeGeometry(0.16, 0.36, 4), toonMaterial(PALETTE.mist));
      c.rotation.x = Math.PI;
      at(c, cx, y0 - 0.16, z);
    }
  } else {
    at(box(w, h, d, top, side), cx, cy, cz);
    // stone courses
    for (let y = y0 + 0.9; y < y1 - 0.2; y += 0.9) at(box(w + 0.04, 0.06, 0.04, 'night', 'night'), cx, y, z1 + 0.01);
  }
  return out;
}

function crackedSlab(w: number, h: number): Group {
  const g = new Group();
  const slab = box(w - 0.04, h, S.depth * 2, 'sand', 'orange');
  g.add(slab);
  const crack = toonMaterial(PALETTE.plum);
  for (const [x, y, r] of [
    [-0.2, 0.05, 30],
    [0.15, -0.08, -40],
    [0.05, 0.12, 80],
  ] as const) {
    const c = new Mesh(new BoxGeometry(0.4, 0.05, 0.04), crack);
    c.position.set(x * w, y * h * 2, S.depth + 0.02);
    c.rotation.z = (r * Math.PI) / 180;
    g.add(c);
  }
  return g;
}

function sceneryMesh(shape: NonNullable<ArcadeScenery['shape']>, size: readonly [number, number, number], color: PaletteColor): Object3D {
  const mat = toonMaterial(PALETTE[color]);
  const flat = (m: Mesh) => {
    m.castShadow = m.receiveShadow = false;
    return m;
  };
  const [w, h, d] = size;
  if (shape === 'mountain') {
    // a four-sided peak seen edge-on, with a snow cap
    const g = new Group();
    const peak = flat(new Mesh(new ConeGeometry(w / 2, h, 4), mat));
    peak.rotation.y = Math.PI / 4;
    peak.scale.z = d / w;
    peak.position.y = h / 2;
    const cap = flat(new Mesh(new ConeGeometry(w * 0.13, h * 0.26, 4), toonMaterial(PALETTE.white)));
    cap.rotation.y = Math.PI / 4;
    cap.scale.z = d / w;
    cap.position.set(0, h * 0.87 + 0.02, 0.05);
    g.add(peak, cap);
    return g;
  }
  if (shape === 'hill') {
    // a faceted half-buried drum: a round hill
    const m = flat(new Mesh(new CylinderGeometry(w / 2, w / 2, d, 12), mat));
    m.rotation.x = Math.PI / 2;
    m.position.y = h / 2;
    return m;
  }
  if (shape === 'cloud') {
    const g = new Group();
    for (const [x, y, s] of [
      [0, 0, 1],
      [-w * 0.32, -h * 0.18, 0.7],
      [w * 0.3, -h * 0.12, 0.75],
    ] as const) {
      const m = flat(new Mesh(new BoxGeometry(w * s * 0.7, h * s, d), mat));
      m.position.set(x, y, 0);
      g.add(m);
    }
    return g;
  }
  if (shape === 'disc') {
    const m = flat(new Mesh(new CylinderGeometry(w / 2, w / 2, d, 10), mat));
    m.rotation.x = Math.PI / 2;
    return m;
  }
  return flat(new Mesh(new BoxGeometry(w, h, d), mat));
}
