/**
 * A level's recording while it is made (`engine.recording()`): small enough to keep all the time, and
 * of the last minutes, not of the first.
 *
 * Its frames are packed (`Tape`). In live play it goes on from a save-state now and then (`roll`): the
 * engine takes one between two frames, what came before the one before is let go of, and the recording
 * starts at the older of the two. So however long a level runs, its last minutes replay. A game with
 * no save-states (`Game.snapshot`), or one that refuses every time (a couch game), keeps its level
 * from the start, up to `EngineOptions.record` frames.
 */
import type { RecordedView } from './framing';
import type { InputFrame, SnapshotMemory } from './input';
import type { Recording } from './replay';
import type { Snapshot } from './snapshot';

/** Frames between two save-states a recording goes on from: five minutes at 60 fps (`Recorder.due`). */
export const ROLL_FRAMES = 18_000;
/** Frames before a save-state the game refused is asked for again. */
const ASK_AGAIN = 60;
/** Bytes a tape grows by. */
const CHUNK = 32_768;
/** Matches no frame: the next frame records held keys, pointer, gamepad and each player's pad in full. */
const FULL_FRAME: SnapshotMemory = { held: '-', pointer: '-', pads: '-' };

/**
 * Frames in a few bytes each. What a frame is made of (its JSON, a 0 for every number) is kept once
 * for all the frames alike; a frame is which of those it is, a bit for each of its numbers that is not
 * the one in that place of the frame before, and those numbers, eight bytes each: exactly the frame
 * that went in.
 */
export class Tape {
  /** Frames in it. */
  length = 0;
  private readonly chunks: { readonly view: DataView; used: number; frames: number }[] = [];
  private readonly shapes: { readonly json: string; readonly numbers: number }[] = [];
  private readonly ids = new Map<string, number>();
  private last: readonly number[] = [];

  constructor(frames: readonly InputFrame[] = []) {
    for (const f of frames) this.push(f);
  }

  push(frame: InputFrame): void {
    const now: number[] = [];
    const json = JSON.stringify(frame, (_, v: unknown) => (typeof v === 'number' ? (now.push(v), 0) : v));
    let id = this.ids.get(json);
    if (id === undefined) this.ids.set(json, (id = this.shapes.push({ json, numbers: now.length }) - 1));
    const marks = Math.ceil(now.length / 8);
    const most = 4 + marks + now.length * 8;
    let chunk = this.chunks.at(-1);
    if (!chunk || chunk.used + most > chunk.view.byteLength) this.chunks.push((chunk = { view: new DataView(new ArrayBuffer(Math.max(CHUNK, most))), used: 0, frames: 0 }));
    const { view, used } = chunk;
    view.setUint32(used, id);
    let at = used + 4 + marks;
    for (let i = 0; i < now.length; i++) {
      if (Object.is(now[i], this.last[i])) continue;
      const mark = used + 4 + (i >> 3);
      view.setUint8(mark, view.getUint8(mark) | (1 << (i & 7)));
      view.setFloat64(at, now[i]!);
      at += 8;
    }
    chunk.used = at;
    chunk.frames++;
    this.last = now;
    this.length++;
  }

  /** The frames as they went in (new objects). */
  frames(): InputFrame[] {
    const out: InputFrame[] = [];
    let last: readonly number[] = [];
    for (const { view, frames } of this.chunks) {
      let at = 0;
      for (let f = 0; f < frames; f++) {
        const { json, numbers } = this.shapes[view.getUint32(at)]!;
        const marks = at + 4;
        at = marks + Math.ceil(numbers / 8);
        const now = Array.from({ length: numbers }, (_, i) => {
          if (!(view.getUint8(marks + (i >> 3)) & (1 << (i & 7)))) return last[i]!;
          at += 8;
          return view.getFloat64(at - 8);
        });
        let i = 0;
        out.push(JSON.parse(json, (_, v: unknown) => (typeof v === 'number' ? now[i++] : v)) as InputFrame);
        last = now;
      }
    }
    return out;
  }
}

/** What a recording says besides its frames; `from` made when it is asked for (a save-state is kept as text). */
export type Head = Omit<Recording, 'format' | 'frames' | 'truncated' | 'from' | 'touch'> & { touch?: boolean; readonly from?: () => Snapshot };

export class Recorder {
  /** What the last frame held, for the next to leave out what did not change (`Input.snapshot`). */
  last: SnapshotMemory = { ...FULL_FRAME };
  /** What the last frame was framed for (null: the next one says it in full). */
  private view: RecordedView | null;
  /** One or two stretches of frames, the second going on where the first ends, each from a start of its own. */
  private parts: { readonly head: Head; readonly tape: Tape }[];
  private truncated = false;
  private wait = 0;

  /** `limit`: the most frames it keeps. */
  constructor(
    head: Head,
    private readonly limit: number,
  ) {
    this.parts = [{ head, tape: new Tape() }];
    this.view = head.view ?? null;
  }

  /** What the recording says, as it began. */
  get head(): Head {
    return this.parts[0]!.head;
  }

  /**
   * Make room for another frame: of two stretches, the older goes. False in a full recording, which is
   * cut short here (until it goes on from a save-state).
   */
  room(): boolean {
    const full = () => this.parts.reduce((n, p) => n + p.tape.length, 0) >= this.limit;
    if (full() && this.parts.length > 1) this.parts.shift();
    this.truncated ||= full();
    return !this.truncated;
  }

  /** The next frame, framed for `view` (which it says if that is not what the one before was). */
  add(frame: InputFrame, view = this.view): void {
    const last = this.view;
    if (view && (view.width !== last?.width || view.height !== last.height || view.dpr !== last.dpr || view.base?.width !== last.base?.width || view.base?.height !== last.base?.height)) frame.view = this.view = view;
    this.parts.at(-1)!.tape.push(frame);
  }

  /**
   * Engine, each frame of live play: whether to go on from a save-state now. After `ROLL_FRAMES` (fewer
   * where the limit asks for it) as the game runs on from a standstill (`stood`: a load, a pause), where
   * the time it takes is not seen; after twice as many, whatever the game does.
   */
  due(stood: boolean): boolean {
    if (this.wait > 0) {
      this.wait--;
      return false;
    }
    const part = Math.min(ROLL_FRAMES, Math.floor(this.limit / 4));
    if (this.limit === 0 || this.parts.at(-1)!.tape.length < (stood ? part : 2 * part)) return false;
    this.wait = ASK_AGAIN;
    return true;
  }

  /** Go on from the save-state `head` has: of what came before, the last stretch stays (if it is whole). */
  roll(head: Head): void {
    this.parts = [...(this.truncated ? [] : this.parts.slice(-1)), { head, tape: new Tape() }];
    this.truncated = false;
    this.last = { ...FULL_FRAME };
    this.view = null;
  }

  /** A replay of `frames` ended here: they are the recording, and what comes next goes on from them. */
  played(frames: readonly InputFrame[], truncated: boolean): void {
    this.parts = [{ head: this.head, tape: new Tape(frames) }];
    this.truncated = truncated;
    this.last = { ...FULL_FRAME };
    this.view = null;
  }

  recording(): Recording {
    const { from, ...head } = this.head;
    return { format: 1, ...head, frames: this.parts.flatMap((p) => p.tape.frames()), ...(this.truncated ? { truncated: true } : {}), ...(from ? { from: from() } : {}) };
  }
}
