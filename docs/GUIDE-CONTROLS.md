# Pixel Engine: controls and devices

How a game plays on a pad, the keyboard and mouse, and touch, and the engine parts that do most of it.
A game that goes on 52in1 reads `HUB.md` too.

## 1. The checklist

- [ ] **Controller first, at ten feet.** Every action, menus included, plays on any standard pad,
  the DualSense first: a pad button beside each key (`isDown('Space', 'PadA')`), Options
  (`PadStart`) pauses (the engine's settings panel does, until a menu of yours takes the button),
  Circle (`PadB`) goes back.
- [ ] **Keyboard and mouse native for the genre**: WASD and the mouse to aim in a shooter, WASD or
  the arrows and Space in a platformer, clicks in a strategy game; never the pad's layout on keys.
- [ ] **Prompts follow the device used last** (`input.device`: `'keyboard'`, `'pad'`, `'touch'`),
  never a fixed "Press Space": a `controls` table, `{key:action}` in lines, `hud.prompt`,
  `hud.legend`, `hud.glyph` (PlayStation's buttons, or Xbox's if the player chose them).
- [ ] **No dense web-style screens.** One choice per large row, a few at a time, a focus the d-pad
  moves, a legend of the buttons; no hover-only controls, small links, forms, or lists only a
  scroll bar moves: `MenuInput` and `FocusList` (section 3). Text at ten feet: capitals ≥ 1/40
  of the screen's height (`scale: 1` on 270 rows: 28 px at 1080p).
- [ ] **Touch is an add-on.** A phone held either way plays it, the stick and a button at once, and a tap
  (`Touch`) does what a click (`MouseLeft`) does;
  the controls step aside while a pad or keys are used and come back on the next touch. A swipe
  dismisses, an action's button shows when there is something to do, and touch gets assists.
- [ ] **The whole window at every shape.** `aspect: 'fill'` (the default) reaches every edge at
  16:9, 21:9, 4:3 and a phone's; lay the HUD out from `ctx.hud.width` / `height`, never 480 × 270.
- [ ] **The end waits.** "Again" on the button that plays reads it only a second after the end, or a
  press still being struck skips the result.
- [ ] **Checked on each device**, PNGs looked at (`node check.mjs`, GUIDE.md section 8): a pad, the mouse,
  taps on a phone each way (`"index.html?touch=1"`, `--size 390x844`, `844x390`), 21:9 (`--size 2100x900`).

## 2. Controls as data, prompts for the device in use

A game's `controls` (`Game.controls`, read at each level) names each action's key, pad button
and touch button; `{key:action}` in a line (`lang.t`), `hud.prompt`, `hud.legend` and
`hud.glyph` show the one in use. Read input by codes (`consumePress('KeyE', 'PadA')` in
`fixedUpdate`): a touch button presses its key code (`touchButtons`).

Pad codes: `PadA` Cross / A · `PadB` Circle / B · `PadX` Square / X · `PadY` Triangle / Y ·
`PadLB` `PadRB` L1 R1 · `PadLT` `PadRT` L2 R2 · `PadBack` Create / View · `PadStart` Options /
Menu · `PadL3` `PadR3` · `PadTouchpad` (its click); the d-pad presses the arrows. Prompts
also draw `PadLStick`, `PadRStick`, `DPad`. A table's `key` may name several (`WASD`, `Arrows`);
its `touch` is a button's label or a gesture (`TouchTap`, which code reads as `Touch`, `TouchSwipe`, `TouchStick`).

Beacon Yard plays on all three: Options opens a pause menu with the engine's settings, LIGHT
shows only by a dark beacon (`examples/beacon-yard.html`):

```js beacon-yard
// Beacon Yard: light the four beacons on a pad, the keyboard or touch. Options / Esc / ≡ pause.
import { Engine, FocusList, langFor, MenuInput, PALETTE, THREE, toonMaterial, withUrlOptions, wrapText } from './pixel-engine.js';

const { BoxGeometry, CylinderGeometry, Mesh, Vector3 } = THREE;

/** Every word a line; `{key:action}` names the control in use. */
const lang = langFor({ version: 1, language: 'en', lines: { 'help.walk': '{key:move}: walk, {key:use}: light a beacon', 'menu.resume': 'Resume', 'menu.settings': 'Settings', 'menu.restart': 'Restart' }, names: ['Beacon Yard'], brief: 'Light four beacons.' });
const ROWS = ['menu.resume', 'menu.settings', 'menu.restart'];
const SPOTS = [[-6, -4], [6, -4], [-6, 4], [6, 4]];
/** Touch: the stick, LIGHT, a pause button (each presses its key). */
const TOUCH = [{ label: 'LIGHT', code: 'KeyE' }, { label: '≡', code: 'Escape', at: { x: 34, y: 34, size: 48, corner: 'top-right' } }];

class BeaconYard {
  name = 'Beacon Yard';
  controls = {
    move: { key: 'WASD', pad: 'PadLStick', touch: 'TouchStick' },
    use: { key: 'KeyE', pad: 'PadA', touch: 'LIGHT' },
    pause: { key: 'Escape', pad: 'PadStart', touch: '≡' },
    confirm: { key: 'Enter', pad: 'PadA', touch: 'TouchTap' },
    back: { key: 'Escape', pad: 'PadB', touch: 'TouchSwipe' },
  };
  at = new Vector3(0, 0.6, 0);
  beacons = [];
  near = null;
  menu = null; // the pause menu, while open

  setup(ctx) {
    ctx.engine.sun.intensity = 0.25; // night
    const ground = new Mesh(new BoxGeometry(20, 1, 14), toonMaterial(PALETTE.green));
    ground.position.y = -0.5;
    this.keeper = new Mesh(new BoxGeometry(0.6, 1.2, 0.6), toonMaterial(PALETTE.sand));
    ctx.scene.add(ground, this.keeper);
    for (const [x, z] of SPOTS) {
      const mesh = new Mesh(new CylinderGeometry(0.3, 0.4, 1.4, 6), toonMaterial(PALETTE.slate));
      mesh.position.set(x, 0.7, z);
      ctx.scene.add(mesh);
      this.beacons.push({ mesh, lit: false });
    }
  }

  lit() {
    return this.beacons.filter((l) => l.lit).length;
  }

  fixedUpdate(ctx, dt) {
    if (this.menu) return; // paused: nothing moves
    const m = ctx.input.moveAxis(); // keys, a stick or the touch stick (up is -z)
    this.at.x = Math.max(-9, Math.min(9, this.at.x + m.x * 5 * dt));
    this.at.z = Math.max(-6, Math.min(6, this.at.z - m.y * 5 * dt));
    this.near = this.beacons.find((l) => !l.lit && l.mesh.position.distanceTo(this.at) < 1.6) ?? null;
    if (this.near && ctx.input.consumePress('KeyE', 'PadA')) this.light(ctx, this.near);
  }

  light(ctx, beacon) {
    beacon.lit = true;
    beacon.mesh.material = toonMaterial(PALETTE.orange);
    const { x, z } = beacon.mesh.position;
    ctx.lights.request({ position: [x, 1.6, z], color: 0xffa040, intensity: 5, radius: 5, flicker: 'torch' });
    ctx.audio.play('coin');
    ctx.input.rumble({ strong: 0.2, weak: 0.6, ms: 120 }); // a pulse on the pad in use
    ctx.dualsense.light(this.lit() === SPOTS.length ? PALETTE.lime : PALETTE.orange); // the light bar: how far along
  }

  update(ctx, dt) {
    const { hud, input } = ctx;
    this.keeper.position.copy(this.at);
    const opening = !this.menu && input.wasPressed('Escape', 'PadStart');
    if (opening) {
      this.menu = { input: new MenuInput({ keys: ['PadStart'] }), list: new FocusList(ROWS.length) };
      input.release(); // the press that opened it never acts in it
    }
    ctx.engine.touch?.show(!this.menu); // no stick, zone or button over the menu
    ctx.engine.touch?.set('KeyE', { hidden: !this.near }); // only when there is something to light
    hud.clear();
    if (this.menu) return this.updateMenu(ctx, opening ? [] : this.menu.input.events(input, dt));
    const touch = ctx.engine.touch?.visible; // its controls show
    const big = hud.width < 160 ? 1 : 2; // big text, smaller on a narrow HUD
    hud.text(6, 6, `BEACONS ${this.lit()}/${SPOTS.length}`, { color: 'sand' });
    if (!touch) hud.prompt(6, 16, 'pause', 'MENU'); // touch: the ≡
    if (this.lit() === SPOTS.length) return void hud.text(0, 28, 'ALL LIT!', { anchor: 'top', scale: big });
    // a long line wrapped clear of the ≡
    wrapText(lang.t('help.walk'), hud.width - (touch ? 48 : 12)).forEach((line, i) => hud.text(6, (touch ? 18 : 28) + i * 10, line));
    if (this.near && !touch) hud.prompt(hud.width / 2, hud.height - 24, 'use', 'LIGHT', { align: 'center', scale: big }); // touch: the LIGHT button
  }

  /** Big rows, a focus, a legend: the d-pad or stick, a click, a tap; Circle, Esc, Options or a swipe closes. */
  updateMenu(ctx, events) {
    const { hud, input } = ctx;
    const w = Math.min(160, hud.width - 16);
    const k = hud.width < 160 ? 1 : 2; // smaller on a narrow HUD
    const rects = ROWS.map((_, i) => ({ x: Math.floor((hud.width - w) / 2), y: Math.floor(hud.height / 2) - 40 + i * 28, w, h: 22 }));
    const r = this.menu.list.update(events, input, hud, rects);
    if (r.moved) ctx.audio.play('step');
    if (r.confirm === 1) ctx.engine.settings.open(); // the engine's settings panel
    if (r.confirm === 2) return void ctx.engine.loadGame(createGame());
    if (r.back || r.confirm === 0 || events.some((e) => e.kind === 'key')) {
      this.menu = null;
      input.release(); // what closed it never acts in the game
      return void input.clearQueued();
    }
    rects.forEach((b, i) => {
      const on = i === this.menu.list.index;
      const text = lang.t(ROWS[i]);
      const size = hud.measure(text, k);
      hud.rect(b.x, b.y, b.w, b.h, on ? 'sand' : 'navy');
      hud.text(b.x + Math.floor((b.w - size.width) / 2), b.y + Math.floor((b.h - size.height) / 2), text, { color: on ? 'ink' : 'white', scale: k, shadow: false });
    });
    hud.legend(Math.floor(hud.width / 2), hud.height - 14, [['confirm', 'SELECT'], ['back', 'BACK']], { align: 'center' });
  }

  cameraTarget() {
    return this.at;
  }

  status(ctx) {
    return `beacons ${this.lit()}/${SPOTS.length}, ${ctx.input.device}${this.menu ? ', menu' : ''}`;
  }
}

/** A fresh game: the page starts one, `node check.mjs --headless` plays one. */
export const createGame = () => new BeaconYard();

if (typeof document !== 'undefined') await Engine.start(createGame(), withUrlOptions({ container: document.getElementById('app'), camera: { preset: 'topdown', minWidth: 14 }, settings: { button: false }, touchButtons: TOUCH, touchStick: 'floating', touchDensity: 2 }));
```

## 3. Menus at ten feet

`MenuInput` turns the keys, the pad, the left stick and swipes into menu events (a held direction
repeats); `FocusList` keeps a list's focus and takes the pointer (hover, click, tap). Read both in
`update` (only `ctx.input`: a menu replays); call `input.release()` as a menu opens or closes and
`input.clearQueued()` as it closes (GUIDE.md, *Input*). The engine's settings panel works the
same: a pause menu opens it (`ctx.engine.settings.open()`), else Options and Esc do
(`padButton: 'auto'`, off while you read them or `controls` bind them).

## 4. Touch as an add-on

- **Set up** with `touchButtons` (`at` puts one in a corner), `touchStick: 'floating'` and
  `touchDensity: 2` (GUIDE.md, *Starting*).
- **Context buttons**: `ctx.engine.touch?.set('KeyE', { hidden, label, cooldown, badge })` each
  frame from the game's state (`?.`: null headless).
- **Swipes** press `SwipeLeft`, `SwipeRight`, `SwipeUp` or `SwipeDown` (`SWIPE_KEYS`): dismiss a
  dialogue or a card; `FocusList` closes on a sideways one. A panel over a floating stick's zone
  keeps its taps: `ctx.engine.touch?.giveWay(rects)` (CSS px, each frame; `[]` gives it back).
- **Assists** (the nearest target, a longer reach, auto-run) when `ctx.input.device === 'touch'`
  (recorded).
- **Phones both ways**: upright, the art can be 130 columns wide. Keep the play area in view
  (`camera: { minWidth }`, or follow the player) and the HUD clear of the
  controls while they show (`ctx.engine.touch?.visible`, `rects()`, a floating stick's `zone`:
  GUIDE.md, *Starting*); hide them (`ctx.engine.touch?.show(false)`) while a menu or a result owns
  the screen.

## 5. Several players on one device

`same-screen`, `split-screen` and `hot-seat` are the game's own menu's. A pad each joins with Cross
(`ctx.input.padPlayers`: GUIDE.md, *Input*); a second keyboard player gets WASD or the arrows.
Split screen gives each a view at every shape; hot-seat a screen between turns.
