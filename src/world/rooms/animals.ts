/**
 * Animals: one body for anything on four legs (and for a hen). An animal of your choice goes round
 * a paddock, over steps and down a ramp, at the speed you set; it sits, grazes, leaps and calls. A
 * dog comes with you, cattle graze, and a pad lets out a herd of thirty. Where each one is comes
 * from a few lines of steering here; everything its body does follows from that (`Animal`).
 */
import { Vector3 } from 'three/webgpu';
import { Animal, Boids, buildModel, floorBelow, type Rng, type SoundDef } from '../../engine';
import type { Knob, PadDef, RoomDef } from '../types';

const WHO = ['fox', 'horse', 'cat', 'bear', 'deer', 'rabbit', 'hen', 'wolf'] as const;
type Who = (typeof WHO)[number];
/** Its speeds, for its size: metres a second are these × √(g × the height of its hips). */
const PACE = { walk: 0.45, trot: 1.15, gallop: 2.5 };

/** The track: two straights joined by half circles, `s` metres along it. The far straight has steps up, a deck and a ramp down. */
const TRACK = { x0: -4.5, x1: 5, z: -3.7, r: 2.6 };
function track(s: number, out: { x: number; z: number; yaw: number }): void {
  const { x0, x1, z, r } = TRACK;
  const straight = x1 - x0;
  const bend = Math.PI * r;
  let d = s % (2 * (straight + bend));
  if (d < straight) return void ((out.x = x0 + d), (out.z = z + r), (out.yaw = Math.PI / 2));
  if ((d -= straight) < bend) {
    const a = d / r;
    return void ((out.x = x1 + r * Math.sin(a)), (out.z = z + r * Math.cos(a)), (out.yaw = Math.PI / 2 + a));
  }
  if ((d -= bend) < straight) return void ((out.x = x1 - d), (out.z = z - r), (out.yaw = (3 * Math.PI) / 2));
  const a = (d - straight) / r;
  out.x = x0 - r * Math.sin(a);
  out.z = z - r * Math.cos(a);
  out.yaw = (3 * Math.PI) / 2 + a;
}

/** A call, deeper the bigger it is. */
const VOICE: SoundDef = { wave: 'saw', freq: 420, freqEnd: 250, vibrato: { depth: 0.6, rate: 22 }, attack: 0.02, sustain: 0.12, decay: 0.16, volume: 0.1 };
const turn = (from: number, to: number, most: number) => from + Math.max(-most, Math.min(most, Math.atan2(Math.sin(to - from), Math.cos(to - from))));

/** One that goes where it likes: a body, where it is, and where it is going. */
class Roamer {
  readonly at = { x: 0, y: 0, z: 0 };
  yaw = 0;
  speed = 0;
  goal: { x: number; z: number } | null = null;
  wait = 0;
  constructor(
    readonly animal: Animal,
    at: readonly [number, number],
    private readonly ground: (x: number, z: number, y: number) => number,
    yaw = 0,
  ) {
    [this.at.x, this.at.z] = at; // at the floor's level: no ray finds it before the first physics step
    this.yaw = yaw;
  }

  /** Toward its goal at up to `top` m/s, turning before it hurries; true once there. */
  go(dt: number, top: number, near = 0.3): boolean {
    let want = 0;
    let there = true;
    if (this.goal) {
      const [dx, dz] = [this.goal.x - this.at.x, this.goal.z - this.at.z];
      const far = Math.hypot(dx, dz);
      there = far < near;
      if (!there) {
        const to = Math.atan2(dx, dz);
        this.yaw = turn(this.yaw, to, (this.speed > 2 ? 4 : 6) * dt);
        want = Math.min(top, 0.6 + (far - near) * 2) * Math.max(0.15, Math.cos(turn(0, to - this.yaw, Math.PI)));
      }
    }
    this.speed += (want - this.speed) * Math.min(1, dt * 5);
    if (this.speed < 0.02) this.speed = 0;
    this.at.x += Math.sin(this.yaw) * this.speed * dt;
    this.at.z += Math.cos(this.yaw) * this.speed * dt;
    const y = this.ground(this.at.x, this.at.z, this.at.y);
    if (Number.isFinite(y)) this.at.y = y;
    this.animal.update(dt, this.at, this.yaw);
    return there;
  }
}

export const ANIMALS_ROOM: RoomDef = {
  id: 'animals',
  title: 'Animals',
  wing: 'animation',
  about:
    'A fox, a horse, a bear: one body for anything on four legs. The room only says where each animal is and how fast it goes; it walks, trots or gallops by its speed for its size, its paws stay where they land, its back bends, its tail follows, and it sits, grazes, leaps and calls when asked.',
  try: ['Pick an animal, then WALK, TROT, GALLOP', 'Watch its feet on the steps and the ramp', 'SIT, GRAZE, LEAP and CALL', 'Walk off: the dog comes with you, and sits when you stop', 'HERD: thirty deer at once'],
  spawn: [0, 0, 5],
  facing: Math.PI,
  background: 'sky',
  guide: {
    what: 'A paddock with a track: steps up, a deck, a ramp down. The animal you choose goes round it at the speed you set. A dog follows you, a cow and two sheep graze, hens peck, and a pad lets out a herd of thirty deer.',
    how: [
      'The animal is a model from the library (data: tubes round named joints), drawn as one skinned mesh: one draw for a horse of twenty-seven joints. Its proportions are read off the model, so a model with longer legs takes longer strides and nothing is typed twice.',
      'Its gait follows from its speed for its size (speed over the square root of gravity times the height of its hips): the speed at which a horse walks is a cat\'s gallop. A gait is a small table of when each foot lands in the cycle: hind, fore, hind, fore for a walk, diagonal pairs for a trot, hind-hind-fore-fore and then off the ground for a gallop.',
      'The cycle turns with the ground covered, not with time. A foot on the ground is a point in the world and never moves; when its turn comes it swings to where it will be needed half a stance from now, turning included, up a step or down it.',
      'The body rides on that: its height follows its feet, front and back apart (so it climbs steps nose up), a gallop folds and stretches the back, a turn leans and bends it. Each leg is then solved from the shoulder down to its foot, and where it is a hair too short the shoulder gives, never the paw.',
      'The head keeps level whatever the back does, looks at a point when told, and the tail is a spring chain. Poses (sit, lie, crouch, graze) are numbers from 0 to 1 that ease in and out, and moving gets it up again. When the game lifts it off the ground it leaps.',
    ],
    uses: [
      'Shadow of the Colossus\' horse Agro, Red Dead Redemption 2\'s horses, Okami and Stray: animals whose feet and weight sell them.',
      'Overgrowth and Rain World: bodies worked out from a few poses and rules instead of hundreds of clips.',
    ],
    ask: ['a fox that follows me and sits when I stop', 'wolves that stalk, then gallop', 'a horse that walks up stairs', 'a herd of deer that bolts', 'hens pecking in a yard'],
    cost: 'About 10 microseconds a frame per animal and one draw each (two with lit eyes); thirty of them are a third of a millisecond. On uneven ground add a ray or two per foot.',
    code: [
      {
        title: 'Gaits as data: when each foot lands, and how the body rides',
        file: 'src/engine/animal/gaits.ts',
        src: `walk: { lands: [0.25, 0.75, 0, 0.5], down: 0.64,
trot: { lands: [0.5, 0, 0, 0.5], down: 0.45,`,
      },
      {
        title: 'A foot lifts when its turn comes, or when it is left behind',
        file: 'src/engine/animal/Animal.ts',
        src: `const due = soon > 0.06 && p >= down && p < down + (1 - down) * 0.75;
const late = g ? behind && (off > reach * 1.3 || f.strain > 1.03)`,
      },
    ],
    words: ['procedural animation', 'IK', 'gait', 'secondary motion'],
  },
  build(room) {
    const { kit, ctx } = room;
    kit.room(28, 18, { floor: ['green', 'teal'], wall: { color: 'slate', side: 'navy' } });
    // ---- the far straight: three steps, a deck, a ramp
    const z = TRACK.z - TRACK.r;
    for (let i = 0; i < 3; i++) kit.box([3.55 - i * 0.9, 0.075 + i * 0.075, z], [0.9, 0.15 + i * 0.15, 2.6], i % 2 ? 'mist' : 'white', { side: 'slate' });
    kit.box([-0.25, 0.225, z], [3.1, 0.45, 2.6], 'mist', { side: 'slate' });
    const slope = (12 * Math.PI) / 180;
    const length = 0.45 / Math.sin(slope);
    kit.box([-1.8 - (length * Math.cos(slope)) / 2 + Math.sin(slope) * 0.1, 0.225 - Math.cos(slope) * 0.1, z], [length, 0.2, 2.6], 'white', { side: 'slate', rotZ: 12 });
    // ---- the farm round it
    for (const [x, fz, yaw] of [[-11.5, 1.4, 0], [-8.9, 3, 90], [-8.9, 6.1, 90], [11.5, 1.4, 0], [8.9, 3, 90], [8.9, 6.1, 90]] as const) {
      const fence = buildModel('fence').object;
      fence.position.set(x, 0, fz);
      fence.rotation.y = (yaw * Math.PI) / 180;
      kit.decorate(fence);
      kit.solid([x, 0.5, fz], yaw ? [0.2, 1, 3.1] : [3.1, 1, 0.2]);
    }
    for (const [id, x, pz, r] of [['haystack', -12, 7, 0.8], ['water-trough', -12, 2.2, 0.5], ['haystack', 12.2, 7, 0.8]] as const) {
      const prop = buildModel(id).object;
      prop.position.set(x, 0, pz);
      kit.decorate(prop);
      kit.solid([x, 0.5, pz], [r * 2, 1, r * 2]);
    }
    const ground = floorBelow(ctx.physics);
    /** The top of whatever is there, from above (0 before the first physics step, when no ray finds it). */
    const floorAt = (x: number, gz: number) => Math.max(0, ground(x, gz, 0.6));
    const rng: Rng = ctx.random.fork('animals');
    const add = (id: string, o: { scale?: number; seed?: number; params?: Record<string, number> } = {}, steps = true): Animal => {
      const a = new Animal(id, { ...o, ground, ...(steps ? { onStep: (_x, _y, _z, force) => void (stepping && ctx.audio.play('step', { volume: force * 0.6, pitch: 4 - a.height * 8 })) } : {}) });
      ctx.scene.add(a.object);
      return a;
    };
    let stepping = false; // only the one on the track is heard
    const call = (a: Animal) => {
      a.call(0.45);
      ctx.audio.play(VOICE, { pitch: Math.round(10 - a.height * 16) });
    };

    // ---- the one on the track
    let who: Who = 'fox';
    let size = 1;
    let pace = PACE.trot;
    let subject = add(who);
    let along = 3;
    let speed = 0;
    let up = 0;
    let rising = 0;
    const where = { x: 0, y: 0, z: 0, yaw: 0 };
    const pick = (id: Who, scale = size) => {
      const { want } = subject;
      subject.object.removeFromParent();
      subject = add((who = id), { scale: (size = scale) });
      Object.assign(subject.want, want);
    };
    const quick = (v: number) => v * Math.sqrt(9.8 * subject.height);
    const doing = (v: number, pose: 'sit' | 'lie' | 'graze' | null = null) => {
      pace = v;
      for (const k of ['sit', 'lie', 'graze'] as const) subject.want[k] = k === pose ? 1 : 0;
    };
    const does = (label: string, note: string, v: number, pose?: 'sit' | 'lie' | 'graze'): PadDef => ({ label, color: 'blue', note, group: 'does', initial: label === 'TROT', apply: () => doing(v, pose) });
    kit.padGrid(
      WHO.map((id, i): PadDef => ({ label: id.toUpperCase(), color: 'teal', note: `A ${id}: the same few lines of code, its stride read off its own legs.`, group: 'who', initial: i === 0, apply: () => pick(id) })),
      { origin: [-6.8, 0, 0.9], cols: 8, pitch: 1.7 },
    );
    kit.padGrid(
      [
        does('STAND', 'It comes to a stop, and its feet settle under it one at a time.', 0),
        does('WALK', 'Four beats, evenly apart: a hind foot, the fore on its side, the other hind, its fore.', PACE.walk),
        does('TROT', 'Two beats: diagonal pairs, and a moment in the air between them.', PACE.trot),
        does('GALLOP', 'Hind, hind, fore, fore, then all four off the ground; the back folds and stretches.', PACE.gallop),
        does('SIT', 'Haunches down, forelegs up. Hoofed animals lie down instead.', 0, 'sit'),
        does('LIE', 'Down on its belly, its legs folded under it, its tail round it.', 0, 'lie'),
        does('GRAZE', 'Nose to the ground: the neck turns as far as it goes, then the chest comes down too.', 0, 'graze'),
        { label: 'LEAP', color: 'orange', note: 'The room lifts it off the ground; the legs, the back and the landing follow from that.', apply: () => void (up === 0 && rising === 0 && (rising = Math.sqrt(2 * 9.8 * subject.height * 1.1))) },
      ],
      { origin: [-6.8, 0, 2.6], cols: 8, pitch: 1.7 },
    );

    // ---- the dog, the cattle, the hens
    const dog = new Roamer(add('dog', { seed: 4 }, false), [1.6, 4.6], ground, Math.PI);
    const grazers = [
      new Roamer(add('cow', { seed: 2 }, false), [-10.6, 3.6], ground, 1.2),
      new Roamer(add('sheep', { seed: 3 }, false), [-10, 6.2], ground, -0.6),
      new Roamer(add('sheep', { seed: 5, scale: 0.7 }, false), [-11, 5], ground, 2.4),
    ];
    const hens = [0, 1, 2].map((i) => new Roamer(add('hen', { seed: 7 + i }, false), [10.2 + i * 0.8, 2.6 + i], ground, i * 2));
    /** Eat, look up, stroll on to another tuft inside [x0, x1] × [z0, z1]. */
    const browse = (r: Roamer, dt: number, x0: number, x1: number, z0: number, z1: number, top: number) => {
      if (r.go(dt, top, 0.35)) {
        r.goal = null;
        r.wait -= dt;
        r.animal.want.graze = r.wait > 0.8 ? 1 : 0;
        if (r.wait < 0) {
          r.goal = { x: rng.range(x0, x1), z: rng.range(z0, z1) };
          r.wait = rng.range(3, 8);
        }
      } else r.animal.want.graze = 0;
    };
    let stood = 0;
    const heel = (dt: number) => {
      const h = room.hero?.position;
      if (!h) return;
      const far = Math.hypot(h.x - dog.at.x, h.z - dog.at.z);
      if (far > 2.2) stood = 0;
      if (far > 2.2 || (dog.goal && far > 1.6)) dog.goal = { x: h.x, z: h.z };
      if (dog.go(dt, far > 5 ? 5.5 : 2.6, 1.5)) {
        dog.goal = null;
        stood += dt;
      }
      dog.animal.want.sit = stood > 1.2 ? 1 : 0;
      dog.animal.want.wag = far < 2.6 ? 1 : 0.2;
      dog.animal.lookAt({ x: h.x, y: h.y + 1.4, z: h.z });
    };

    // ---- the herd
    const HERD = 30;
    const flock = new Boids(HERD, { bounds: { min: [-12.5, 0, -7.5], max: [12.5, 0, 7.5] }, view: 3, space: 1.5, maxSpeed: 5.5, minSpeed: 0.9, maxForce: 5, flat: true, margin: 3, seed: 11 });
    let herd: { animal: Animal; yaw: number }[] = [];
    const point = { x: 0, y: 0, z: 0 };
    const letOut = (on: boolean) => {
      for (const d of herd) d.animal.object.removeFromParent();
      herd = on ? Array.from({ length: HERD }, (_, i) => ({ animal: add('deer', { seed: 20 + i, scale: 0.55 + 0.25 * ((i * 7) % 10) * 0.1, params: { antlers: i % 5 === 0 ? 1 : 0 } }, false), yaw: 0 })) : [];
    };
    const run = (dt: number) => {
      if (!herd.length) return;
      const h = room.hero?.position;
      flock.flee = h ? { at: [h.x, 0, h.z], radius: 4 } : null;
      flock.step(dt);
      herd.forEach((d, i) => {
        const [vx, vz] = [flock.vel[i * 3]!, flock.vel[i * 3 + 2]!];
        d.yaw = turn(d.yaw, Math.atan2(vx, vz), 5 * dt);
        point.x = flock.pos[i * 3]!;
        point.z = flock.pos[i * 3 + 2]!;
        point.y = floorAt(point.x, point.z);
        d.animal.update(dt, point, d.yaw);
      });
    };
    kit.padGrid(
      [
        { label: 'CALL', color: 'orange', note: 'Each lifts its head and opens its mouth: animal.call().', apply: () => [subject, dog.animal, ...grazers.map((g) => g.animal)].forEach(call) },
        { label: 'HERD', color: 'plum', note: 'Thirty deer: a flock (boids) says where each one is, and each is one draw. Run at them.', apply: (r, pad) => (letOut(!herd.length), r.kit.lightPad(pad, herd.length > 0)) },
      ],
      { origin: [6.8, 0, 0.9], cols: 1, pitch: 1.7 },
    );

    const ride = (dt: number) => {
      // it gathers speed and slows as its size lets it, and keeps its feet on the floor but in a leap
      const top = quick(pace);
      const most = quick(1.6) * 1.6 * dt;
      speed += Math.max(-most * 1.6, Math.min(most, top - speed));
      along += speed * dt;
      track(along, where);
      if (rising || up) {
        up += rising * dt - 4.9 * dt * dt;
        rising -= 9.8 * dt;
        if (up <= 0) up = rising = 0;
      }
      where.y = floorAt(where.x, where.z) + up;
      stepping = true;
      subject.update(dt, where, where.yaw);
      stepping = false;
    };
    let watched = false;
    const eye = new Vector3();
    const knobs: Knob[] = [
      { id: 'watch', kind: 'toggle', label: 'Camera on it', get: () => watched, set: (v) => (watched = v), hint: 'The camera goes round with the animal instead of you.' },
      { id: 'who', kind: 'choice', label: 'The animal on the track', options: WHO.map((w) => w.toUpperCase()), get: () => WHO.indexOf(who), set: (i) => pick(WHO[i]!) },
      { id: 'pace', label: 'Its speed', min: 0, max: 4, step: 0.05, get: () => pace, set: (v) => doing(v), format: (v) => `${quick(v).toFixed(1)} m/s`, initial: PACE.trot, hint: 'Slowly up from nothing: a walk, a trot, a canter, a gallop.' },
      { id: 'size', label: 'Its size', min: 0.5, max: 1.6, step: 0.1, get: () => size, set: (v) => pick(who, v), format: (v) => `${Math.round(v * 100)}%`, initial: 1, hint: 'At the same pace a small one takes quicker, shorter steps.' },
    ];
    return {
      knobs,
      update(dt) {
        ride(dt);
        heel(dt);
        for (const g of grazers) browse(g, dt, -12, -10, 2.9, 5.8, 0.8);
        for (const h of hens) browse(h, dt, 9.7, 12.8, 2.2, 5.6, 0.5);
        run(dt);
      },
      cameraTarget: () => (watched ? eye.set(where.x, where.y + subject.height * 0.6, where.z) : null),
      draw() {
        room.hudLine(`${who.toUpperCase()}: ${subject.gait.toUpperCase()}, ${speed.toFixed(1)} M/S`, 'white');
      },
      status: () => `${who} ${subject.gait} ${speed.toFixed(2)} m/s, herd ${herd.length}`,
      api: {
        who: () => who,
        watch: (on = true) => void (watched = on),
        gait: () => subject.gait,
        speed: () => speed,
        at: () => ({ ...where }),
        pose: () => ({ ...subject.state().pose }),
        dog: () => ({ at: { ...dog.at }, sit: dog.animal.state().pose.sit, gait: dog.animal.gait }),
        herd: () => herd.map((d) => d.animal.gait),
        /** How many meshes the animals are. */
        draws: () => [subject, dog.animal, ...grazers.map((g) => g.animal), ...hens.map((h) => h.animal), ...herd.map((d) => d.animal)].reduce((n, a) => n + a.object.children.filter((c) => (c as Animal['mesh']).isSkinnedMesh).length, 0),
      },
    };
  },
};

