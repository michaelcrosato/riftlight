// Film strips of an animal (a model with the joints `Animal` moves), for `npm run model -- move`:
// each gait over one cycle, a turn on the spot, sitting, lying, grazing and a leap, from the side and
// through the game's camera, drawn in software from the body as the game draws it. Look at these
// before the numbers: whether it walks like the animal it is, no number says.
import { Box3, Vector3 } from 'three/webgpu';
import { Animal, type AnimalOptions } from '../src/engine/animal/Animal';
import { strideFor } from '../src/engine/animal/gaits';
import type { SheetImage } from '../src/engine/animation/raster';
import { column, renderView, row, titleBar } from '../src/engine/inspect/render';
import { GAME_VIEW, gamePxPerMetre, upscale } from '../src/engine/model/sheet';
import type { ModelDef } from '../src/engine/model/types';

const DT = 1 / 60;
const FRAMES = 8;
const SIZE = 150;

interface Scene {
  readonly name: string;
  /** From when, and for how long, the strip is (s). */
  readonly from: number;
  readonly span: number;
  /** Where it is at `t`, and what is asked of it. */
  at(t: number, a: Animal): { x: number; y: number; z: number; yaw: number };
  readonly pitch?: number;
}

/** What `move` can draw, in order. `v`: speed for its size. */
function scenes(height: number): Scene[] {
  const quick = (v: number) => v * Math.sqrt(9.8 * height);
  const still = { x: 0, y: 0, z: 0, yaw: 0 };
  const go = (name: string, v: number): Scene => ({ name: `${name} ${quick(v).toFixed(1)} m/s`, from: 2, span: (strideFor(v) * height) / quick(v), at: (t) => ({ ...still, z: quick(v) * Math.max(0, t - 0.2) }) });
  const pose = (name: 'sit' | 'lie' | 'graze', span: number): Scene => ({ name, from: 0.5, span, at: (t, a) => ((a.want[name] = t > 0.5 ? 1 : 0), still) });
  const up = Math.sqrt(2 * 9.8 * height);
  return [
    go('walk', 0.45),
    go('trot', 1.15),
    go('canter', 1.9),
    go('gallop', 3),
    { name: 'turn, 2.5 rad/s', from: 1, span: 1.6, pitch: 30, at: (t) => ({ ...still, yaw: 2.5 * t }) },
    pose('sit', 1.6),
    pose('lie', 1.8),
    pose('graze', 1.6),
    { name: 'leap', from: 1.95, span: (2 * up) / 9.8 + 0.25, at: (t) => ({ ...still, z: quick(2) * t, y: t > 2 ? Math.max(0, up * (t - 2) - 4.9 * (t - 2) * (t - 2)) : 0 }) },
  ];
}

/** The strips of `names` (any of them; none: all), and what was measured on the way. */
export function motion(def: ModelDef, names: readonly string[], o: AnimalOptions = {}): { image: SheetImage; lines: string[]; unknown: string[] } {
  const { height } = new Animal(def, o);
  const all = scenes(height);
  const pick = names.length ? all.filter((s) => names.some((n) => s.name.startsWith(n))) : all;
  const unknown = names.filter((n) => !all.some((s) => s.name.startsWith(n)));
  const lines: string[] = [];
  const strips = pick.map((s) => {
    const a = new Animal(def, o);
    const side: SheetImage[] = [];
    const game: SheetImage[] = [];
    const wide = height * 3.6;
    const px = Math.max(24, Math.ceil(wide * gamePxPerMetre(GAME_VIEW.zooms.level)));
    let stretch = 0;
    let steps = 0;
    for (let t = 0; side.length < FRAMES; t += DT) {
      const p = s.at(t, a);
      const down = a.state().feet.filter((f) => f.t < 0).length;
      a.update(DT, p, p.yaw);
      const { feet } = a.state();
      if (feet.filter((f) => f.t < 0).length > down) steps++;
      for (const f of feet) if (f.t < 0) stretch = Math.max(stretch, f.strain);
      if (t + 1e-9 < s.from + (s.span * side.length) / FRAMES) continue;
      const c = new Vector3(p.x, p.y * 0.8 + height * 0.8, p.z);
      const frame = new Box3(c.clone().subScalar(wide / 2), c.clone().addScalar(wide / 2));
      side.push(renderView(a.object, { width: SIZE, height: SIZE, yaw: -90, pitch: s.pitch ?? 8, frame, scale: SIZE / wide, label: `${Math.max(0, t - s.from).toFixed(2)} ${a.gait}` }));
      game.push(upscale(renderView(a.object, { width: px, height: px, yaw: GAME_VIEW.yaw, pitch: GAME_VIEW.pitch, frame, scale: gamePxPerMetre(GAME_VIEW.zooms.level) }), Math.max(1, Math.round(SIZE / px))));
    }
    lines.push(`${s.name.padEnd(18)} ${a.gait.padEnd(7)} ${steps} steps, legs at most ${Math.max(0, (stretch - 1) * 100).toFixed(0)}% too short`);
    return [titleBar(`${def.id}: ${s.name}`, FRAMES * (SIZE + 4), ''), row(side), row(game)];
  });
  return { image: column(strips.length ? strips.flat() : [titleBar(def.id, FRAMES * (SIZE + 4), 'nothing to draw')]), lines: [`hips ${height.toFixed(2)} m up`, ...lines], unknown };
}
