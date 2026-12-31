// A trail: what the simulation was after every frame, by name (`engine.fingerprintParts()`), so two runs of
// a recording can be compared frame by frame and the first difference named. `npm run playtest -- <depth>
// --record` writes the live run's, `npm run replay -- <rec> --trail <file>` a replay's, and `--against
// <file>` compares with one.
//
// JSON lines: the first describes the run, then one per frame, holding only the values that changed since
// the frame before: `{"game.monsters.53.x":3.21,"time":0.0167}`. Null and not there are the same.

/** Every value in `data`, by its path (`game.hero.life` → '92.5'), as JSON. */
export function values(data: unknown, path = '', out = new Map<string, string>()): Map<string, string> {
  if (data && typeof data === 'object' && Object.keys(data).length) for (const [k, v] of Object.entries(data)) values(v, path ? `${path}.${k}` : k, out);
  else out.set(path, JSON.stringify(data) ?? 'null');
  return out;
}

/** What changed from one frame's values to the next's. */
function changes(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of after) if (before.get(k) !== v) out[k] = JSON.parse(v);
  for (const k of before.keys()) if (!after.has(k)) out[k] = null;
  return out;
}

export class TrailWriter {
  readonly lines: string[];
  private last: ReadonlyMap<string, string> = new Map();

  constructor(about: Record<string, unknown>) {
    this.lines = [JSON.stringify({ trail: 1, ...about })];
  }

  /** After a frame: what the simulation is now. */
  add(parts: unknown): void {
    const now = values(parts);
    this.lines.push(JSON.stringify(changes(this.last, now)));
    this.last = now;
  }
}

export interface Difference {
  readonly path: string;
  /** JSON text; undefined: not there. */
  readonly was: string | undefined;
  readonly is: string | undefined;
}

export class TrailReader {
  readonly frames: number;
  private readonly now = new Map<string, string>();
  private at = 0;

  constructor(private readonly lines: readonly string[]) {
    if (!lines[0]?.startsWith('{"trail":1')) throw new Error('not a trail');
    this.frames = lines.length - 1;
  }

  /** What differs between the trail's next frame and `parts`; null when the trail has no more frames. */
  next(parts: unknown): Difference[] | null {
    if (this.at >= this.frames) return null;
    for (const [k, v] of Object.entries(JSON.parse(this.lines[++this.at]!) as Record<string, unknown>)) {
      if (v === null) this.now.delete(k);
      else this.now.set(k, JSON.stringify(v));
    }
    const is = values(parts);
    const out: Difference[] = [];
    for (const [path, text] of is) if ((this.now.get(path) ?? 'null') !== text) out.push({ path, was: this.now.get(path), is: text });
    for (const [path, was] of this.now) if (!is.has(path)) out.push({ path, was, is: undefined });
    return out;
  }
}

/** The differences as lines to read: numbers and words whole, a long text (a game with a string fingerprint) around where it differs. */
export function describe(differences: readonly Difference[], most = 20): string {
  const width = Math.min(48, Math.max(...differences.map((d) => d.path.length)));
  const short = (a: string | undefined, b: string | undefined) => {
    if (a === undefined) return '(not there)';
    if (a.length <= 60) return a;
    let i = 0;
    while (b !== undefined && i < a.length && a[i] === b[i]) i++;
    return `${i > 20 ? '…' : ''}${a.slice(Math.max(0, i - 20), i + 40)}…`;
  };
  const lines = differences.slice(0, most).map((d) => `  ${d.path.padEnd(width)}  ${short(d.was, d.is)} → ${short(d.is, d.was)}`);
  if (differences.length > most) lines.push(`  and ${differences.length - most} more`);
  return lines.join('\n');
}
