import type { Mod } from '../core/mods';
import { type ActorRef, refOf } from '../core/saved';
import type { ActorLike } from '../core/types';

/** One thing a level has on an actor: a source of mods on its sheet, or a condition (`inMud`), until when (level time). */
export interface Mark {
  readonly name: string;
  readonly condition: boolean;
  until: number;
}

/** `Marks.save`: each actor the level has anything on, and what, in the order it was put there. */
export type MarksState = readonly (readonly [ActorRef, readonly Readonly<Mark>[]])[];

/**
 * All that a level and its mechanics put on their actors' stat sheets. They write to a sheet through
 * here alone (lint holds them to it), so the level can take all of it back, whichever way it ends:
 * from an actor as it falls or leaves (`release`), from everyone as the level goes (`clear`), in
 * whatever order the rest of the stage is taken down. Nothing goes on one who has fallen.
 */
export class Marks {
  private readonly by = new Map<ActorLike, Mark[]>();

  /** A source of mods on `actor` for as long as it is in the level: set once, so a mechanic may ask for it every step. */
  source(actor: ActorLike, name: string, mods: readonly Mod[]): void {
    if (this.find(actor, name, false) || !this.put(actor, name, false, Infinity)) return;
    actor.stats.set(name, mods);
  }

  /** A source of mods on `actor` until `until`; asked for again, these mods and until then. */
  buff(actor: ActorLike, name: string, mods: readonly Mod[], until: number): void {
    if (this.put(actor, name, false, until)) actor.stats.set(name, mods);
  }

  /** A condition on `actor`, on (until `until`) or off. */
  condition(actor: ActorLike, name: string, on: boolean, until = Infinity): void {
    if (!on) this.off(actor, (m) => m.condition && m.name === name);
    else if (this.put(actor, name, true, until)) actor.stats.setCondition(name, true);
  }

  /** What `from` has for a while yet, `to` has too, for as long. */
  share(from: ActorLike, to: ActorLike): void {
    for (const m of this.timed(from)) if (this.find(to, m.name, false)?.until !== m.until) this.buff(to, m.name, from.stats.entries().filter((e) => e.source === m.name).map((e) => e.mod), m.until);
  }

  /** What has run out by level time `now` comes off. */
  expire(now: number): void {
    for (const actor of this.by.keys()) this.off(actor, (m) => m.until <= now);
  }

  /** The sources on `actor` that end by themselves, and when. */
  *timed(actor: ActorLike): Iterable<Readonly<Mark>> {
    for (const m of this.by.get(actor) ?? []) if (!m.condition && m.until !== Infinity) yield m;
  }

  /** `actor` fell or left the level: everything the level has on it comes off. */
  release(actor: ActorLike): void {
    this.off(actor, () => true);
  }

  /** The level goes: everything comes off everyone. */
  clear(): void {
    for (const actor of [...this.by.keys()]) this.release(actor);
  }

  save(): MarksState {
    return [...this.by].map(([actor, marks]) => [refOf(actor), marks.map((m) => ({ ...m }))]);
  }

  /** Back to `save()`, its actors found. Their sheets are their own to load: this only knows again what of them is the level's. */
  load(s: readonly (readonly [ActorLike, readonly Readonly<Mark>[]])[]): void {
    this.by.clear();
    for (const [actor, marks] of s) this.by.set(actor, marks.map((m) => ({ ...m })));
  }

  private find(actor: ActorLike, name: string, condition: boolean): Mark | undefined {
    return this.by.get(actor)?.find((m) => m.name === name && m.condition === condition);
  }

  /** Note the mark (false: the actor has fallen). */
  private put(actor: ActorLike, name: string, condition: boolean, until: number): boolean {
    if (!actor.alive) return false;
    const has = this.find(actor, name, condition);
    if (has) has.until = until;
    else {
      const marks = this.by.get(actor);
      if (marks) marks.push({ name, condition, until });
      else this.by.set(actor, [{ name, condition, until }]);
    }
    return true;
  }

  private off(actor: ActorLike, which: (m: Mark) => boolean): void {
    const marks = this.by.get(actor);
    if (!marks) return;
    for (let i = marks.length - 1; i >= 0; i--) {
      const m = marks[i]!;
      if (!which(m)) continue;
      marks.splice(i, 1);
      if (m.condition) actor.stats.setCondition(m.name, false);
      else actor.stats.remove(m.name);
    }
    if (!marks.length) this.by.delete(actor);
  }
}
