// Names nobody knows: a key code nothing presses, a sound that isn't there, a colour not in the
// palette, a tween of an object. Each does nothing, so the engine says it once, with what was probably
// meant (docs/engine/game-api.md *Mistakes that say so*).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioManager } from './audio/AudioManager';
import { didYouMean, nearestName } from './names';
import { Hud } from './hud/Hud';
import { Input } from './input';
import { KEY_CODES, meantCode } from './keyCodes';
import { PALETTE } from './palette';
import { ForceFields } from './physics/forces';
import { encodeState } from './snapshot';
import { Tweens } from './tween';

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => void (warn = vi.spyOn(console, 'warn').mockImplementation(() => {})));
afterEach(() => vi.restoreAllMocks());
/** What `f` warned of, run twice. */
const said = (f: () => void): string[] => {
  warn.mockClear();
  f();
  f();
  return warn.mock.calls.map((c: unknown[]) => String(c[0]));
};

describe('didYouMean', () => {
  it('names the nearest spelling when it is near, else what there is', () => {
    const sounds = ['jump', 'doubleJump', 'coin', 'groundPound'];
    expect(['jmup', 'Coin', 'double_jump', 'groundpund'].map((n) => nearestName(n, sounds))).toEqual(['jump', 'coin', 'doubleJump', 'groundPound']);
    expect(['laser', 'explosion', ''].map((n) => nearestName(n, sounds))).toEqual([null, null, null]);
    expect(didYouMean('jmup', sounds)).toBe(' (did you mean "jump"?)');
    expect(didYouMean('laser', sounds)).toBe(' (there are: jump, doubleJump, coin, groundPound)');
    expect(didYouMean('laser', Array.from({ length: 14 }, (_, i) => `sound ${i}`))).toMatch(/sound 11, and 2 more\)$/);
    expect(didYouMean('laser', [])).toBe('');
  });

  it('knows a key by the letter it types and a pad button by its everyday names', () => {
    const meant = { W: 'KeyW', w: 'KeyW', '3': 'Digit3', ' ': 'Space', Esc: 'Escape', Left: 'ArrowLeft', Ctrl: 'ControlLeft', Cross: 'PadA', PadCross: 'PadA', R2: 'PadRT', PadL1: 'PadLB', DPadUp: 'ArrowUp', Options: 'PadStart', Spcae: 'Space', 'Arrow Left': 'ArrowLeft', KeyEsc: 'Escape', KeySpace: 'Space', Dash: null };
    expect(Object.keys(meant).map((k) => [k, meantCode(k, KEY_CODES)])).toEqual(Object.entries(meant));
  });
});

describe('a mistaken name says so, once', () => {
  it('a tap by the name its prompt has is read; a game that clicks and never taps is told as a finger comes down', () => {
    const tap = (i: Input) => i.setHand(5, 5, 'Touch', { width: 100, height: 100 }, 0);
    const reads = new Input(null);
    reads.claiming = true; // in the game's own hooks
    reads.beginFrame(1, 1 / 60);
    tap(reads);
    expect([reads.isDown('TouchTap'), reads.wasPressed('TouchTap'), reads.consumePress('TouchTap'), reads.consumePress('Touch')], 'one press, used once').toEqual([true, true, true, false]);
    for (const [codes, deaf] of [[['MouseLeft', 'Touch'], false], [['KeyW'], false], [['MouseLeft'], true]] as const) {
      const i = new Input(null);
      i.claiming = true;
      i.wasPressed(...codes);
      expect([i.deafToTaps, said(() => tap(i)).length], codes.join()).toEqual([deaf, deaf ? 1 : 0]);
    }
    expect(said(() => reads.wasPressed('TouchTap', 'TouchStick'))).toEqual([]);
  });

  it('a key code nothing presses, read or set', () => {
    const i = new Input(null);
    expect(said(() => i.isDown('W', 'KeyA'))).toEqual([expect.stringMatching(/^\[input\] nothing presses "W" \(did you mean "KeyW"\?\): a code is a key by its place/)]);
    expect(said(() => i.consumePress('Square'))).toEqual([expect.stringMatching(/"Square" \(did you mean "PadX"\?\)/)]);
    expect(said(() => i.player(1).wasPressed('Triangle'))).toEqual([expect.stringMatching(/"Triangle" \(did you mean "PadY"\?\)/)]);
    expect(said(() => i.anyDown(['Dash']))).toEqual([expect.stringMatching(/nothing presses "Dash":/)]);
    expect(said(() => i.setKey('Up', true))).toEqual([expect.stringMatching(/"Up" \(did you mean "ArrowUp"\?\)/)]);
    // and nothing for what the keyboard, a pad, the pointer and gestures press, nor for the game's own
    i.gamepadButtons[2] = 'Fire';
    i.know('Bolt');
    i.setKey('Whistle', true);
    expect(said(() => i.isDown('KeyW', 'Digit1', 'NumpadEnter', 'F2', 'PadA', 'ArrowUp', 'MouseLeft', 'Touch', 'SwipeUp', 'PadTouchpadTap', 'VoiceShout', 'TouchSlot1', 'Fire', 'Bolt', 'Whistle'))).toEqual([]);
  });

  it('a sound that is not there, which does not count as played either', async () => {
    const audio = new AudioManager(null);
    expect(said(() => audio.play('avalanche'))).toEqual([expect.stringMatching(/^\[audio\] play: no sound named "avalanche" \(there are: jump, .*\): register\(\) or load\(\) it first$/)]);
    expect(said(() => audio.play('jmup'))).toEqual([expect.stringMatching(/did you mean "jump"/)]);
    expect([audio.counts, audio.log]).toEqual([{}, []]);
    audio.register('avalanche', { wave: 'noise', freq: 900 });
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
    const loading = audio.load('door', 'door.ogg');
    expect(said(() => (audio.play('avalanche'), audio.play('door')))).toEqual([]); // there, or on its way
    await loading;
    expect(said(() => audio.play('door'))).toEqual([]);
    expect(audio.counts).toEqual({ avalanche: 2, door: 4 });
    vi.unstubAllGlobals();
  });

  it('a tween of something that is no number, or of a property that is not there', () => {
    const tw = new Tweens();
    const door = { position: { x: 0, y: 0 }, open: 0 };
    expect(said(() => tw.to(door as never, { position: { y: 3 } } as never))).toEqual(['[tweens] to(target, { position: ... }): a tween moves numbers, and position is an object: tween target.position itself']);
    expect(said(() => tw.to(door as never, { opne: 1 } as never))).toEqual(['[tweens] to(target, { opne }): the target has no "opne" (did you mean "open"?): it is made, from 0']);
    expect(said(() => tw.to(door, { open: 1 }))).toEqual([]);
  });

  it('a force field with neither a box nor a sphere', () => {
    const fields = new ForceFields();
    expect(said(() => fields.add({ at: [0, 5, 0], force: [0, 90, 0], name: 'fan' }))).toEqual([expect.stringMatching(/"fan" at \(0, 5, 0\) has neither a box .* nor a sphere/)]);
    expect(said(() => fields.add({ at: [0, 5, 0], sphere: 0 }))).toEqual([]);
  });

  it('a HUD colour not in the palette, drawn as the nearest there is', () => {
    const hud = new Hud(null);
    const items = () => (hud as unknown as { items: { color?: unknown; colors?: unknown; o?: { color?: unknown; shadow?: unknown } }[] }).items;
    const drawn = (color: unknown) => {
      hud.clear();
      hud.text(0, 0, 'HI', { color: color as never });
      return items()[0]!.o!.color;
    };
    expect(said(() => drawn('yellow'))).toEqual([expect.stringMatching(/^\[hud\] "yellow" is no colour of PALETTE \(ink, plum, .*\) nor a number \(0xffcd75\): drawn as "sand"$/)]);
    expect(['yellow', '#FF0000', 'purple', 'gren', 'rgb(1 2 3)', Number.NaN].map(drawn)).toEqual(['sand', 'red', 'plum', 'green', 'white', 'white']);
    const fine = { color: 'sand', shadow: false } as const;
    expect(said(() => (drawn(0xff00ff), drawn('sand'), drawn(undefined), hud.text(0, 0, 'HI', fine)))).toEqual([]);
    expect(items().at(-1)!.o).toBe(fine); // and what is fine is passed on as it is
    hud.clear();
    hud.rect(0, 0, 4, 4, undefined as never);
    hud.sprite(0, 0, ['ab'], { a: 'gold' as never, b: 'ink' });
    expect([items()[0]!.color, items()[1]!.colors]).toEqual(['white', { a: 'sand', b: 'ink' }]);
    expect(Object.keys(PALETTE).map(drawn)).toEqual(Object.keys(PALETTE));
  });
});

it("a save-state refuses what JSON would lose, naming it: a Map or a Set came back as {}", () => {
  expect(() => encodeState({ hp: new Map([['wolf', 30]]) })).toThrow(/"hp" is a Map, which JSON can't keep: save it as a list \(\[\.\.\.it\]\)/);
  expect(() => encodeState({ level: { dead: new Set([4]) } })).toThrow(/"dead" is a Set/);
  expect(() => encodeState([new Uint8Array(2)])).toThrow(/"0" is a Uint8Array/);
  expect(() => encodeState(new ArrayBuffer(2))).toThrow(/the state is a ArrayBuffer.*new Uint8Array\(it\)/);
  expect(encodeState({ at: { x: -0 }, list: [[1, 2]] })).toEqual({ at: { x: '@-0' }, list: [[1, 2]] });
});
