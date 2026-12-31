/**
 * A name nobody knows (a key code, a sound, a colour) does nothing, and a game written in JavaScript
 * has no compiler to say so. What is given one says it once, with the name it was probably meant to be.
 */

const said = new Set<string>();

/** `console.warn(message)`, the first time this message comes up. */
export function warnOnce(message: string): void {
  if (said.has(message)) return;
  said.add(message);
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

/** The one of `names` spelled most like `name`, if near enough to be a slip of it (a third of its letters off at most; case and separators don't count). */
export function nearestName(name: string, names: Iterable<string>): string | null {
  const want = plain(name);
  let best: string | null = null;
  let off = Math.max(1, Math.floor(want.length / 3)) + 1;
  for (const n of names) {
    const e = edits(want, plain(n));
    if (e < off) {
      off = e;
      best = n;
    }
  }
  return best;
}

/** ` (did you mean "coin"?)` when one of `names` is near `name`, else what there is, a dozen at most: the end of a warning. */
export function didYouMean(name: string, names: Iterable<string>): string {
  const all = [...names];
  const near = nearestName(name, all);
  if (near !== null) return ` (did you mean "${near}"?)`;
  return all.length ? ` (there ${all.length === 1 ? 'is' : 'are'}: ${all.slice(0, 12).join(', ')}${all.length > 12 ? `, and ${all.length - 12} more` : ''})` : '';
}
