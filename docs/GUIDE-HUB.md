# Pixel Engine: a game on 52in1

Only for a game that goes on 52in1, the hub that runs games for up to four friends: what it asks beside
`CONTROLS.md`'s checklist.

## 1. The checklist

- [ ] **The hub's bar.** PS and Create + Options together are 52in1's (`HOST_CHORD`): the engine never
  reads PS, and presses Options (or Create) as it is let go, never under the chord, so no pause opens
  behind the bar. A touch or the mouse less than 90 CSS px from the top (`HUB_WAKE`) brings it over the
  game: the engine moves a top corner's buttons and the ⚙ below that; keep your HUD's own taps there too.
- [ ] **The player's 52in1 settings.** Volumes and vibration apply by themselves; a DualSense's
  extras where they fit (light bar, rumble, triggers, touchpad, motion aim, speaker), each adding
  to a control that works without it; the microphone only once 52in1 allows it.
- [ ] **Together.** Every online mode it can support (parallel at least; ghost, a shared world,
  moments) on one page (section 3), and play on one device in its own menu (`CONTROLS.md` section 5), named
  in `hub:multiplayer` (`split-screen versus 2-4`) and `hub:players`, never a session's.
- [ ] **The head says so**, 52in1's catalogue (section 3): `<title>`, `description`, `theme-color`,
  a `data:image` icon, `hub:catalogue`, `hub:type`, `hub:genre`, `hub:tags`, `hub:controls`,
  `hub:model`, `hub:effort`, `hub:harness`, `hub:session`, `hub:dualsense`, `hub:multiplayer`,
  `hub:moment`, the `game-lines` block.
- [ ] **Storage of its own.** 52in1's games share one origin: keys under your game's prefix,
  removed only by you (never `clear()`), never `ai-hub:`.

## 2. The player's settings and the DualSense

In 52in1 the player sets volumes, vibration and a DualSense's extras once for every game; the
engine applies the volumes (music, effects; never a master) and the hub scales rumble.

```js
Engine.start(game, { settings: { motion: true, voice: true } }); // Motion aim, Microphone, Shout sensitivity rows
ctx.input.rumble({ strong: 0.3, weak: 0.6, ms: 120 }); // the pad in use, × the player's vibration
ctx.dualsense.light(PALETTE.red); // the light bar; null gives it back
ctx.dualsense.trigger('right', { kind: 'weapon', from: 0.3, to: 0.6, strength: 0.8 }); // resist | weapon | vibrate
ctx.dualsense.trigger('right', null); // let it go
const throttle = ctx.input.triggers.right; // 0..1, every pad's
const aim = ctx.input.lookAxis; // the right stick, y up (and motion)
ctx.input.touchpad = true; // swipes press PadTouchpadLeft ... Tap
ctx.audio.play('hurt', { bus: 'speaker' }); // from the controller, else with the rest
ctx.input.voice = true; // a shout presses VOICE_KEYS.shout
```

- A button does what a touchpad swipe does. The engine gives the light bar back between levels
  and lets a trigger go while paused.
- Motion, the touchpad and shouts are input: read them through `ctx.input` (recorded), never
  `window.AIHubSettings.dualsense`, `navigator.hid` or `navigator.mediaDevices`.
- A voice feature's row stays off until 52in1 allows the microphone
  (`ctx.engine.hubSettings.micAllowed`; `micLater`: since this game opened, so after a reload).
  Give a shout (`VOICE_KEYS.shout`) a button that does the same; listen only while it does;
  `ctx.input.shoutMeter` draws a meter by the row.

## 3. Sessions and the head

52in1 deals rounds for up to four friends, a device each. A game joins with
every online mode it can and plays the one the hub picks (`info.mode`): `parallel` (the same start
each, best time or score), `ghost` (the others as ghosts), `shared-world` (one world, the host's:
`session.finish`), `moments` (a challenge a load). Gem Rush plays parallel and moments, and alone outside 52in1
(`examples/gem-rush.html`):

```js gem-rush
// Gem Rush: grab every gem in time; in 52in1 a parallel round (fastest wins) or a challenge a load.
import { Engine, headSession, HubSession, hubEvents, langFor, PALETTE, THREE, toonMaterial, withUrlOptions } from './pixel-engine.js';

const { BoxGeometry, Mesh, OctahedronGeometry, Vector3 } = THREE;
/** Its words (the page's game-lines block, which 52in1 translates). */
export const LINES = { version: 1, language: 'en', lines: { 'hud.gems': 'GEMS {got}/{all}', 'hud.time': 'TIME {left}', 'hud.cleared': 'CLEARED!', 'hud.failed': 'TIME!', 'hud.again': 'AGAIN', 'round.gems': 'gems' }, names: ['Gem Rush'], brief: 'Gems against the clock; short HUD words.' };
const lang = langFor(LINES);

/** Each moment's set-up by its hub:moment id; RUN: a round's, or a run alone. */
export const MOMENTS = { 'gem-pair': { gems: 2, seconds: 5 }, 'gem-dash': { gems: 3, seconds: 8 }, 'gem-loop': { gems: 5, seconds: 10 }, 'gem-hunt': { gems: 6, seconds: 12 }, 'gem-sweep': { gems: 9, seconds: 15 } };
const RUN = { gems: 12, seconds: 60 };

class GemRush {
  name = 'Gem Rush';
  controls = { move: { key: 'WASD', pad: 'PadLStick', touch: 'TouchStick' }, again: { key: 'Space', pad: 'PadA', touch: 'TouchTap' } };
  at = new Vector3(0, 0.4, 0);
  center = new Vector3();
  gems = [];
  got = 0;
  over = null; // 'cleared' or 'failed'
  after = 0; // seconds since it was over

  constructor(session) {
    this.session = session; // null outside 52in1
    this.moment = session?.info.moment ?? null; // the moment this load plays, if any
    this.plan = MOMENTS[this.moment] ?? RUN;
    this.left = this.plan.seconds;
    this.countdown = session ? Infinity : 0; // in a session: still until the hub's start
  }

  setup(ctx) {
    // the same gems on every copy
    const rng = this.session ? this.session.rng(this.moment ?? 'run') : ctx.random;
    const floor = new Mesh(new BoxGeometry(18, 1, 12), toonMaterial(PALETTE.navy));
    floor.position.y = -0.5;
    this.runner = new Mesh(new BoxGeometry(0.6, 0.8, 0.6), toonMaterial(PALETTE.white));
    ctx.scene.add(floor, this.runner);
    for (let i = 0; i < this.plan.gems; i++) {
      const gem = new Mesh(new OctahedronGeometry(0.35), toonMaterial(PALETTE.cyan));
      gem.position.set(rng.range(-8, 8), 0.5, rng.range(-5, 5));
      ctx.scene.add(gem);
      this.gems.push(gem);
    }
  }

  ready(ctx) {
    this.session?.attach(ctx.engine).ready(); // the hub's events arrive as input
  }

  fixedUpdate(ctx, dt) {
    if (this.countdown > 0) return void (this.countdown -= dt);
    if (this.over) return void (this.after += dt);
    const m = ctx.input.moveAxis();
    this.at.x = Math.max(-8.5, Math.min(8.5, this.at.x + m.x * 6 * dt));
    this.at.z = Math.max(-5.5, Math.min(5.5, this.at.z - m.y * 6 * dt));
    for (const gem of this.gems) if (gem.visible && gem.position.distanceTo(this.at) < 0.8) this.grab(ctx, gem);
    this.session?.progress(this.got, lang.t('round.gems')); // the hub's scoreboard, from the start
    this.left -= dt;
    if (this.got === this.gems.length) this.finish(ctx, true);
    else if (this.left <= 0) this.finish(ctx, false);
  }

  grab(ctx, gem) {
    gem.visible = false;
    this.got++;
    ctx.audio.play('coin');
    ctx.input.rumble({ weak: 0.5, ms: 60 });
  }

  /** Cleared or failed: reported once, with the hub's time (real time: the report's, never play's). */
  finish(ctx, won) {
    if (this.over) return;
    this.over = won ? 'cleared' : 'failed';
    ctx.audio.play(won ? 'fanfare' : 'hurt');
    if (this.moment) this.session.result({ won, time: this.session.time(), score: this.got, target: this.gems.length, label: lang.t('round.gems') });
    else this.session?.result(won ? { time: this.session.time() } : { score: this.got });
  }

  update(ctx, dt) {
    for (const e of hubEvents(ctx.input.commands)) {
      if (e.type === 'start') this.countdown = e.in / 1000; // counted in game time, so a replay agrees
      else if (e.type === 'time-up') this.finish(ctx, false); // the hub's clock ran out first
    }
    const again = !this.session && this.after > 1; // alone, once over: play again
    if (again && ctx.input.wasPressed('Space', 'PadA', 'Touch')) return void ctx.engine.loadGame(createGame());
    ctx.engine.touch?.show(this.countdown <= 0 && !this.over); // the stick only while it plays
    this.runner.position.copy(this.at);
    for (const gem of this.gems) gem.rotation.y += dt * 3;
    ctx.dualsense.light(this.over || this.left > 3 ? PALETTE.cyan : PALETTE.red); // the light bar: time running out
    const { hud } = ctx;
    hud.clear();
    hud.text(6, 6, lang.t('hud.gems', { got: this.got, all: this.gems.length }), { color: 'cyan' });
    hud.text(6, 16, lang.t('hud.time', { left: Math.ceil(Math.max(0, this.left)) }), { color: this.left > 3 ? 'white' : 'red' }); // clear of the ⚙
    if (this.countdown > 0 && this.countdown < Infinity) hud.text(0, 0, `${Math.ceil(this.countdown)}`, { anchor: 'center', scale: 3, color: 'sand' });
    if (this.over) hud.text(0, 0, lang.t(`hud.${this.over}`), { anchor: 'center', scale: hud.width < 160 ? 1 : 2, color: 'sand' });
    if (again) hud.prompt(hud.width / 2, hud.height / 2 + 14, 'again', lang.t('hud.again'), { align: 'center' });
  }

  cameraTarget() {
    return this.center;
  }

  status() {
    return `gems ${this.got}/${this.gems.length}${this.over ? `, ${this.over}` : ''}`;
  }
}

export const createGame = (session = null) => new GemRush(session);

// In 52in1 (hub:session 1) join the round it picks; elsewhere headSession() is null: alone.
const offer = headSession();
const session = offer && (await HubSession.join({ mode: offer.modes, seats: offer.seats }));
if (typeof document !== 'undefined') await Engine.start(createGame(session), withUrlOptions({ container: document.getElementById('app'), camera: { preset: 'topdown', minWidth: 19 }, seed: session?.info.seed, settings: { button: !session, padButton: !session }, touchButtons: [], touchStick: 'floating', touchDensity: 2 }));
```

- **In a session** it opens straight into the round (no title, menu, prompt or ⚙: a round never
  pauses), sets up from `session.rng(label)` (the same on every copy and in a replay), readies up
  by itself, waits still until `start` and counts the countdown in game time.
- **Challenges**, one a load (`info.moment`): five moments or more (3 to 15 s), and longer ones
  (`hub:short`, `hub:medium`, `hub:long`), each reported once, missed or not.
- **Reports**: parallel and ghost `session.progress(score)`, then one `result({ time })` or
  `result({ score })`; a shared world's host one `session.finish({ standings }, { last: world })`.

**A round in Node:** `LocalHub` plays one in memory, on a manual
clock: `new LocalHub({ mode: 'moments', moment: { id: 'gem-dash', seconds: 8 }, players: 2 })`,
its `client(i)` passed to `HubSession.join` for each copy of the game, `hub.advance(ms)` to move
time. Others on screen (`ghost`, `shared-world`): each copy moves its own player and tells the rest, 30
packets a second: `session.step(item)` what the player did, `session.stream((room) => state)` how things
stand now, `session.send(data)` what must arrive; the host's `finish` takes how the world ended (`last`), which
every copy has before the round ends. A `RemoteTrack` on a `RemoteClock({ delay: 'auto' })`
draws them evenly, and `session.drawn(id, x, y, z)` says each frame where. Test on a poor line
(`latencyMs: 150, jitterMs: 50, loss: 0.05`), then run 52in1's harness on the built page, in every
mode the game offers.

Its head is 52in1's catalogue (https://52in1.com/lib/hub/catalogue.md), after `<meta charset>`
and the session client: copy both, fill in yours, and hand in the package (three covers) once its
checker passes (https://52in1.com/lib/hub/catalogue-check.mjs):

```html gem-rush
<title>Gem Rush — Grab every gem in time</title>
<meta name="description" content="Grab every gem in time, alone or racing friends.">
<meta name="theme-color" content="#73eff7">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 2 2'><path d='M1 0 2 1 1 2 0 1z' fill='%2373eff7'/></svg>">
<meta name="hub:catalogue" content="1">
<meta name="hub:type" content="Game">
<meta name="hub:genre" content="Action">
<meta name="hub:tags" content="3d, low-poly, top-down, arcade, gamepad, touch">
<meta name="hub:controls" content="WASD or arrows to walk; gamepad or touch to play it all">
<meta name="hub:model" content="TBD">
<meta name="hub:effort" content="high">
<meta name="hub:harness" content="Claude Code">
<meta name="hub:dualsense" content="light bar, haptics">
<meta name="hub:session" content="1">
<meta name="hub:session-mode" content="parallel">
<meta name="hub:session-players" content="1-4">
<meta name="hub:session-goal" content="Grab every gem, fastest">
<meta name="hub:session-howto" content="WASD, arrows or a stick to run over the gems">
<meta name="hub:multiplayer" content="parallel 1-4, moments 1-4">
<meta name="hub:moment" content="gem-pair collect 5 Grab both gems">
<meta name="hub:moment" content="gem-dash collect 8 Grab three gems">
<meta name="hub:moment" content="gem-loop collect 10 Grab five gems">
<meta name="hub:moment" content="gem-hunt collect 12 Grab six gems">
<meta name="hub:moment" content="gem-sweep collect 15 Grab all nine gems">
<script type="application/json" id="game-lines">{"version":1,"language":"en","lines":{"hud.gems":"GEMS {got}/{all}","hud.time":"TIME {left}","hud.cleared":"CLEARED!","hud.failed":"TIME!","hud.again":"AGAIN","round.gems":"gems"},"names":["Gem Rush"],"brief":"Gems against the clock; short HUD words."}</script>
```

- `hub:model`, `hub:effort`, `hub:harness`: yours (the model as its maker names it, not TBD; its
  effort; your agent tool). `game-lines`: the lines `langFor` gets.
- `gamepad` in `hub:tags` only if it plays fully on a pad, `touch` by touch alone; `hub:dualsense`
  only the extras it uses (`light bar`, `adaptive triggers`, `haptics`, `motion`, `touchpad`,
  `speaker`, `microphone`).
