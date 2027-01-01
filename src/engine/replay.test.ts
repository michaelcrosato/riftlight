import { describe, expect, it } from 'vitest';
import { type GamepadLike, Input, type InputFrame, TWIN_SECONDS } from './input';
import { type Recording, recordingProblem } from './replay';

const target = () => new EventTarget() as unknown as Window;
const pad = (axes: number[], pressed: number[] = []): GamepadLike => ({ connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })) });

/** What game code could read from an input this frame (and what it consumes). */
const KEYS = ['KeyW', 'KeyD', 'Space', 'KeyJ', 'ShiftLeft', 'MouseLeft', 'MouseRight', 'PadA', 'PadLT'];
const read = (input: Input) => ({
  down: KEYS.filter((c) => input.isDown(c)),
  pressed: KEYS.filter((c) => input.wasPressed(c)),
  consumed: input.consumePress('Space'),
  clicked: input.consumePress('MouseRight'),
  commands: [...input.commands],
  buttonEvents: input.buttonEvents.map((e) => ({ ...e })),
  axis: input.moveAxis(),
  delta: { ...input.mouseDelta },
  wheel: input.wheel,
  pointer: { ...input.pointer },
  buttons: input.mouseButtons,
  gamepad: input.gamepadConnected,
  device: input.device,
  look: { ...input.lookAxis },
  triggers: { ...input.triggers },
});

describe('recording and replaying input', () => {
  it('a replayed input reads exactly like the live one, frame for frame', () => {
    const live = new Input(target());
    // a script of things a player does between frames: keys, a tap, a gamepad, the pointer, the wheel
    const between: ((i: Input) => void)[] = [
      (i) => i.setKey('KeyW', true),
      () => {},
      (i) => (i.setKey('Space', true), i.setKey('Space', false)), // a tap: pressed, never held at a frame
      (i) => i.setKey('KeyD', true),
      (i) => (i.addPointer(12, -3, 1), i.setPointer(0.25, -0.5, true)),
      (i) => i.setKey('KeyW', false),
      () => {},
      (i) => (i.setKey('KeyD', false), (i.analog.x = 0.6)),
      (i) => (i.analog.x = 0),
      (i) => (i.setButtons(3), i.send({ save: { gold: 3, at: undefined } })), // a chord (right while left is held), data from the page
      (i) => (i.setButtons(0), i.send('a'), i.send('b')),
      (i) => (i.setButtons(2), i.setButtons(0)), // a right click shorter than a frame: pressed, never held
      (i) => (i.pointer.touch = true), // a finger now
      (i) => i.noteTouch(), // a touch control: touch is the input used last
      () => {},
      (i) => i.setKey('KeyD', true), // a key held by a script: not the keyboard being used
    ];
    const pads: (GamepadLike | null)[][] = between.map((_, f) => (f === 6 ? [pad([0.9, 0, 0.5, 0], [0, 6])] : f === 7 ? [pad([0, -1, 0, 0], [6])] : []));
    const frames: InputFrame[] = [];
    const seen: ReturnType<typeof read>[] = [];
    const last = { held: '', pointer: '' };
    let now = 0;
    between.forEach((act, f) => {
      act(live);
      now += 1 / 60;
      live.beginFrame(now, 1 / 60, pads[f]);
      live.deliver();
      frames.push(live.snapshot(1 / 60, last));
      seen.push(read(live));
      live.endFrame();
    });

    const again = new Input(target());
    now = 0;
    const replayed = frames.map((f) => {
      again.playBefore(f);
      now += f.dt;
      again.beginFrame(now, f.dt, []);
      again.playAfter(f);
      const r = read(again);
      again.endFrame();
      return r;
    });
    expect(replayed).toEqual(seen);
    // what was recorded: changes only (held and the pointer when they change), nothing when idle
    expect(frames[1]).toEqual({ dt: 1 / 60 });
    expect(frames[2]!.pressed).toEqual(['Space']);
    expect(frames[6]!.held).toEqual(['KeyD', 'MouseLeft', 'PadA', 'PadLT']); // gamepad buttons as their Pad codes, the pointer held since frame 4
    // the device used last, recorded when it changes: the pad pressed on frame 6, a touch control on frame 13
    expect(frames.map((f) => f.device)).toEqual(['keyboard', undefined, undefined, undefined, undefined, undefined, 'pad', undefined, undefined, undefined, undefined, undefined, undefined, 'touch', undefined, undefined]);
    // the right stick (after its deadzone) and the triggers, while used
    expect([frames[6]!.look?.[0], frames[6]!.look?.[1], frames[6]!.trig, frames[7]!.look, frames[7]!.trig, frames[8]!.trig]).toEqual([(0.5 - 0.15) / 0.85, 0, [1, 0], undefined, [1, 0], undefined]);
    expect(frames[9]!.held).toEqual(['MouseLeft', 'MouseRight']);
    expect(frames[9]!.commands).toEqual([{ save: { gold: 3 } }]); // as JSON: what a replay will read
    expect(seen[10]!.commands).toEqual(['a', 'b']);
    expect([frames[11]!.pressed, frames[11]!.held, seen[11]!.clicked]).toEqual([['MouseRight'], undefined, true]);
    expect(frames[11]!.clicks).toEqual([['MouseRight', 1, 0.25, -0.5], ['MouseRight', 0, 0.25, -0.5]]); // pressed and let go, where the pointer was
    expect(seen[12]!.commands).toEqual([]); // delivered once
    expect([frames[12]!.touch, seen[12]!.pointer.touch]).toEqual([true, true]);
    // what the game does to a command it got changes neither the recording nor a replay of it
    (seen[9]!.commands[0] as { save: { gold: number } }).save.gold = 13;
    const twice = new Input(target());
    twice.playAfter(frames[9]!);
    (twice.commands[0] as { save: { gold: number } }).save.gold = 23;
    expect(frames[9]!.commands).toEqual([{ save: { gold: 3 } }]);
    expect(JSON.parse(JSON.stringify(frames))).toEqual(frames); // plain data
  });

  it('a gamepad press left waiting expires on the same frame live and replayed', () => {
    // pressed on frame 1, asked for on frame `ask`: near the end of the press window the answer
    // depends on exactly when the press was queued, so both must queue it at the same time
    const run = (ask: number) => {
      const live = new Input(target());
      const frames: InputFrame[] = [];
      const last = { held: '', pointer: '' };
      let now = 0;
      let liveAnswer = false;
      for (let f = 0; f <= ask; f++) {
        now += 1 / 60;
        live.beginFrame(now, 1 / 60, f === 1 ? [pad([0, 0, 0, 0], [0])] : []);
        frames.push(live.snapshot(1 / 60, last));
        if (f === ask) liveAnswer = live.consumePress('PadA');
        live.endFrame();
      }
      const again = new Input(target());
      now = 0;
      let replayed = false;
      frames.forEach((fr, f) => {
        again.playBefore(fr);
        now += fr.dt;
        again.beginFrame(now, fr.dt, []);
        again.playAfter(fr);
        if (f === ask) replayed = again.consumePress('PadA');
        again.endFrame();
      });
      return [liveAnswer, replayed];
    };
    for (let ask = 2; ask <= 14; ask++) {
      const [live, replayed] = run(ask);
      expect(replayed, `asked on frame ${ask}`).toBe(live);
    }
    expect(run(3)[0]).toBe(true); // still waiting early on
    expect(run(14)[0]).toBe(false); // gone after the press window
  });

  it('a pause is in the frame after it alone: what a replay or a restore puts in the queue is not dropped by one before', () => {
    const i = new Input(null);
    const next = () => (i.beginFrame(1, 1 / 60, []), i.snapshot(1 / 60));
    i.dropQueued();
    expect([next().drop, next().drop]).toEqual([[], undefined]);
    i.dropQueued();
    i.start(1); // a level begins
    expect(next().drop).toBeUndefined();
    i.dropQueued();
    i.setState({ ...i.state(), queued: [['Space', 0]] }, 1); // a restore
    expect([next().drop, i.consumePress('Space')]).toEqual([undefined, true]);
    i.endFrame();
    i.setKey('KeyE', true);
    i.dropQueued();
    i.setState(i.state(), 1); // a moment in which a pause had dropped a press no frame has seen yet
    expect([next().drop, i.wasPressed('KeyE'), i.consumePress('KeyE')]).toEqual([['KeyE'], true, false]);
    i.playing = true;
    i.dropQueued(); // the game pauses itself in a replay, whose last frame then presses
    i.playBefore({ dt: 1 / 60, pressed: ['Space'] });
    i.playing = false;
    expect([next().drop, i.consumePress('Space')]).toEqual([undefined, true]);
  });

  it('a different recording reads differently (so a replay that matches means something)', () => {
    const play = (frames: InputFrame[]) => {
      const i = new Input(target());
      let now = 0;
      return frames.map((f) => {
        i.playBefore(f);
        now += f.dt;
        i.beginFrame(now, f.dt, []);
        i.playAfter(f);
        const r = read(i);
        i.endFrame();
        return r;
      });
    };
    const a = play([{ dt: 1 / 60, held: ['KeyW'], pressed: ['KeyW'] }, { dt: 1 / 60 }]);
    const b = play([{ dt: 1 / 60, held: ['KeyW'], pressed: ['KeyW'] }, { dt: 1 / 60, held: [] }]);
    expect(a).not.toEqual(b);
  });

  it('a replay hears no live input, sets every key the recording holds, and lets go after', () => {
    const win = new EventTarget();
    const key = (type: string, code: string) => win.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
    const live = new Input(win as unknown as Window);
    // the memory the engine starts each level with: the first frame records everything
    const last = { held: '-', pointer: '-' };
    live.beginFrame(1 / 60, 1 / 60, []);
    const first = live.snapshot(1 / 60, last);
    expect(first.held).toEqual([]); // nothing held is said, so nothing held before the replay stays held
    expect(first.gamepad).toBe(false);

    const again = new Input(win as unknown as Window);
    key('keydown', 'KeyA'); // held before the replay starts
    again.send('before');
    again.playing = true;
    again.playBefore(first);
    again.beginFrame(1 / 60, 1 / 60, []);
    again.playAfter(first);
    expect(again.isDown('KeyA')).toBe(false);
    key('keydown', 'KeyD'); // live keys during a replay are ignored
    again.playBefore({ dt: 1 / 60, held: ['KeyW'], pressed: ['Space'] });
    again.beginFrame(2 / 60, 1 / 60, []);
    again.playAfter({ dt: 1 / 60 });
    expect([again.isDown('KeyD'), again.isDown('KeyW'), again.wasPressed('KeyD')]).toEqual([false, true, false]);
    again.endFrame();
    again.setKey('KeyF', true); // and so are touch buttons and scripts
    again.setPointer(0.5, 0.5, true);
    again.setButtons(2);
    again.send('live'); // and what the page sends: the recording's commands are the ones that count
    again.playBefore({ dt: 1 / 60 }); // nothing changed: W still held, the pointer where it was
    again.beginFrame(3 / 60, 1 / 60, []);
    again.playAfter({ dt: 1 / 60 });
    expect([again.isDown('KeyF'), again.isDown('KeyW'), again.pointer.x, again.mouseButtons, again.isDown('MouseRight'), again.commands]).toEqual([false, true, 0, 0, false, []]);
    again.endFrame();
    again.playing = false;
    again.deliver();
    expect(again.commands).toEqual([]); // nothing sent before the replay (`before`, below) or during it is delivered after
    again.release(); // what the engine does after a replay
    expect(again.isDown('KeyW')).toBe(false);
    expect(again.consumePress('Space')).toBe(true); // a press still waiting stays queued
    key('keydown', 'KeyD');
    expect(again.isDown('KeyD')).toBe(true); // live again
  });

  it('the canvas mouse buttons and fingers are keys: a chord, a blur, a short click, a touch', () => {
    // a canvas stand-in: an element with a rect, and a page with no pointer lock
    const doc = globalThis as { document?: unknown };
    const hadDocument = 'document' in doc;
    if (!hadDocument) doc.document = Object.assign(new EventTarget(), { pointerLockElement: null });
    try {
      const win = new EventTarget();
      const el = Object.assign(new EventTarget(), { style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 100 }), setPointerCapture: () => {} });
      const input = new Input(win as unknown as Window);
      input.attachPointer(el as unknown as HTMLElement);
      const ev = (type: string, o: { button?: number; buttons?: number; type?: string; id?: number; x?: number }) =>
        Object.assign(new Event(type), { pointerId: o.id ?? 1, pointerType: o.type ?? 'mouse', button: o.button ?? -1, buttons: o.buttons ?? 0, clientX: o.x ?? 50, clientY: 50, movementX: 0, movementY: 0 });
      let now = 0;
      const frame = (act: () => void) => {
        act();
        input.beginFrame((now += 1 / 60), 1 / 60, []);
        const r = { held: ['MouseLeft', 'MouseRight', 'Touch'].filter((c) => input.isDown(c)), pressed: ['MouseLeft', 'MouseRight', 'Touch'].filter((c) => input.wasPressed(c)), buttons: input.mouseButtons, touch: input.pointer.touch };
        input.endFrame();
        return r;
      };
      expect(frame(() => el.dispatchEvent(ev('pointerdown', { button: 0, buttons: 1 })))).toEqual({ held: ['MouseLeft'], pressed: ['MouseLeft'], buttons: 1, touch: false });
      // right pressed while left is held: browsers send a move naming the button (a chord)
      expect(frame(() => el.dispatchEvent(ev('pointermove', { button: 2, buttons: 3 })))).toEqual({ held: ['MouseLeft', 'MouseRight'], pressed: ['MouseRight'], buttons: 3, touch: false });
      // left let go, right still held
      expect(frame(() => el.dispatchEvent(ev('pointermove', { button: 0, buttons: 2 })))).toEqual({ held: ['MouseRight'], pressed: [], buttons: 2, touch: false });
      // the window loses focus with the button held: let go (an event a UI mid-drag hears), and a plain move after is no new click
      expect(frame(() => (win.dispatchEvent(new Event('blur')), expect(input.buttonEvents.map((e) => [e.code, e.down])).toEqual([['MouseRight', false]]), el.dispatchEvent(ev('pointermove', { buttons: 2 }))))).toEqual({ held: [], pressed: [], buttons: 0, touch: false });
      expect(frame(() => el.dispatchEvent(ev('pointerup', { button: 2, buttons: 0 })))).toEqual({ held: [], pressed: [], buttons: 0, touch: false });
      // a click shorter than a frame
      expect(frame(() => (el.dispatchEvent(ev('pointerdown', { button: 0, buttons: 1 })), el.dispatchEvent(ev('pointerup', { button: 0 }))))).toEqual({ held: [], pressed: ['MouseLeft'], buttons: 0, touch: false });
      // a drag shorter than a frame: pressed at x 50, let go at x 150 (ndc -0.5 and 0.5), in that order
      el.dispatchEvent(ev('pointerdown', { button: 0, buttons: 1, x: 50 }));
      el.dispatchEvent(ev('pointermove', { buttons: 1, x: 100 }));
      el.dispatchEvent(ev('pointerup', { button: 0, x: 150 }));
      expect(input.buttonEvents.map((e) => [e.code, e.down, e.x])).toEqual([
        ['MouseLeft', true, -0.5],
        ['MouseLeft', false, 0.5],
      ]);
      frame(() => {});
      // a finger is Touch, not a click; a second finger makes a pinch: Touch lets go, and stays up
      // until both are lifted, one by one
      expect(frame(() => el.dispatchEvent(ev('pointerdown', { type: 'touch', id: 5, button: 0, buttons: 1 })))).toEqual({ held: ['Touch'], pressed: ['Touch'], buttons: 1, touch: true });
      expect(frame(() => el.dispatchEvent(ev('pointerdown', { type: 'touch', id: 6, button: 0, buttons: 1 })))).toEqual({ held: [], pressed: [], buttons: 0, touch: true });
      expect(frame(() => el.dispatchEvent(ev('pointerup', { type: 'touch', id: 5, button: 0 })))).toEqual({ held: [], pressed: [], buttons: 0, touch: true });
      expect(frame(() => el.dispatchEvent(ev('pointerup', { type: 'touch', id: 6, button: 0 })))).toEqual({ held: [], pressed: [], buttons: 0, touch: true });
      // both up: the next finger presses again
      expect(frame(() => el.dispatchEvent(ev('pointerdown', { type: 'touch', id: 7, button: 0, buttons: 1 })))).toEqual({ held: ['Touch'], pressed: ['Touch'], buttons: 1, touch: true });
      expect(frame(() => el.dispatchEvent(ev('pointerup', { type: 'touch', id: 7, button: 0 })))).toEqual({ held: [], pressed: [], buttons: 0, touch: true });
      // both fingers down in one frame (a pinch's touchstart with two points): nothing pressed at
      // all, nothing queued, no press recorded; a tap earlier in that frame still counts
      expect(frame(() => (el.dispatchEvent(ev('pointerdown', { type: 'touch', id: 8, button: 0, buttons: 1 })), el.dispatchEvent(ev('pointerdown', { type: 'touch', id: 9, button: 0, buttons: 1 }))))).toEqual({ held: [], pressed: [], buttons: 0, touch: true });
      expect(input.consumePress('Touch'), 'no press waits').toBe(false);
      expect(frame(() => (el.dispatchEvent(ev('pointerup', { type: 'touch', id: 8, button: 0 })), el.dispatchEvent(ev('pointerup', { type: 'touch', id: 9, button: 0 }))))).toEqual({ held: [], pressed: [], buttons: 0, touch: true });
      el.dispatchEvent(ev('pointerdown', { type: 'touch', id: 10, button: 0, buttons: 1 }));
      el.dispatchEvent(ev('pointerup', { type: 'touch', id: 10, button: 0 }));
      el.dispatchEvent(ev('pointerdown', { type: 'touch', id: 11, button: 0, buttons: 1 }));
      el.dispatchEvent(ev('pointerdown', { type: 'touch', id: 12, button: 0, buttons: 1 }));
      expect(input.buttonEvents.map((e) => [e.code, e.down])).toEqual([
        ['Touch', true],
        ['Touch', false],
      ]);
      expect(frame(() => {})).toEqual({ held: [], pressed: ['Touch'], buttons: 0, touch: true });
      for (const id of [11, 12]) el.dispatchEvent(ev('pointerup', { type: 'touch', id, button: 0 }));
      frame(() => {});
      input.dispose();
    } finally {
      if (!hadDocument) delete doc.document;
    }
  });

  it('commands last one frame, and a send that is not JSON says so', () => {
    const i = new Input(target());
    i.send({ a: 1 });
    i.deliver();
    expect(i.commands).toEqual([{ a: 1 }]);
    i.endFrame();
    expect(i.commands).toEqual([]); // a frame that does not run (paused) sees none
    expect(() => i.send(() => 1)).toThrow(/JSON/);
  });

  it('refuses what is not a recording, and says why', () => {
    const ok: Recording = { format: 1, engine: 'test', game: 'g', seed: 1, time: 0, frames: [{ dt: 1 / 60 }, { dt: 1 / 60, held: ['KeyW'], delta: [1, 2], pointer: [0, 0, 1, 0] }] };
    expect(recordingProblem(ok)).toBeNull();
    expect(recordingProblem(null)).toMatch(/not an object/);
    expect(recordingProblem({ ...ok, format: 2 })).toMatch(/format 2/);
    expect(recordingProblem({ ...ok, seed: -1 })).toMatch(/seed/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 5 }] })).toMatch(/frame 0: dt/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, held: [3] }] })).toMatch(/frame 0: held/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01 }, { dt: 0.01, delta: [1] }] })).toMatch(/frame 1: delta/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, pointer: [0, 0, 1] }] })).toMatch(/pointer/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, gamepad: 1 }] })).toMatch(/gamepad/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, device: 'pad' }, { dt: 0.01, device: 'touch' }, { dt: 0.01, device: 'keyboard' }] })).toBeNull();
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, device: 'mouse' as never }] })).toMatch(/frame 0: device/);
    expect(recordingProblem({ ...ok, device: 'pad' })).toBeNull(); // the device the level began with
    expect(recordingProblem({ ...ok, device: 'mouse' as never })).toMatch(/^device/);
    expect(recordingProblem({ ...ok, gamepad: true, pointer: [0.5, 0, 1, 0], joined: [1, 3] })).toBeNull(); // and the rest of its input then
    expect(recordingProblem({ ...ok, gamepad: 'yes' as never })).toMatch(/^gamepad/);
    expect(recordingProblem({ ...ok, pointer: [0.5, 0] as never })).toMatch(/^pointer/);
    expect(recordingProblem({ ...ok, joined: [4] })).toMatch(/^joined/);
    expect(recordingProblem({ ...ok, camera: 'iso' as never })).toMatch(/^camera/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, drop: [] }, { dt: 0.01, pressed: ['Space'], drop: ['Space'] }] })).toBeNull();
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, drop: true as never }] })).toMatch(/frame 0: drop/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, trig: [0.5] as never }] })).toMatch(/frame 0: trig/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, look: [0, Number.NaN] }] })).toMatch(/frame 0: look/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, sync: false }] })).toMatch(/sync/);
    expect(recordingProblem({ ...ok, view: { width: 960, height: 540, dpr: 1 } })).toBeNull();
    expect(recordingProblem({ ...ok, view: { width: 0, height: 0, dpr: 2 } }), 'a hidden page records 0×0').toBeNull();
    expect(recordingProblem({ ...ok, view: { width: 960, height: 540, dpr: 0 } })).toMatch(/view/);
    expect(recordingProblem({ ...ok, view: { width: 960 } as never })).toMatch(/view/);
    const turned = { width: 844, height: 390, dpr: 3, base: { width: 480, height: 270 } };
    expect(recordingProblem({ ...ok, view: turned, frames: [{ dt: 0.01, view: turned }] })).toBeNull();
    expect(recordingProblem({ ...ok, view: { ...turned, base: { width: 480 } } as never })).toMatch(/view/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, view: null as never }] })).toMatch(/frame 0: view/);
  });
});

describe('couch co-op in a recording: each pad on its own', () => {
  const tpad = (index: number, axes: number[], pressed: number[] = []): GamepadLike => ({ ...pad(axes, pressed), index });
  /** What each player reads: player 1 (the merged input) and the joined pads on their own (what play reads; a pad that has not joined is recorded only as part of player 1's input). */
  const readAll = (i: Input) => ({
    p1: { down: KEYS.filter((c) => i.isDown(c)), axis: i.moveAxis(), look: { ...i.lookAxis }, device: i.device },
    pads: [0, 1, 2].map((s) => !i.joined.has(s) ? null : ({ connected: i.player(s).connected, down: ['PadA', 'PadB', 'PadX', 'ArrowUp'].filter((c) => i.player(s).isDown(c)), pressed: i.player(s).wasPressed('PadA', 'PadX'), x: i.player(s).consumePress('PadX'), axis: i.player(s).moveAxis(), look: { ...i.player(s).lookAxis }, trig: { ...i.player(s).triggers } })),
    joinedNow: [...i.joinedNow],
    joined: [...i.joined].sort(),
  });

  it('records every joined pad on its own when they change, and the pads that join; a replay reads every player exactly', () => {
    const live = new Input(target());
    live.padPlayers = true;
    live.joinWith = ['PadA'];
    const script: (GamepadLike | null)[][] = [
      [tpad(0, [0, 0, 0, 0]), tpad(1, [0, 0, 0, 0])],
      [tpad(0, [0, 0, 0, 0]), tpad(1, [0, 0, 0, 0], [0])], // pad 1 joins
      [tpad(0, [0, 0, 0, 0]), tpad(1, [0.7, -0.4, 0.2, 0.9], [0])],
      [tpad(0, [0, 0, 0, 0]), tpad(1, [0.7, -0.4, 0.2, 0.9], [2, 7])],
      [tpad(0, [0.5, 0, 0, 0], [1]), tpad(1, [0, 0, 0, 0], [12])], // player 1 on pad 0
      [tpad(0, [0, 0, 0, 0]), tpad(1, [0, 0, 0, 0])],
      [tpad(0, [0, 0, 0, 0]), tpad(1, [0, 0, 0, 0]), tpad(2, [0, 0, 0, 0], [0])], // pad 2 presses Cross: player 1 is on a pad, so it joins 33 ms on (two polls at 60 Hz: TWIN_SECONDS.wait)
      [tpad(0, [0, 0, 0, 0]), null, tpad(2, [0, 0.8, 0, 0])], // pad 1 unplugged
      [tpad(0, [0, 0, 0, 0]), null, tpad(2, [0, 0.8, 0, 0])], // pad 2 joins
      [tpad(0, [0, 0, 0, 0]), null, tpad(2, [0, 0.8, 0, 0])],
    ];
    const frames: InputFrame[] = [];
    const seen: ReturnType<typeof readAll>[] = [];
    const last = { held: '', pointer: '' };
    let now = 0;
    for (const pads of script) {
      now += 1 / 60;
      live.beginFrame(now, 1 / 60, pads);
      live.deliver();
      frames.push(live.snapshot(1 / 60, last));
      seen.push(readAll(live));
      live.endFrame();
    }
    expect(seen[1]!.joinedNow).toEqual([1]);
    expect(TWIN_SECONDS.wait * 60).toBeCloseTo(2, 1);
    expect(seen.slice(6).map((s) => s.joinedNow)).toEqual([[], [], [2], []]);
    expect(seen[7]!.p1.axis, 'a pad whose join waits drives nothing of player 1’s').toEqual({ x: 0, y: 0 });
    expect(seen[3]!.pads[1]!.x, 'pad 1’s Square, its own').toBe(true);
    expect(seen[3]!.p1.down, 'none of pad 1 is player 1’s').toEqual([]);
    expect(seen[9]!.pads[1]!.connected).toBe(false);
    // left out while no joined pad changed; a pad that has not joined is never recorded on its own (player 1's pad 0 drives the merged input)
    expect([frames[0]!.pads, frames[1]!.join, frames[8]!.join, frames[9]!.pads]).toEqual([undefined, [1], [2], undefined]);
    expect(frames.flatMap((f) => f.pads ?? []).map((p) => p[0]).filter((slot) => slot === 0)).toEqual([]);
    const again = new Input(target());
    again.playing = true;
    now = 0;
    const replayed = (JSON.parse(JSON.stringify(frames)) as InputFrame[]).map((f) => {
      again.playBefore(f);
      now += f.dt;
      again.beginFrame(now, f.dt, []);
      again.playAfter(f);
      const r = readAll(again);
      again.endFrame();
      return r;
    });
    expect(replayed).toEqual(seen);
    expect(again.player(0).connected, 'a pad that never joined reads as nothing in a replay').toBe(false);
    expect(recordingProblem({ format: 1, game: 'g', seed: 1, time: 0, frames })).toBeNull();
  });

  it('a recording that goes on from a moment (a save-state, a replay played on) says where every pad is: one unplugged since lets go', () => {
    const before = new Input(null);
    before.padPlayers = true;
    before.joined.add(1);
    before.beginFrame(1, 1 / 60, [tpad(0, [0, 0, 0, 0]), tpad(1, [0, 0, 0, 0], [1, 2])]);
    const moment = JSON.parse(JSON.stringify(before.state())) as ReturnType<Input['state']>;
    // live from there, pad 1 is gone, and pad 2, which pressed Circle before, joins
    const live = new Input(null);
    live.padPlayers = true;
    live.setState({ ...moment, pads: [...moment.pads!, [2, [], [['PadB', 0]]]] }, 1);
    live.joinWith = ['PadA'];
    live.beginFrame(1.01, 1 / 60, [null, null, tpad(2, [0, 0, 0, 0], [0])]);
    const frame = JSON.parse(JSON.stringify(live.snapshot(1 / 60, { held: '-', pointer: '-', pads: '-' }))) as InputFrame;
    const again = new Input(null);
    again.playing = true;
    again.setState({ ...moment, pads: [...moment.pads!, [2, [], [['PadB', 0]]]] }, 1);
    again.playBefore(frame);
    again.beginFrame(1.01, 1 / 60, []);
    again.playAfter(frame);
    for (const i of [live, again]) expect([i.player(1).connected, i.player(1).isDown('PadB'), [...i.joined], i.player(2).consumePress('PadB')], i === live ? 'live' : 'replayed').toEqual([false, false, [1, 2], false]);
  });

  it('a recording without pads (an older one) has one player: nothing reads on its own, and nobody joins', () => {
    const again = new Input(target());
    again.playing = true;
    again.playAfter({ dt: 1 / 60, join: [1], pads: [[1, ['PadA'], 0, 0, 0, 0, 0, 0]] }); // a replay before it had a guest
    expect(again.player(1).isDown('PadA')).toBe(true);
    again.playing = false;
    again.playing = true;
    again.playBefore({ dt: 1 / 60, held: ['PadA'], pressed: ['PadA'] });
    again.beginFrame(1 / 60, 1 / 60, []);
    again.playAfter({ dt: 1 / 60, held: ['PadA'], pressed: ['PadA'] });
    expect([again.isDown('PadA'), again.player(0).connected, again.player(1).isDown('PadA'), [...again.joined]]).toEqual([true, false, false, []]);
  });

  it('once a replay of a level a lobby had seated is over, its pads go on being read on their own', () => {
    const i = new Input(target());
    i.playing = true;
    i.playFrom({ joined: [1] });
    i.playing = false;
    i.beginFrame(1 / 60, 1 / 60, [null, tpad(1, [0, 0, 0, 0], [0])]);
    expect([i.player(1).isDown('PadA'), i.isDown('PadA')]).toEqual([true, false]);
  });

  it('a replay starts with no pad on its own and nobody joined, whatever was live before', () => {
    const i = new Input(target());
    i.padPlayers = true;
    i.joined.add(1);
    i.beginFrame(1 / 60, 1 / 60, [tpad(1, [0, 0, 0, 0], [0])]);
    expect(i.player(1).isDown('PadA')).toBe(true);
    i.endFrame();
    i.playing = true;
    expect([i.player(1).connected, i.player(1).isDown('PadA'), [...i.joined]]).toEqual([false, false, []]);
  });

  it('refuses a malformed pad frame', () => {
    const ok = { format: 1, game: 'g', seed: 1, time: 0 };
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, pads: [[5, [], 0, 0, 0, 0, 0, 0]] }] })).toMatch(/frame 0: pads/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, padPressed: [[0, 3]] }] })).toMatch(/frame 0: padPressed/);
    expect(recordingProblem({ ...ok, frames: [{ dt: 0.01, join: [-1] }] })).toMatch(/frame 0: join/);
  });
});
