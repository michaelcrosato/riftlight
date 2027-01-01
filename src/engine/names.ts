/**
 * A name nobody knows (a look, a key code, a sound, a colour): a game written in JavaScript has no
 * compiler to say so. What is given one says it, in an error or once in the console, with the names
 * it was probably meant to be, so the fix is in the message.
 */

const told = new Set<string>();

/** `console.warn(message)`, the first time this message comes up: what sends a mistake often sends it every frame. */
export function warnOnce(message: string): void {
  if (told.has(message)) return;
  told.add(message);
  console.warn(message);
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Letters to change, add, drop or swap with their neighbour to make `b` of `a`. */
function edits(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, d[i - 2]![j - 2]! + 1);
      d[i]![j] = best;
    }
  return d[a.length]![b.length]!;
}

/** The names spelled most like `name`, if near enough to be a slip of it: a third of its letters off at most, or one whole in the other (case and separators don't count). */
function nearest(name: string, names: readonly string[]): string[] {
  const want = plain(name);
  const off = names.map(plain).map((n) => (n === want ? 0 : want.length > 2 && n.length > 2 && (n.includes(want) || want.includes(n)) ? 1 : edits(want, n)));
  const least = Math.min(...off);
  return least <= Math.max(1, Math.floor(want.length / 3)) ? names.filter((_, i) => off[i] === least) : [];
}

/** The one of `names` that `name` is most likely a slip of, or null where none is near. */
export function nearestName(name: string, names: Iterable<string>): string | null {
  return nearest(name, [...names])[0] ?? null;
}

/** ` (did you mean "coin"?)` when one of `names` is near `name`, else what there is, a dozen at most: the end of a warning. */
export function didYouMean(name: string, names: Iterable<string>): string {
  const all = [...names];
  const near = nearestName(name, all);
  if (near !== null) return ` (did you mean "${near}"?)`;
  return all.length ? ` (there ${all.length === 1 ? 'is' : 'are'}: ${all.slice(0, 12).join(', ')}${all.length > 12 ? `, and ${all.length - 12} more` : ''})` : '';
}

/** All the names are in the message when they are this few. */
const FEW = 8;

/** `unknown look "noire": did you mean noir?`, or every name when there are only a few: an error's message. */
export function unknownName(what: string, given: unknown, known: readonly string[]): string {
  const head = `unknown ${what} ${JSON.stringify(given) ?? String(given)}`;
  if (known.length <= FEW) return `${head}: use ${known.join(', ')}`;
  const near = nearest(String(given), known).slice(0, 3);
  return near.length ? `${head}: did you mean ${near.join(' or ')}?` : `${head}: none of the ${known.length} is close (${known.slice(0, FEW).join(', ')}, …)`;
}
