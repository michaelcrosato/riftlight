/**
 * Skies & Shots: a garden under a painted sky. Pads change the mood (the sky follows the light),
 * what stands along the horizon and the clouds; SHOOT finds a place for the camera to see the hero
 * from, with a title beside them, as a game's first picture would be staged.
 */
import { Box3, Vector3 } from 'three/webgpu';
import { addModelColliders, buildModel, findShot, type LightHandle, type PaintedSky, paintSky, type SkyLand } from '../../engine';
import type { CameraConfig } from '../../engine/camera';
import type { Knob, RoomDef, Vec3 } from '../types';

const VIEW: CameraConfig = { preset: 'third', distance: 6, pitch: 11, yaw: 0, fov: 50 };
const LANDS: readonly { label: string; land: readonly SkyLand[]; note: string }[] = [
  { label: 'PEAKS', land: ['peaks', 'woods'], note: 'land: [\'peaks\', \'woods\']: a jagged range, pale with distance, behind a line of treetops.' },
  { label: 'HILLS', land: ['hills', 'hills', 'woods'], note: 'Rolling hills twice, the second nearer and darker, then the woods.' },
  { label: 'TOWN', land: ['peaks', 'roofs'], note: 'The roofs of a town under the mountains: gables and flat tops, each its own height.' },
  { label: 'OPEN', land: [], note: 'Nothing on the horizon: the sky meets the ground.' },
];
const SKY_MOODS = ['dawn', 'noon', 'golden', 'dusk', 'night', 'storm'] as const;
/** Half the garden's side: hedges all round, the arch in the south one. */
const SIDE = 13;

export const SKIES: RoomDef = {
  id: 'skies',
  title: 'Skies & Shots',
  wing: 'effects',
  about:
    'A hedged garden under a sky that is drawn, not one flat colour: bands of light that deepen overhead, a sun or a moon, stars that come out with the dark, drifting clouds, and hills, peaks, woods or roofs along the horizon. Change the mood and the sky goes with the light. Then let the engine find the picture: where the camera should stand for a title.',
  try: ['DUSK, then NIGHT: the stars come out and the lanterns light', 'PEAKS, HILLS, TOWN: three horizons', 'Stand by the pond and step on SHOOT', 'Orbit round and look for the sun'],
  camera: VIEW,
  mood: 'golden',
  spawn: [0, 0, 3],
  facing: Math.PI,
  guide: {
    what: 'A garden with a low camera, pads for the light (six moods), the horizon and the clouds, and one that stages a title shot of the hero where they stand.',
    how: [
      'The sky is the scene\'s background, drawn by one shader: each pixel looks along its own direction and works out what is there. No texture and no dome to build, one draw call.',
      'Its colours are the light\'s own: the background colour a mood sets is the horizon, overhead it deepens toward the fill light\'s colour, and round a low sun it takes the sun\'s. So a mood that eases takes the sky along, and nothing has to be kept in step.',
      'The gradient goes in steps, and the edge between two steps is dithered in art pixels, so it reads as pixel art rather than as a photograph.',
      'A star is one art pixel: each pixel finds the star of its patch of sky, works out where that star falls on the screen, and lights up only if that is here. So stars never blur or shimmer as the camera turns.',
      'The hills are a line of noise round the horizon: below the line is land. The farther a range, the more of the horizon\'s colour lies over it, as air does to real mountains.',
      'The shot finder tries places all round the subject at several heights and distances. From each it looks at points all over the subject, past everything in the scene, and keeps the place that sees all of it, leaves room for words and has nothing right before the lens.',
    ],
    uses: [
      'Painted skies over pixel worlds: Octopath Traveler, Eastward, The Last Night.',
      'Stars, moons and weather that set the hour: Breath of the Wild, Firewatch, Journey.',
      'A staged first picture: the title screens of Ocarina of Time, Hollow Knight, Celeste.',
    ],
    ask: ['a dusk sky with mountains and drifting clouds', 'a night sky with stars and a crescent moon', 'a title screen that shows the hero with room for the name', 'an ending shot of the hero by the last lantern', 'hills that pass by slowly behind a side-scroller'],
    cost: 'One draw call and a shader of some two hundred steps a pixel, drawn at the art resolution. Changing the mood, the clouds or the moon is a few numbers. Finding a shot takes some hundredths of a second, once.',
    code: [
      {
        title: 'Farther land is paler: the air between',
        file: 'src/engine/render/paintedSky.ts',
        src: 'const pale = l.haze ?? (last === 0 ? 0.3 : 0.55 - (0.4 * i) / last);',
      },
      {
        title: 'What the shot finder asks of a place: see all of it, past everything',
        file: 'src/engine/shot.ts',
        src: 'if (obstacles.clear(at, from)) seen++;',
      },
    ],
    words: ['uniform', 'TSL', 'dither', 'gradient noise', 'perspective', 'draw call'],
  },
  build(room) {
    const { kit, ctx } = room;
    const e = ctx.engine;
    kit.box([0, -0.5, 0], [90, 1, 90], 'green', { side: 'teal' });
    const stand = (id: string, at: Vec3, yaw = 0) => {
      const m = buildModel(id, { seed: Math.round(Math.abs(at[0] * 31 + at[2] * 7)) });
      m.object.position.set(at[0], at[1], at[2]);
      m.object.rotation.y = yaw;
      ctx.scene.add(m.object);
      addModelColliders(ctx.physics, m, at, yaw);
      return m;
    };
    for (let i = -6; i <= 6; i++) {
      stand('hedge', [i * 2, 0, -SIDE]);
      if (i) stand('hedge', [i * 2 + Math.sign(i) * 0.1, 0, SIDE]);
      for (const s of [-1, 1]) stand('hedge', [s * SIDE, 0, i * 2], Math.PI / 2);
    }
    stand('hedge-arch', [0, 0, SIDE]);
    for (const s of [-1, 1]) kit.solid([0, 1, s * (SIDE + 1)], [2 * SIDE + 4, 4, 0.4]); // nobody leaves through the arch
    stand('pond', [-5.5, 0, -8]);
    stand('blossom-tree', [6.5, 0, -8.5]);
    stand('blossom-tree', [-9.5, 0, 5.5]);
    stand('blossom-tree', [9, 0, 8]);
    stand('topiary', [1.7, 0, SIDE - 1]);
    stand('topiary', [-1.7, 0, SIDE - 1]);
    stand('park-bench', [9.5, 0, -1], -Math.PI / 2);
    for (const z of [-10, -7, 4, 7, 10]) stand('stepping-stones', [0, 0, z]);
    // paper lanterns: dark by day, lit as the sky darkens
    const lanterns: { lit: ReturnType<typeof stand>; out: ReturnType<typeof stand>; light: LightHandle }[] = [];
    for (const [x, z, yaw] of [[1.7, -8.6, 0], [-8.6, -10.4, -0.8], [-6.4, 1.6, 0.4], [6.6, 4.4, 2.6], [1.6, 8.6, 2.2]] as const) {
      const lit = stand('paper-lantern', [x, 0, z], yaw);
      const out = buildModel('paper-lantern', { params: { lit: 0 } });
      out.object.position.copy(lit.object.position);
      out.object.rotation.copy(lit.object.rotation);
      ctx.scene.add(out.object);
      lit.object.updateMatrixWorld(true);
      const { at, ...glow } = lit.light!;
      lanterns.push({ lit, out, light: kit.light({ ...glow, position: lit.object.localToWorld(new Vector3(...at)), intensity: 0 }) });
    }

    let sky: PaintedSky | null = null;
    let land = LANDS[0]!.land;
    let clouds = 0.35;
    const paint = (): void => {
      sky?.dispose();
      sky = paintSky(e, { land, clouds, seed: 3 });
    };
    paint();

    /** A phone held upright: no room beside the hero, so the words go over them. */
    const upright = (): boolean => ctx.hud.width < ctx.hud.height;
    let shot = 0; // seconds left of the staged picture
    const back = (): void => {
      if (shot <= 0) return;
      shot = 0;
      e.setCamera(VIEW, { syncUrl: false });
    };
    const shoot = (): void => {
      const hero = room.hero;
      if (!hero) return;
      const found = findShot(ctx.scene, hero.model, { side: upright() ? 'center' : 'right', fill: upright() ? 0.3 : 0.42, pitch: [3, 14], yaw: (hero.hero?.facing ?? 0) + 0.45, // their face, from a little aside
        aspect: ctx.hud.width / ctx.hud.height, within: new Box3(new Vector3(-SIDE + 0.6, 0.3, -SIDE + 0.6), new Vector3(SIDE - 0.6, 6, SIDE - 0.6)) });
      e.setCamera(found.camera, { syncUrl: false });
      shot = 5;
    };

    SKY_MOODS.forEach((m, i) => kit.pad([-6 + i * 2.4, 0, -1.6], { label: m.toUpperCase(), color: 'sand', group: 'mood', initial: m === 'golden', note: `engine.setMood('${m}', { seconds: 2 }): the sky's colours are the light's, so it eases along.`, apply: () => e.setMood(m, { seconds: 2 }) }));
    LANDS.forEach((l, i) => kit.pad([-3.6 + i * 2.4, 0, -4.6], { label: l.label, color: 'sky', group: 'land', initial: i === 0, note: l.note, apply: () => ((land = l.land), paint()) }));
    kit.pad([3.2, 0, 2], { label: 'SHOOT', color: 'orange', note: 'findShot(scene, hero, { side: \'right\' }): the whole hero, nothing in front, the left of the picture free for words. Move to go on.', apply: shoot });

    const knobs: Knob[] = [
      { id: 'clouds', label: 'Clouds', min: 0, max: 1, step: 0.05, get: () => clouds, set: (v) => ((clouds = v), sky?.set({ clouds })), initial: 0.35 },
      { id: 'moon', label: 'Moon\'s phase', min: 0, max: 1, step: 0.05, get: () => phase, set: (v) => ((phase = v), sky?.set({ phase })), initial: 0.35 },
    ];
    let phase = 0.35;
    const gate = new Vector3(0, 2.4, SIDE);
    return {
      knobs,
      update(dt) {
        const dark = sky?.colors.dark ?? 0;
        for (const l of lanterns) {
          const on = dark > 0.25;
          l.lit.object.visible = on;
          l.out.object.visible = !on;
          l.light.update({ intensity: 1.5 * dark });
        }
        if (shot > 0) {
          shot -= dt;
          if (shot <= 0 || (shot < 4.4 && (Math.abs(ctx.input.moveAxis().x) > 0.3 || Math.abs(ctx.input.moveAxis().y) > 0.3))) {
            shot = Math.max(shot, 0.001);
            back();
          }
        }
      },
      cinematic: () => shot > 0,
      draw() {
        const { hud } = ctx;
        if (shot > 0) {
          const tall = upright();
          const scale = tall ? 2 : 3;
          const x = tall ? Math.round((hud.width - hud.measure('YOUR GAME', scale).width) / 2) : 20;
          const y = Math.round(hud.height * (tall ? 0.14 : 0.3));
          hud.text(x, y, 'YOUR GAME', { scale, color: 'sand' });
          hud.text(x + 1, y + 8 * scale + 4, 'A TITLE, STAGED', { color: 'mist' });
        } else hud.marker(gate, 'GATE', { color: 'sand', rise: 2, margin: { left: 12, right: 12, top: room.hudTop(hud.width) + 8, bottom: hud.height - room.hudFloor(0, hud.width) + 8 } });
      },
      status: () => `mood ${e.mood ?? 'none'}, ${land.join(' + ') || 'open'}, dark ${(sky?.colors.dark ?? 0).toFixed(2)}${shot > 0 ? ', shot' : ''}`,
      api: { sky: () => sky?.colors ?? null, shoot },
    };
  },
};
