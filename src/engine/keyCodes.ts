/**
 * The key codes input knows: `KeyboardEvent.code`'s (a key by its place on the keyboard, not the
 * letter it types), and what a code that is none of them was meant to be.
 */
import { nearestName } from './didYouMean';

const range = (from: number, to: number, code: (n: number) => string) => Array.from({ length: to - from + 1 }, (_, i) => code(from + i));
const LETTERS = range(65, 90, (c) => String.fromCharCode(c));

/** Every `KeyboardEvent.code` a keyboard sends (W3C UI Events). */
export const KEY_CODES: ReadonlySet<string> = new Set([
  ...LETTERS.map((l) => `Key${l}`),
  ...range(0, 9, (n) => `Digit${n}`),
  ...range(0, 9, (n) => `Numpad${n}`),
  ...range(1, 24, (n) => `F${n}`),
  ...['Up', 'Down', 'Left', 'Right'].map((d) => `Arrow${d}`),
  ...['Shift', 'Control', 'Alt', 'Meta'].flatMap((k) => [`${k}Left`, `${k}Right`]),
  ...['Add', 'Subtract', 'Multiply', 'Divide', 'Decimal', 'Comma', 'Enter', 'Equal', 'ParenLeft', 'ParenRight'].map((k) => `Numpad${k}`),
  ...'Space Enter Escape Tab Backspace Delete Insert Home End PageUp PageDown CapsLock NumLock ScrollLock PrintScreen Pause ContextMenu'.split(' '),
  ...'Backquote Minus Equal BracketLeft BracketRight Backslash Semicolon Quote Comma Period Slash IntlBackslash IntlRo IntlYen Convert NonConvert KanaMode Lang1 Lang2'.split(' '),
  ...'MediaPlayPause MediaStop MediaTrackNext MediaTrackPrevious MediaSelect AudioVolumeUp AudioVolumeDown AudioVolumeMute BrowserBack BrowserForward BrowserHome BrowserRefresh BrowserSearch BrowserStop BrowserFavorites LaunchApp1 LaunchApp2 LaunchMail Fn FnLock Help Power Sleep WakeUp Eject'.split(' '),
]);

/** What else the same key or button is called (`KeyboardEvent.key`, PlayStation's names), without case, separators or a `Key` or `Pad` before it → its code. */
const ALSO: Readonly<Record<string, string>> = {
  ...Object.fromEntries(LETTERS.map((l) => [l.toLowerCase(), `Key${l}`])),
  ...Object.fromEntries('0123456789'.split('').map((d) => [d, `Digit${d}`])),
  space: 'Space',
  spacebar: 'Space',
  esc: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  del: 'Delete',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  shift: 'ShiftLeft',
  control: 'ControlLeft',
  ctrl: 'ControlLeft',
  alt: 'AltLeft',
  option: 'AltLeft',
  meta: 'MetaLeft',
  cmd: 'MetaLeft',
  command: 'MetaLeft',
  cross: 'PadA',
  circle: 'PadB',
  square: 'PadX',
  triangle: 'PadY',
  l1: 'PadLB',
  r1: 'PadRB',
  l2: 'PadLT',
  r2: 'PadRT',
  l3: 'PadL3',
  r3: 'PadR3',
  options: 'PadStart',
  start: 'PadStart',
  create: 'PadBack',
  share: 'PadBack',
  select: 'PadBack',
  mouse: 'MouseLeft',
  click: 'MouseLeft',
  leftclick: 'MouseLeft',
  rightclick: 'MouseRight',
  leftmouse: 'MouseLeft',
  rightmouse: 'MouseRight',
  tap: 'Touch',
};

/** The code `name` was meant to be: a key by the letter it types or its everyday name (`W`, `Esc`, `Cross`), or one of `codes` spelled nearly so. */
export function meantCode(name: string, codes: Iterable<string>): string | null {
  if (name === ' ') return 'Space';
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return ALSO[plain] ?? ALSO[plain.replace(/^(key|d?pad)/, '')] ?? nearestName(name, codes);
}
