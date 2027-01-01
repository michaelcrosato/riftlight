import { type Object3D, Vector3 } from 'three/webgpu';
import { buildModel } from '../../../engine/model';
import { PALETTE } from '../../../engine/palette';
import type { LightHandle } from '../../../engine/render/lights';
import { setLookLayer } from '../../../engine/render/lookLayer';
import { Rng } from '../../core/rng';
import type { Vec } from '../../core/saved';
import { FAVOURS, type FavourDef } from '../../town/favours';
import { FLOOR, WALL } from '../layout/grid';
import type { MechanicState } from '../mechanics/types';
import { bestCell, inView, nearestHero, release, type Said, saying, soundAt, speech } from './common';
import type { EventLevel, EventPerson, EventSite, EventSpot, EventView, LevelEventDef, LevelEventRuntime } from './types';
import { Hole, HOMEWARD } from './visuals';

/**
 * The captive: a rescue. One of Emberfall's people in a cage, a pack standing guard. When the last
 * guard has fallen and a hero is there, the cage drops into the floor; they come out, thank the hero
 * in words of their own, hand something over, and walk home through a portal. In town they remember
 * it (town/favours.ts).
 */
export const RESCUE = {
  /** Seconds after the cage opened: it is down, out they come, thanks, the portal opens, in they go, it shuts. */
  down: 0.6,
  out: 1.5,
  thanks: 0.8,
  gift: 2.7,
  portal: 4.7,
  home: 5.4,
  gone: 6.5,
  /** How fast they walk, metres a second. */
  pace: 1.7,
  /** From how near, and in sight of it, somebody has to come for the cage to open once its guards are down: it is for them. */
  near: 9,
} as const;

/** How many lines they have for whoever comes, for the fight with the guards, and as they go (lang/events.ts). */
export const CAPTIVE_SAYS = { calls: 3, cheers: 4, bye: 2 } as const;

/** Who sits in the cage of an event: by its seed. */
export const whoIs = (seed: number): FavourDef => FAVOURS.pick(new Rng(seed).fork('who'));

class Captive implements LevelEventRuntime {
  private readonly at: Vector3;
  private readonly cell: readonly [number, number];
  private readonly who: FavourDef;
  private readonly rng: Rng;
  private readonly cage: Object3D;
  private readonly person: EventPerson | null;
  private readonly hole: Hole;
  private light: LightHandle | null;
  private holeLight: LightHandle | null = null;
  private seen = false;
  private free = false;
  private gone = false;
  /** The guards are down, and nobody has come yet. */
  private down = false;
  /** Seconds since the cage opened. */
  private since = 0;
  /** Where they stand, which way they look, where they come out to and where their portal opens. */
  private readonly pos: Vector3;
  private yaw = Math.PI / 4;
  private readonly to = new Vector3();
  private readonly door = new Vector3();
  private said: Said | null = null;
  private clock = 0;
  /** Seconds to the next thing they call out. */
  private next = 0.6;

  constructor(private readonly level: EventLevel) {
    const { event } = level;
    this.at = new Vector3(event.x, 0, event.z);
    this.cell = [Math.floor(event.x), Math.floor(event.z)];
    this.pos = this.at.clone();
    this.who = whoIs(event.seed);
    this.rng = new Rng(event.seed).fork('run');
    this.cage = buildModel('cage').object;
    this.cage.scale.setScalar(1.2);
    this.cage.position.copy(this.at);
    this.cage.rotation.y = Math.PI / 4;
    setLookLayer(this.cage, 'actors');
    this.person = level.stage.person?.(this.who.id) ?? null;
    this.hole = new Hole(HOMEWARD, PALETTE.white, 1.05);
    level.root.add(this.cage, this.hole.object);
    if (this.person) level.root.add(this.person.object);
    this.light = this.lantern();
    this.pose();
  }

  private lantern(): LightHandle | null {
    return this.level.light({ position: [this.at.x + 0.5, 2, this.at.z + 0.5], color: 0xffd9a0, intensity: 2.6, radius: 4.5, flicker: 'candle', priority: 1.5, name: 'captive' });
  }

  private guards() {
    return this.level.event.pack === undefined ? [] : this.level.pack(this.level.event.pack);
  }

  update(dt: number): void {
    if (dt <= 0 || this.gone) return;
    const { level, at } = this;
    this.clock += dt;
    if (!this.seen && inView(level, at)) {
      this.seen = true;
      level.emit('event', 'captive:met', at.clone());
    }
    if (!this.free) this.wait(dt);
    else this.leave(dt);
    this.person?.update(dt);
    this.pose();
  }

  /** In the cage: looks to whoever comes, calls, and cheers them on. */
  private wait(dt: number): void {
    const { level, at, person } = this;
    const guards = this.guards();
    this.down = guards.length > 0 && guards.every((g) => !g.alive);
    if (this.down && inView(level, at, RESCUE.near)) return this.open();
    const near = nearestHero(level, at);
    const fighting = near < 15 && guards.some((g) => g.alive && level.awake(g));
    if (near < 15) this.face(this.hero(), dt, 5);
    this.next -= dt;
    if (this.next <= 0) {
      this.next = this.rng.range(3.4, 5);
      if (near < 14) {
        this.said = fighting ? saying(this.rng, 'captive', 'cheers', CAPTIVE_SAYS.cheers, this.clock, 2) : saying(this.rng, 'captive', 'calls', CAPTIVE_SAYS.calls, this.clock, 2.4);
        person?.play(fighting ? 'Victory' : 'Wave', { once: true, restart: true, fade: 0.15 });
        if (!fighting) soundAt(level, 'captive-call', at, { reach: 20 });
      }
    } else if (person?.finished) person.play('PushIdle', { fade: 0.25 });
  }

  /** The guards are down and somebody is there. */
  private open(): void {
    const { level, at } = this;
    this.free = true;
    this.down = false;
    this.since = 0;
    this.said = null;
    this.ways();
    level.setCell(this.cell[0], this.cell[1], FLOOR);
    level.emit('event', 'captive:freed', at.clone());
    soundAt(level, 'captive-open', at, { reach: 40 });
    level.burst('dust', at.clone().setY(0.1), { count: 18, scale: 1.3 });
    this.person?.play('Victory', { once: true, restart: true, fade: 0.12 });
  }

  /** Out on the side of whoever freed them; the portal on another, clear of them both. */
  private ways(): void {
    const { level, at } = this;
    const hero = this.hero() ?? at.clone().add(new Vector3(1, 0, 1));
    const around = Array.from({ length: 8 }, (_, i) => new Vector3(Math.sin((i * Math.PI) / 4), 0, Math.cos((i * Math.PI) / 4)));
    const open = (from: Vector3, d: Vector3, r: number) => level.layout.cell(Math.floor(from.x + d.x * r), Math.floor(from.z + d.z * r)) === FLOOR;
    const toward = hero.clone().sub(at).setY(0).normalize();
    const out = around.filter((d) => open(at, d, 1.35)).sort((a, b) => b.dot(toward) - a.dot(toward))[0] ?? toward;
    this.to.copy(at).addScaledVector(out, 1.35);
    const door = around.filter((d) => open(this.to, d, 1.5) && d.dot(toward) < 0.5 && at.distanceTo(this.to.clone().addScaledVector(d, 1.5)) > 1).sort((a, b) => a.dot(toward) - b.dot(toward))[0] ?? out;
    this.door.copy(this.to).addScaledVector(door, 1.5);
  }

  private leave(dt: number): void {
    const { level, person, rng } = this;
    const was = this.since;
    this.since += dt;
    /** Whether the moment `t` came in this frame. */
    const now = (t: number) => was < t && this.since >= t;
    if (now(RESCUE.thanks)) {
      this.said = { line: `event.captive.thanks.${this.who.id}`, from: this.clock, until: this.clock + 3.6 };
      soundAt(level, 'captive-free', this.at, { reach: 40 });
    }
    if (this.since >= RESCUE.out && this.since < RESCUE.portal) {
      if (!this.walk(this.to, dt)) this.face(this.hero(), dt, 8);
      if (now(RESCUE.gift - 0.5)) person?.play('Wave', { once: true, restart: true, fade: 0.15 });
      else if (person?.finished) person.play('Idle', { fade: 0.25 });
    }
    if (now(RESCUE.gift)) this.give();
    if (now(RESCUE.portal)) {
      this.said = saying(rng, 'captive', 'bye', CAPTIVE_SAYS.bye, this.clock, 1.7);
      soundAt(level, 'portal-open', this.door, { reach: 40, volume: 0.8 });
      level.burst('portal', this.door.clone().setY(0.8), { count: 20 });
      this.holeLight = level.light({ position: [this.door.x, 1.3, this.door.z], color: HOMEWARD, intensity: 4, radius: 5, flicker: 'spell', priority: 2, fadeIn: 0.3, name: 'captive:portal' });
    }
    if (this.since >= RESCUE.home) this.walk(this.door, dt);
    if (this.since >= RESCUE.gone) {
      this.gone = true;
      this.light = release(this.light);
      this.holeLight = release(this.holeLight);
      soundAt(level, 'warp', this.door, { reach: 30, volume: 0.6 });
      level.burst('portal', this.door.clone().setY(0.9), { count: 14 });
    }
  }

  /** What they have on them, a blessing, and a full flask for everybody who came. */
  private give(): void {
    const { level, who } = this;
    const hands = this.pos.clone().setY(1.1);
    who.gift(level.depth).forEach((t, i) => level.stage.treasure?.(hands, t, `captive:${i}`));
    level.stage.refresh?.();
    const [first] = level.heroes();
    if (first) {
      if (who.bless) level.buff(first, `favour:${who.id}`, who.bless.mods, who.bless.seconds);
      for (const h of level.heroes()) level.burst('haste', h.position.clone().setY(1), { count: 14 });
    }
    level.emit('event', `captive:${who.id}`, this.pos.clone());
    soundAt(level, 'shrine', this.pos, { volume: 0.8, reach: 40 });
  }

  private hero(): Vector3 | null {
    const d = (p: Vector3) => Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
    return this.level.heroes().reduce<Vector3 | null>((a, h) => (a && d(a) <= d(h.position) ? a : h.position), null);
  }

  private face(p: Vector3 | null, dt: number, rate: number): void {
    if (!p || Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < 0.05) return;
    const d = Math.atan2(p.x - this.pos.x, p.z - this.pos.z) - this.yaw;
    this.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-rate * dt));
  }

  /** A step toward `to`; false once there. */
  private walk(to: Vector3, dt: number): boolean {
    const d = Math.hypot(to.x - this.pos.x, to.z - this.pos.z);
    if (d < 0.06) return false;
    this.face(to, dt, 12);
    const step = Math.min(d, RESCUE.pace * dt);
    this.pos.x += ((to.x - this.pos.x) / d) * step;
    this.pos.z += ((to.z - this.pos.z) / d) * step;
    this.person?.play(d - step < 0.06 ? 'Idle' : 'Walk', { fade: 0.15, rate: RESCUE.pace / 2 });
    return true;
  }

  /** Cage, person and portal as they stand now. */
  private pose(): void {
    const { since, free, gone } = this;
    const k = free ? Math.min(1, since / RESCUE.down) : 0;
    this.cage.position.y = -2.9 * k * k;
    this.cage.visible = k < 1;
    // into the portal they grow small
    const into = free ? Math.max(0, Math.min(1, (since - (RESCUE.gone - 0.45)) / 0.4)) : 0;
    if (this.person) {
      const { object } = this.person;
      object.visible = !gone;
      object.position.copy(this.pos);
      object.rotation.y = this.yaw;
      object.scale.setScalar(Math.max(0.01, this.size * (1 - into)));
    }
    const open = free && !gone ? Math.min(1, Math.max(0, (since - RESCUE.portal) / 0.35)) * (since > RESCUE.gone - 0.12 ? 0.5 : 1) : 0;
    this.hole.object.position.set(this.door.x, 1.05, this.door.z);
    this.hole.set(open, this.clock, -0.15 * open);
  }

  private get size(): number {
    return (this.full ??= this.person?.object.scale.x ?? 1);
  }
  private full: number | undefined;

  view(): EventView {
    return {
      id: 'captive',
      at: this.pos,
      seen: this.seen,
      over: this.gone || !this.person,
      calls: this.down,
      says: nearestHero(this.level, this.pos) < 17 ? speech(this.said, this.clock, this.pos, (this.person?.head ?? 1.8) + (this.free ? 0.2 : 0.9)) : null,
      offer: null,
      hold: null,
      foes: this.free ? [] : this.guards().filter((g) => g.alive),
    };
  }

  save(): MechanicState {
    return {
      seen: this.seen, down: this.down, free: this.free, gone: this.gone, since: this.since, pos: this.pos.toArray(), yaw: this.yaw, to: this.to.toArray(), door: this.door.toArray(),
      said: this.said, clock: this.clock, next: this.next, rng: this.rng.state, person: this.person?.save() ?? null,
    };
  }

  load(s: MechanicState): void {
    const o = s as unknown as { seen: boolean; down: boolean; free: boolean; gone: boolean; since: number; pos: Vec; yaw: number; to: Vec; door: Vec; said: Said | null; clock: number; next: number; rng: number; person: ReturnType<EventPerson['save']> | null };
    Object.assign(this, { seen: o.seen, down: o.down, free: o.free, gone: o.gone, since: o.since, yaw: o.yaw, said: o.said, clock: o.clock, next: o.next });
    this.pos.fromArray(o.pos);
    this.to.fromArray(o.to);
    this.door.fromArray(o.door);
    this.rng.state = o.rng;
    if (o.person) this.person?.load(o.person);
    this.level.setCell(this.cell[0], this.cell[1], o.free ? FLOOR : WALL);
    this.light = this.gone ? release(this.light) : (this.light ?? this.lantern());
    this.holeLight = release(this.holeLight);
    if (!this.gone && this.free && this.since >= RESCUE.portal) this.holeLight = this.level.light({ position: [this.door.x, 1.3, this.door.z], color: HOMEWARD, intensity: 4, radius: 5, flicker: 'spell', priority: 2, name: 'captive:portal' });
    this.pose();
  }

  dispose(): void {
    this.light = release(this.light);
    this.holeLight = release(this.holeLight);
    this.person?.dispose();
  }
}

/** Beside a pack that can stand guard, one with a leader first; in the middle of them, where there is room for a cage. */
function place(site: EventSite): EventSpot | null {
  const W = site.layout.width;
  const rooms = new Set(site.rooms.map((r) => r.id));
  const packs = site.packs.filter((p) => p.rank !== 'boss' && p.members.length >= 3 && rooms.has(p.room));
  const spots = packs.flatMap((pack) => {
    const cx = pack.members.reduce((n, m) => n + m.x, 0) / pack.members.length;
    const cz = pack.members.reduce((n, m) => n + m.z, 0) / pack.members.length;
    return site
      .cells(pack.room)
      .filter((c) => site.stands(c.x, c.z))
      .map((c) => ({ ...c, pack, d: Math.hypot(c.x + 0.5 - cx, c.z + 0.5 - cz) }))
      .filter((c) => c.d < 6 && site.sees(cx, cz, c.x + 0.5, c.z + 0.5));
  });
  const best = bestCell(spots, site.rng, (c) => (c.pack.rank === 'rare' ? 5 : c.pack.rank === 'magic' ? 3.5 : 0) - 1.3 * Math.abs(c.d - 1.8));
  return best && { x: best.x + 0.5, z: best.z + 0.5, room: best.pack.room, solid: [best.z * W + best.x], pack: best.pack.id };
}

export const captive: LevelEventDef = {
  id: 'captive',
  tags: ['rescue', 'town'],
  weight: 1,
  from: 2,
  mark: 'lime',
  color: 0xa7f070,
  place,
  install: (level) => new Captive(level),
};
