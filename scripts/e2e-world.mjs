/* global window, requestAnimationFrame */
// e2e suite "world": Engine World (src/world, ?game=world), the engine's tech demo, in the browser:
// what only a page can show, driven frame-exactly through window.__WORLD__ and Engine.step():
//
//   pictures     the Atrium and every room render (a frame with content), mirrored sprites draw,
//                the gallery's and the workshop's exhibits are drawn (hiding them changes the
//                frame), a flat tile hides the plinth, a mosaic covers the frame and reveals it,
//                a flock that moved since its shaders compiled is drawn where it is at once
//   GPU          every room's shaders are WGSL by the letter; the swarm's compute shader and the views'
//                render targets, read back (and shown the right way up); what a room and its rebuild
//                pads made (crates, instanced plants, a swarm's storage) is given back
//   page         a pointer event on the canvas lands where aimed, the sandbox saves (its own key) to the
//                browser's storage, no engine hotkeys without ?debug=1, live play at the
//                browser's pace (requestAnimationFrame) records and replays, also in a fresh page
//
// The gameplay (doors, feel, panels, every wing's rooms, replays, save-states, leaks) is checked
// headless: src/world/*.headless.test.ts and src/world/rooms/*.headless.test.ts.
//
// Frames land in .scratch/e2e/world-*.png. Self-contained: e2e.mjs passes its helpers in.

/**
 * A small game for the replay checks, defined in the page as `window.__replayProbe()`: a box
 * on a floor, pushed by keys, hopping from a tween's promise a tenth of a second after Space,
 * and lifted by data the page sends (`ctx.input.send({ lift })`). It has save-states: its
 * counters and its box's handle (the engine keeps the box itself, in the physics world).
 */
function defineProbe() {
  window.__replayProbe = () => {
    const Vec = window.__PIXEL_ENGINE__.scene.position.constructor;
    return {
      name: 'replay-probe',
      target: new Vec(0, 0.5, 0),
      kicks: 0,
      lifts: 0,
      setup(ctx) {
        ctx.physics.addStaticBox({ position: [0, -0.5, 0], halfExtents: [8, 0.5, 8] });
        this.box = ctx.physics.addDynamicBox({ position: [0, 0.5, 0], halfExtents: [0.3, 0.3, 0.3] });
      },
      fixedUpdate(ctx) {
        const i = ctx.input;
        if (i.consumePress('Space')) ctx.tweens.call(0.1, () => {}).done.then(() => (this.box.applyImpulse({ x: 0, y: 2, z: 0 }, true), this.kicks++));
        if (i.consumePress('KeyJ')) this.box.applyImpulse({ x: ctx.random.range(-1, 1), y: 1, z: ctx.random.range(-1, 1) }, true);
        if (i.isDown('KeyD')) this.box.applyImpulse({ x: 0.04, y: 0, z: 0 }, true);
        if (i.isDown('KeyA')) this.box.applyImpulse({ x: -0.04, y: 0, z: 0 }, true);
      },
      update(ctx) {
        for (const c of ctx.input.commands) {
          if (!c || typeof c.lift !== 'number') continue;
          this.box.applyImpulse({ x: 0, y: c.lift, z: 0 }, true);
          this.lifts++;
        }
      },
      cameraTarget() {
        return this.target;
      },
      status() {
        return `kicks ${this.kicks} lifts ${this.lifts}`;
      },
      fingerprint() {
        return `${this.kicks} ${this.lifts}`;
      },
      snapshot() {
        return { kicks: this.kicks, lifts: this.lifts, box: this.box.handle };
      },
      restore(ctx, s) {
        this.kicks = s.kicks;
        this.lifts = s.lifts;
        this.box = ctx.physics.world.getRigidBody(s.box);
      },
    };
  };
}

/**
 * @param {object} h helpers from e2e.mjs: { exe, scenario, openPage, ready, check, capture, checkClean, colorCount, meanDiff, strictWgsl }
 */
export async function runWorld(h) {
  const { exe, scenario: s, openPage, ready, check, capture, checkClean, colorCount, meanDiff, strictWgsl } = h;
  const tag = s.name;
  console.log(`\n▶ world (${s.backend})`);
  let ctx;
  try {
    ctx = await openPage(exe, s, 'game=world&debug=0');
    const { page, logs } = ctx;
    // openPage waited for window.__PIXEL_READY__: __WORLD__ is set by then
    const first = await page.evaluate(() => ({ room: window.__WORLD__?.state().room, hotkeys: Object.values(window.__PIXEL_ENGINE__.debugKeys).flat().length }));
    check(first.room === 'atrium', `window.__WORLD__ is up once the engine is ready, in the Atrium (${first.room})`);
    check(first.hotkeys === 0, `no engine hotkeys without ?debug=1 (${first.hotkeys})`);
    const W = (fn, arg) => page.evaluate(fn, arg);
    const rooms = await W(() => window.__WORLD__.rooms());
    await W(() => window.__PIXEL_ENGINE__.step(30));
    const atriumShot = await capture(page, `world-${tag}-atrium.png`);
    check(colorCount(atriumShot) > 30, `the Atrium renders (${colorCount(atriumShot)} colours)`);

    // ------------------------------------------------------------- every room renders
    const bad = [];
    const loose = [];
    for (const r of rooms) {
      const room = await W(async (id) => {
        const w = window.__WORLD__;
        const e = window.__PIXEL_ENGINE__;
        await w.goto(id, { instant: true });
        e.step(20);
        const pads = w.state().pads;
        if (pads.length) w.pad(pads[0].label);
        e.step(10);
        return w.state().room;
      }, r.id);
      const colours = colorCount(await capture(page, `world-${tag}-${r.id}.png`));
      if (room !== r.id || colours < 12) bad.push(`${r.id}: room ${room}, ${colours} colours`);
      const wgsl = await strictWgsl(page);
      if (!wgsl.shaders || wgsl.bad.length) loose.push(`${r.id}: ${wgsl.bad.join('; ') || 'no shaders'}`);
    }
    check(bad.length === 0, `every room renders${bad.length ? ':\n    ' + bad.join('\n    ') : ` (${rooms.length})`}`);
    check(loose.length === 0, `its shaders are WGSL by the letter, no rule of it switched off${loose.length ? ':\n    ' + loose.join('\n    ') : ''}`);

    // ------------------------------------------------------------- sprites: mirrored ones draw
    const sprites = await W(async () => {
      const w = window.__WORLD__;
      const e = window.__PIXEL_ENGINE__;
      await w.goto('sprites', { instant: true });
      e.step(10);
      // mirrored sprites draw as many pixels as unmirrored ones (the sky-blue critters' bodies)
      const blue = async () => {
        e.step(2);
        const f = await e.renderer.capture();
        let n = 0;
        for (let i = 0; i < f.pixels.length; i += 4) if (Math.abs(f.pixels[i] - 0x41) + Math.abs(f.pixels[i + 1] - 0xa6) + Math.abs(f.pixels[i + 2] - 0xf6) < 40) n++;
        return n;
      };
      w.room.flip(false);
      const facing = await blue();
      w.room.flip(true);
      const mirrored = await blue();
      w.room.flip(undefined);
      w.pad('300 CRITTERS');
      e.step(5);
      return { facing, mirrored };
    });
    check(sprites.facing > 30 && sprites.mirrored > sprites.facing * 0.6, `mirrored sprites draw (${sprites.mirrored} px against ${sprites.facing} facing right)`);
    await capture(page, `world-${tag}-crowd.png`);

    // ------------------------------------------------------------- weather: settled snow is lit, rain leans with the wind
    const sky = await W(async () => {
      const w = window.__WORLD__;
      const e = window.__PIXEL_ENGINE__;
      await w.goto('weather', { instant: true });
      w.knob('wind', 8);
      const pixels = async () => {
        const f = await e.renderer.capture();
        const s = e.renderer.framing.scale;
        const at = (x, y) => ((y * s + 1) * f.width + x * s + 1) * 4;
        return { w: Math.floor(f.width / s), h: Math.floor(f.height / s), at, px: f.pixels };
      };
      const white = async (hour) => {
        w.room.time(hour);
        w.room.settle(0.85);
        e.step(2);
        const f = await pixels();
        let n = 0;
        for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) if (Math.min(f.px[f.at(x, y)], f.px[f.at(x, y) + 1], f.px[f.at(x, y) + 2]) > 200) n++;
        return n / (f.w * f.h);
      };
      const noon = await white(12);
      const night = await white(22.5);
      // the rain's own pixels: what changes when it isn't drawn; does each go on in the column under it, or beside it?
      w.room.time(12);
      w.room.settle(0);
      w.room.weather('storm');
      e.step(30);
      let rain = null;
      e.scene.traverse((o) => void (o.kind === 'rain' && (rain = o)));
      const wet = await pixels();
      rain.visible = false;
      const dry = await pixels();
      rain.visible = true;
      const drop = (x, y) => [0, 1, 2].some((c) => Math.abs(wet.px[wet.at(x, y) + c] - dry.px[dry.at(x, y) + c]) > 12);
      let down = 0;
      let aside = 0;
      for (let y = 0; y < wet.h - 1; y++)
        for (let x = 1; x < wet.w - 1; x++) {
          if (!drop(x, y)) continue;
          if (drop(x, y + 1)) down++;
          else if (drop(x - 1, y + 1) || drop(x + 1, y + 1)) aside++;
        }
      return { noon, night, down, aside };
    });
    check(sky.noon > 0.15 && sky.night < 0.01, `settled snow is as bright as the hour (${(sky.noon * 100).toFixed(1)}% of the picture white at noon, ${(sky.night * 100).toFixed(1)}% at night)`);
    check(sky.aside > sky.down * 0.3 && sky.aside > 200, `rain leans with a gale (${sky.aside} steps aside in its streaks against ${sky.down} straight down)`);
    await capture(page, `world-${tag}-storm.png`);

    // ------------------------------------------------------------- grounding: shadows start at a wall's foot, contacts darken
    const ground = await W(async () => {
      const w = window.__WORLD__;
      const e = window.__PIXEL_ENGINE__;
      await w.goto('feel', { instant: true });
      const V = e.camera.focus.constructor;
      const contact = (v) => {
        const look = e.look;
        for (const l of [look.actors, look.environment]) l.pixel.contact = v;
        e.setLook(look);
      };
      const shot = async () => {
        const f = await e.renderer.capture();
        const s = e.renderer.framing.scale;
        const width = Math.floor(f.width / s);
        const height = Math.floor(f.height / s);
        const light = (x, y) => {
          const i = ((y * s + 1) * f.width + x * s + 1) * 4;
          return f.pixels[i] * 0.3 + f.pixels[i + 1] * 0.59 + f.pixels[i + 2] * 0.11;
        };
        return { width, height, light };
      };
      contact(0);
      const lit = {};
      for (const q of ['low', 'medium', 'high']) {
        e.useQuality(q);
        e.step(3);
        const p = await shot();
        const cam = e.camera.camera;
        let bright = 0;
        let n = 0;
        // along the foot of the west wall, which shades the floor before it: is any of it brighter than the shade 3 rows down?
        for (let z = -8; z < 6; z += 0.05) {
          const v = new V(-11, 0, z).project(cam);
          const x = Math.floor(((v.x + 1) / 2) * p.width);
          const y = Math.floor(((1 - v.y) / 2) * p.height);
          if (x < 1 || y < 1 || x >= p.width - 1 || y >= p.height - 3) continue;
          n++;
          if (Math.max(p.light(x, y), p.light(x, y + 1), p.light(x + 1, y), p.light(x, y - 1)) > p.light(x + 1, y + 3) + 25) bright++;
        }
        lit[q] = n ? (bright / n) * 100 : 100;
      }
      e.useQuality(e.qualityOption);
      e.step(3);
      const plain = await shot();
      contact(1);
      e.renderer.render();
      const shaded = await shot();
      contact(0.4);
      let darker = 0;
      let lighter = 0;
      for (let y = 0; y < plain.height; y++)
        for (let x = 0; x < plain.width; x++) {
          const d = shaded.light(x, y) - plain.light(x, y);
          if (d < -4) darker++;
          else if (d > 4) lighter++;
        }
      // the side of each of the village's roofs that a low sun only grazes: how much of it is darker than the rest
      await w.goto('consoles', { instant: true });
      e.game.visitor.teleport([1, 0, -2], Math.PI); // the three roofs in view
      e.step(60);
      const striped = {};
      for (const q of ['medium', 'high'])
        for (const [name, sun] of [['evening', [-0.85, 0.55, 0.35]], ['winter', [-0.7, 0.55, 0.45]]]) {
          e.useQuality(q);
          e.setSunDirection(sun);
          e.step(3);
          const p = await shot();
          const cam = e.camera.camera;
          striped[`${q} ${name}`] = Math.max(
            // (where src/world/kit/diorama.ts puts its houses: x, z, width, height)
            ...[[-4.5, -7.2, 3, 2], [0.2, -7.6, 3.6, 2.6], [4.6, -7, 2.6, 1.8]].map(([x, z, width, height]) => {
              const half = width * 0.78 * Math.SQRT1_2;
              const face = [];
              for (let up = 0.08; up < 0.92; up += 0.03)
                for (let across = -0.85; across <= 0.85; across += 0.05) {
                  const v = new V(x + half * (1 - up), 0.2 + height + 1.4 * up, z + half * (1 - up) * across).project(cam);
                  const px = Math.floor(((v.x + 1) / 2) * p.width);
                  const py = Math.floor(((1 - v.y) / 2) * p.height);
                  if (px > 0 && py > 0 && px < p.width && py < p.height) face.push(p.light(px, py));
                }
              const lightest = face.sort((a, b) => a - b)[Math.floor(face.length * 0.95)] ?? 0;
              return face.length > 200 ? (face.filter((l) => l < lightest - 12).length / face.length) * 100 : 100; // (100: out of view)
            }),
          );
        }
      e.useQuality(e.qualityOption);
      return { lit, darker: (darker / (plain.width * plain.height)) * 100, lighter, striped };
    });
    check(Object.values(ground.striped).every((v) => v < 10), `no stripes on a roof under a low sun (${Object.entries(ground.striped).map(([k, v]) => `${k} ${v.toFixed(0)}%`).join(', ')} of a side darker than the rest)`);
    check(Object.values(ground.lit).every((v) => v < 8), `shadows start at the wall's foot (lit there: ${Object.entries(ground.lit).map(([q, v]) => `${q} ${v.toFixed(0)}%`).join(', ')})`);
    check(ground.darker > 0.1 && ground.darker < 4 && ground.lighter === 0, `contact darkens the ground at the foot of things and nothing else (${ground.darker.toFixed(2)}% of the picture darker, ${ground.lighter} pixels lighter)`);

    // ------------------------------------------------------------- grass parts for what is in it, not for what is over it
    const blades = await W(async () => {
      const e = window.__PIXEL_ENGINE__;
      await window.__WORLD__.goto('foliage', { instant: true });
      e.step(5);
      const fields = [];
      e.scene.traverse((o) => void (o.blades && fields.push(o)));
      const f = e.camera.focus;
      const shot = async (at) => {
        for (const g of fields) for (let i = 0; i < 4; i++) g.push(i, i === 0 ? at : null, 1.6);
        return (await e.renderer.capture()).pixels;
      };
      const still = await shot(null);
      const share = (px) => {
        let n = 0;
        for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - still[i]) + Math.abs(px[i + 1] - still[i + 1]) + Math.abs(px[i + 2] - still[i + 2]) > 12) n++;
        return (n / (px.length / 4)) * 100;
      };
      const spot = { x: f.x, y: 0, z: f.z - 5 };
      return { fields: fields.length, on: share(await shot(spot)), over: share(await shot({ ...spot, y: 2.6 })) };
    });
    check(blades.fields >= 2 && blades.on > 0.3 && blades.over === 0, `grass parts around feet on the ground (${blades.on.toFixed(2)}% of the picture changes), not under a jump (${blades.over.toFixed(2)}%)`);

    // ------------------------------------------------------------- instances: where they are, from the first picture
    await W(async () => {
      await window.__WORLD__.goto('flocks', { instant: true });
      window.__PIXEL_ENGINE__.step(100);
    });
    const flock0 = await capture(page, `world-${tag}-flocks-first.png`);
    await W(() => window.__PIXEL_ENGINE__.step(1));
    const flock1 = await capture(page, `world-${tag}-flocks-next.png`);
    check(meanDiff(flock0, flock1) < 1.5, `180 instanced animals are drawn where they are in the first picture (the next step changes it by ${meanDiff(flock0, flock1).toFixed(2)})`);

    // ------------------------------------------------------------- what a room drew goes with it
    const kept = await W(async () => {
      const w = window.__WORLD__;
      const e = window.__PIXEL_ENGINE__;
      /** What the GPU holds once a few frames are drawn (not the kept shaders, which fill up to their limit). */
      const held = async () => {
        for (let i = 0; i < 2; i++) {
          e.step(2);
          await e.renderer.capture();
        }
        const { renderObjects, uniformBuffers, buffers, geometries, textures, renderTargets } = e.state().memory;
        return { renderObjects, uniformBuffers, buffers, geometries, textures, renderTargets };
      };
      const grown = (a, b) => Object.keys(a).filter((k) => a[k] !== b[k]).map((k) => `${k} ${a[k]} → ${b[k]}`).join(', ');
      const out = [];
      for (const [room, pad] of [['bodies', 'REBUILD'], ['plants', 'GROW'], ['swarm', null]]) {
        const back = [];
        for (let visit = 0; visit < 3; visit++) {
          await w.goto(room, { instant: true });
          const press = async () => {
            if (pad) w.pad(pad);
            e.step(200); // a plant grows its last leaf in 3 s
            return held();
          };
          const once = await press();
          await press();
          const thrice = await press();
          if (grown(once, thrice)) out.push(`${room}: ${pad} again and again: ${grown(once, thrice)}`);
          await w.goto('atrium', { instant: true });
          back.push(await held());
        }
        if (grown(back[1], back[2])) out.push(`${room}: back in the Atrium: ${grown(back[1], back[2])}`);
      }
      return out;
    });
    check(kept.length === 0, `a room gives back what it drew, and its pads what they replace${kept.length ? ':\n    ' + kept.join('\n    ') : ' (crates, instanced plants, the GPU swarm)'}`);

    // ------------------------------------------------------------- sandbox: the canvas's pointer, the browser's storage
    const sandbox = await W(async () => {
      const w = window.__WORLD__;
      const e = window.__PIXEL_ENGINE__;
      await w.goto('sandbox', { instant: true });
      e.step(60);
      const V = e.camera.camera.position.constructor;
      const top = new V(4, 3.6, -4).project(e.camera.camera);
      // the pointer's device coordinates come from a real event on the canvas
      const canvas = e.renderer.renderer.domElement;
      const rect = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new window.PointerEvent('pointermove', { clientX: rect.left + ((top.x + 1) / 2) * rect.width, clientY: rect.top + ((1 - top.y) / 2) * rect.height, bubbles: true }));
      const mapped = Math.hypot(e.input.pointer.x - top.x, e.input.pointer.y - top.y);
      const saved = w.room.save();
      const before = JSON.stringify(w.room.layout());
      // under Engine World's own key (52in1's games share one origin), never the shared one
      const keys = { own: !!localStorage.getItem('pixel-engine:sandbox:world'), shared: localStorage.getItem('pixel-engine:sandbox') };
      w.room.clear();
      const loaded = w.room.restore();
      const same = JSON.stringify(w.room.layout()) === before;
      // a layout saved before under the shared key still loads while none is saved under its own
      localStorage.setItem('pixel-engine:sandbox', localStorage.getItem('pixel-engine:sandbox:world'));
      localStorage.removeItem('pixel-engine:sandbox:world');
      w.room.clear();
      const old = w.room.restore() && JSON.stringify(w.room.layout()) === before;
      localStorage.removeItem('pixel-engine:sandbox');
      return { mapped, saved, loaded, same, keys, old, count: w.room.count() };
    });
    check(sandbox.mapped < 1e-3, `a pointer event on the canvas lands where it was aimed (off by ${sandbox.mapped.toExponential(1)})`);
    check(
      sandbox.saved && sandbox.loaded && sandbox.same && sandbox.keys.own && sandbox.keys.shared === null && sandbox.old,
      `a sandbox layout saves to the browser's storage under the World's own key (pixel-engine:sandbox:world; the shared key ${sandbox.keys.shared}) and loads back the same (${sandbox.count} props); one saved under the old shared key still loads (${sandbox.old})`,
    );

    // ------------------------------------------------------------- live play at the browser's pace
    // frames at the browser's own pace, a pause, and a game acting in a promise callback (a
    // tween's `done`), recorded in real time, then replayed
    await page.evaluate(defineProbe);
    await page.addInitScript(defineProbe); // the same game after a reload, below
    const realtime = await W(async () => {
      const e = window.__PIXEL_ENGINE__;
      const probe = window.__replayProbe;
      const frames = (n) =>
        new Promise((done) => {
          let k = 0;
          const next = () => (++k >= n ? done() : requestAnimationFrame(next));
          requestAnimationFrame(next);
        });
      const tap = (code) => (e.input.setKey(code, true), e.input.setKey(code, false));
      await e.loadGame(probe());
      tap('KeyJ'); // pressed before the first frame: it queues at the level's start
      e.manual = false;
      e.input.setKey('KeyD', true);
      e.input.send({ lift: 1 });
      await frames(10);
      tap('Space');
      await frames(20);
      e.input.setKey('KeyD', false);
      tap('KeyJ');
      await frames(10);
      e.paused = true;
      e.input.setKey('KeyA', true);
      e.input.send({ lift: 1.5 }); // sent while paused: it arrives once, at the first frame that runs
      await frames(5);
      e.paused = false;
      await frames(15);
      e.input.setKey('KeyA', false);
      tap('Space');
      await frames(30);
      e.manual = true;
      const rec = JSON.parse(JSON.stringify(e.recording()));
      const run = { print: e.fingerprint(), status: e.game.status(e.context) };
      await e.replay(rec, () => e.loadGame(probe()));
      const again = { print: e.fingerprint(), status: e.game.status(e.context) };
      const dts = rec.frames.map((f) => f.dt);
      return { rec, run, again, frames: rec.frames.length, sync: rec.frames.filter((f) => f.sync).length, dt: [Math.min(...dts), Math.max(...dts)], errors: e.state().errors };
    });
    await W(() => window.__WORLD__.goto('sandbox', { instant: true }));
    check(
      realtime.run.status === 'kicks 2 lifts 2' && realtime.frames >= 80 && realtime.rec.frames.filter((f) => f.commands).length === 2 && realtime.sync === 0 && realtime.errors.length === 0,
      `live play records at the browser's pace (${realtime.frames} frames, dt ${realtime.dt.map((d) => d.toFixed(3)).join(' to ')} s, a pause, data from the page on ${realtime.rec.frames.filter((f) => f.commands).length} frames; ${realtime.run.status})`,
    );
    check(
      realtime.again.print === realtime.run.print && realtime.again.status === realtime.run.status,
      `live play replays to the same state, its promise callbacks on the same frames (${realtime.run.print} vs ${realtime.again.print})`,
    );

    // ------------------------------------------------------------- rendering lab: the GPU, read back
    const gfx = await W(async () => {
      const w = window.__WORLD__;
      const e = window.__PIXEL_ENGINE__;
      const out = {};
      // GPU swarm: a compute shader places and moves every particle; read back from the GPU
      await w.goto('swarm', { instant: true }); // the second visit: the first swarm was freed on the way out
      e.step(30);
      const cover = await w.room.coverage();
      const placed = await w.room.sample();
      w.room.follow(true);
      e.step(240);
      const followed = await w.room.sample();
      const steps = w.room.steps();
      // made again with the same options (the count knob back where it was): placed again, spread out
      w.room.follow(false);
      w.room.size(1);
      e.step(30);
      const remade = await w.room.coverage();
      out.swarm = { cover, placed, followed, steps, remade, spread: (await w.room.sample()).spread };
      // mirrors and monitors: two camera feeds and a mirror, rendered before the frame
      await w.goto('views', { instant: true });
      e.step(10);
      const shot = await e.renderer.capture();
      const feeds = [await w.room.feed(0), await w.room.feed(1)];
      // the floor they look down on is at the bottom of their screens (3 m x 1.69 m at x = 3.2 and 6.6, on the
      // north wall), the dark wall behind it at the top: how light the two thirds are in the frame
      const cam = e.renderer.activeCamera;
      const light = (x, from, to) => {
        let sum = 0;
        for (let i = 0; i < 400; i++) {
          const v = cam.position.clone().set(x - 1.3 + 2.6 * ((i % 20) / 19), from + (to - from) * (Math.floor(i / 20) / 19), -6.9).project(cam);
          const at = Math.floor((v.x * 0.5 + 0.5) * shot.width) + Math.floor((0.5 - v.y * 0.5) * shot.height) * shot.width;
          sum += shot.pixels[at * 4] + shot.pixels[at * 4 + 1];
        }
        return sum / 400;
      };
      const upright = [3.2, 6.6].map((x) => [light(x, 2.25, 2.75), light(x, 1.25, 1.75)]);
      w.room.stand(-3.5, -5.6); // in front of the glass
      e.step(20);
      // the same moment drawn three times (a capture renders without advancing time): the
      // reflection is stable, and hiding the hero changes it, so the hero is in the mirror
      await e.renderer.capture();
      const near = await w.room.reflection();
      await e.renderer.capture();
      const again = await w.room.reflection();
      e.game.visitor.model.visible = false;
      await e.renderer.capture();
      const hidden = await w.room.reflection();
      e.game.visitor.model.visible = true;
      out.views = { feeds, upright, near, again, hidden, renders: w.room.renders(), mirror: w.room.mirrorRenders() };
      out.errors = e.state().errors;
      return out;
    });
    const sw = gfx.swarm;
    check(sw.cover.pixels > 300 && sw.remade.pixels > 300, `GPU swarm: it covers ${sw.cover.pixels} pixels of the frame, and ${sw.remade.pixels} when made again with the same options (a swarm never placed is one spot)`);
    check(sw.placed.finite === sw.placed.n && sw.placed.placed === sw.placed.n && sw.placed.y > 0.3 && sw.placed.n >= 8192 && sw.placed.spread > 1 && sw.spread > 1, `GPU swarm: a compute shader placed all ${sw.placed.n} particles (read back from the GPU, ${sw.steps} dispatches, mean height ${sw.placed.y.toFixed(2)} m, spread ${sw.placed.spread.toFixed(2)} m, ${sw.spread.toFixed(2)} m remade)`);
    check(sw.followed.finite === sw.followed.n && sw.followed.z > sw.placed.z + 1 && sw.followed.dist < 6, `FOLLOW: the swarm moves toward the hero (mean z ${sw.placed.z.toFixed(2)} → ${sw.followed.z.toFixed(2)}) and holds together (${sw.followed.dist.toFixed(2)} m from them on average)`);
    check(gfx.views.feeds.every((f) => f.colours > 8) && gfx.views.renders.every((n) => n > 0), `monitors: two cameras render the room to textures (${gfx.views.feeds.map((f) => `${f.w}x${f.h}, ${f.colours} colours`).join('; ')})`);
    check(gfx.views.upright.every(([top, bottom]) => bottom > top * 1.3), `a monitor shows its floor at the bottom (how light top and bottom are: ${gfx.views.upright.map((u) => u.map(Math.round).join(' and ')).join('; ')})`);
    check(gfx.views.near.colours > 8 && gfx.views.mirror > 0 && gfx.views.again.hash === gfx.views.near.hash && gfx.views.hidden.hash !== gfx.views.near.hash, `the mirror reflects the room (${gfx.views.near.colours} colours) and the hero standing at it (hiding the hero changes the reflection; the same frame again does not)`);
    check(gfx.errors.length === 0, `the rendering lab runs without errors${gfx.errors.length ? ': ' + gfx.errors.join('; ') : ''}`);

    // ------------------------------------------------------------- asset gallery: the exhibit is drawn
    const gal = await W(async () => {
      const w = window.__WORLD__;
      const e = window.__PIXEL_ENGINE__;
      // pixels that differ between two frames: what the exhibit covers
      const changed = (a, b) => {
        let n = 0;
        for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
        return n;
      };
      await w.goto('gallery', { instant: true });
      e.step(20);
      const r = w.room;
      const out = {};
      r.spin(false);
      r.show('barrel');
      e.step(30);
      const shown = (await e.renderer.capture()).pixels.slice();
      r.hide(true);
      e.step(2);
      out.barrel = changed(shown, (await e.renderer.capture()).pixels);
      r.hide(false);
      r.show('well');
      e.step(30);
      const well = (await e.renderer.capture()).pixels.slice();
      r.hide(true);
      e.step(2);
      out.well = changed(well, (await e.renderer.capture()).pixels);
      r.hide(false);
      // an asset from each imported pack is drawn too (a model, then a tile), when there are packs
      out.packDrawn = [];
      for (const id of r.shelves().filter((x) => x.title.startsWith('PACK')).map((x) => x.id)) {
        r.shelf(id);
        e.step(30);
        const a = (await e.renderer.capture()).pixels.slice();
        r.hide(true);
        e.step(2);
        out.packDrawn.push({ id: r.current().id, pixels: changed(a, (await e.renderer.capture()).pixels) });
        r.hide(false);
      }
      // a flat ground tile stands clear of the plinth: at its centre (a box well inside the tile, a
      // diamond at this angle), hiding it changes every pixel; where it shares the plinth's depth,
      // the plinth shows through in a pattern that flickers
      out.flat = null;
      if (r.show('kenney-nature/ground-grass')) {
        e.step(30);
        const shown = await e.renderer.capture();
        const a = shown.pixels.slice();
        r.hide(true);
        e.step(2);
        const b = (await e.renderer.capture()).pixels;
        r.hide(false);
        const half = Math.round(shown.height / 24);
        let n = 0;
        let through = 0;
        for (let y = shown.height / 2 - half; y < shown.height / 2 + half; y++) {
          for (let x = shown.width / 2 - half; x < shown.width / 2 + half; x++) {
            const i = (Math.round(y) * shown.width + Math.round(x)) * 4;
            n++;
            if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]) through++;
          }
        }
        out.flat = { through, n };
      }
      out.errors = e.state().errors;
      return out;
    });
    check(gal.barrel > 500 && gal.well > 500, `asset gallery: the exhibit is drawn (hiding it changes ${gal.barrel} pixels for the barrel, ${gal.well} for the well)`);
    check(gal.packDrawn.every((p) => p.pixels > 300), `asset gallery: every pack's first asset is drawn (${gal.packDrawn.map((p) => `${p.id} ${p.pixels} px`).join(', ') || 'no packs'})`);
    check(gal.flat !== null && gal.flat.through === 0, `asset gallery: a flat ground tile hides the plinth under it (${gal.flat ? `${gal.flat.through} of ${gal.flat.n} pixels at its centre show the plinth through it` : 'kenney-nature/ground-grass is not in the gallery'})`);
    check(gal.errors.length === 0, `the asset gallery runs without errors${gal.errors.length ? ': ' + gal.errors.join('; ') : ''}`);
    await capture(page, `world-${tag}-gallery.png`);

    await checkWorkshop({ W, check, capture, page, tag });

    // ------------------------------------------------------------- transitions room: a mosaic
    await W(async () => {
      const w = window.__WORLD__;
      const e = window.__PIXEL_ENGINE__;
      await w.goto('transitions', { instant: true });
      e.step(10);
      void e.screen.cover('mosaic', { duration: 0.2 });
      e.step(20);
    });
    const covered = await capture(page, `world-${tag}-mosaic.png`);
    check(colorCount(covered) <= 3, `a mosaic covers the frame (${colorCount(covered)} colours)`);
    await W(async () => {
      const e = window.__PIXEL_ENGINE__;
      void e.screen.reveal('mosaic', { duration: 0.2 });
      e.step(20);
    });
    const revealed = await capture(page, `world-${tag}-revealed.png`);
    check(colorCount(revealed) > 20, `and reveals it again (${colorCount(revealed)} colours)`);

    const st = await W(() => window.__PIXEL_ENGINE__.state());
    check(st.errors.length === 0, `no game errors${st.errors.length ? ': ' + st.errors.join('; ') : ''}`);
    checkClean(st, logs);

    // ------------------------------------------------------------- a recording is a file
    // the live play recorded above, replayed in a fresh page (another engine, its clocks at 0)
    await page.reload();
    await ready(page);
    const fresh = await W(async (rec) => {
      const e = window.__PIXEL_ENGINE__;
      await e.replay(rec, () => e.loadGame(window.__replayProbe()));
      return { print: e.fingerprint(), status: e.game.status(e.context), errors: e.state().errors };
    }, realtime.rec);
    check(
      fresh.print === realtime.run.print && fresh.status === realtime.run.status && fresh.errors.length === 0,
      `live play saved as JSON replays the same in a fresh page (${realtime.run.print} vs ${fresh.print}; ${fresh.status})`,
    );
  } catch (e) {
    check(false, `world (${s.name}) crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
}

/**
 * The Asset Workshop (`workshop`) in pictures: each kind of asset goes down and is drawn (hiding it
 * changes the frame); then a floor to look at. Where each goes down, the picker, the pointer, undo
 * and clear are checked headless (src/world/rooms/assets.headless.test.ts). Exported so it can run
 * on its own against a page already open on Engine World.
 * @param {object} h { W: evaluate in the page, check, capture, page, tag }
 */
export async function checkWorkshop({ W, check, capture, page, tag }) {
  const k = await W(async () => {
    const w = window.__WORLD__;
    const e = window.__PIXEL_ENGINE__;
    const changed = (a, b) => {
      let n = 0;
      for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
      return n;
    };
    await w.goto('workshop', { instant: true });
    e.step(20);
    const r = w.room;
    r.preview(false); // frames then differ by what went down, not by the hovering preview
    // each kind is drawn: hiding it changes the frame
    const drawn = async (spawn) => {
      r.clear();
      const placed = spawn();
      e.step(10);
      const a = (await e.renderer.capture()).pixels.slice();
      r.hide(true);
      e.step(2);
      const px = changed(a, (await e.renderer.capture()).pixels);
      r.hide(false);
      return { id: placed?.id, px };
    };
    const pack = r.shelves().find((s) => s.title.startsWith('PACK') && !s.id.endsWith('/textures'));
    const kinds = {
      library: await drawn(() => r.spawn('barrel', [-2, 2])),
      pack: pack ? await drawn(() => (r.shelf(pack.id), r.spawn(undefined, [-2, 2]))) : null,
      tile: await drawn(() => r.spawn('floor-tiles', [-2, 2])),
      sprite: await drawn(() => r.spawn('coin-spin', [-2, 2])),
    };
    // a floor to look at: a tile, models from the library and a pack, a sprite
    r.clear();
    r.spawn('floor-tiles', [-2, 2]);
    r.spawn('campfire', [-2, 2]);
    r.spawn('barrel', [-0.5, 1]);
    r.spawn('kenney-nature/tree-oak', [-4.5, 0.5]);
    r.spawn('kenney-furniture/chair', [-0.8, 3]);
    r.spawn('coin-spin', [-3.5, 3]);
    e.step(20);
    return kinds;
  });
  check(k.library.px > 300, `asset workshop: a library model is drawn (${k.library.id}, ${k.library.px} px)`);
  check(k.pack !== null && k.pack.px > 300, `asset workshop: a pack's model is drawn (${k.pack ? `${k.pack.id}, ${k.pack.px} px` : 'no pack shelf'})`);
  check(k.tile.px > 300, `asset workshop: a tiling texture is drawn as a floor (${k.tile.id}, ${k.tile.px} px)`);
  check(k.sprite.px > 100, `asset workshop: a sprite is drawn (${k.sprite.id}, ${k.sprite.px} px)`);
  await capture(page, `world-${tag}-workshop-floor.png`);
}
