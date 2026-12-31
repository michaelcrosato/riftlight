/**
 * What the engine says about a name it doesn't know (a look, a filter, a preset): the names it
 * may have meant, so the fix is in the message.
 */

/** The names in a message: all of them when they are few. */
const FEW = 8;

/** Letters to add, drop or change to get from one word to the other. */
function edits(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** `unknown look "noire": did you mean noir?`, or every name when there are only a few. */
export function unknownName(what: string, given: unknown, known: readonly string[]): string {
  const head = `unknown ${what} ${JSON.stringify(given) ?? String(given)}`;
  if (known.length <= FEW) return `${head}: use ${known.join(', ')}`;
  const word = String(given).toLowerCase();
  const far = known.map((name) => {
    const n = name.toLowerCase();
    return word.length > 2 && (n.includes(word) || word.includes(n)) ? 1 : edits(word, n);
  });
  const least = Math.min(...far);
  const near = least <= Math.max(2, word.length / 3) ? known.filter((_, i) => far[i] === least).slice(0, 3) : [];
  return near.length ? `${head}: did you mean ${near.join(' or ')}?` : `${head}: none of the ${known.length} is close (${known.slice(0, FEW).join(', ')}, …)`;
}

const told = new Set<string>();

/** Warn in the console, once per message: what sends a mistake often sends it every frame. */
export function warnOnce(message: string): void {
  if (told.has(message)) return;
  told.add(message);
  console.warn(message);
}
