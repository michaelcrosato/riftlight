/**
 * The first steps (`GUIDE`): one line at a time, with the control of the device in use, as each comes
 * up, gone once it is done: walk, talk to Vex (marked), drink when hurt, attack, use a skill, roll, pick up, wear,
 * spend a point, take the portal; later, that there are other ways to fight, and the other set once it
 * holds something (docs/game/sets.md). What a player has done is kept for good (`SaveData.taught`, the
 * profile's), whether the line had shown or not, so nothing is ever taught twice; a line that has
 * been on screen for `ENOUGH` seconds has been said, but for the way on (`way`), which stays until
 * it is taken. Never in a 52in1 round or a trial. ui/guideLine.ts draws it.
 */
import type { Vector3 } from 'three/webgpu';
import type { ControlAction } from './controls';

/** What the guide sees of the game this frame. */
export interface GuideView {
  readonly town: boolean;
  /** Metres to the nearest living monster (Infinity: none about). */
  readonly foe: number;
  /** The hero is badly hurt, with a draught in the flask. */
  readonly hurt: boolean;
  /** An item lies a few steps away. */
  readonly loot: boolean;
  /** The bag holds something the hero could wear. */
  readonly wearable: boolean;
  /** The hero wears something. */
  readonly worn: boolean;
  /** Passive points to spend, and one spent already. */
  readonly points: number;
  readonly spent: boolean;
  /** The level is clear and the portal open. */
  readonly open: boolean;
  /** In town, and Vex has a word about other ways to fight. */
  readonly ways: boolean;
  /** The hero's other set holds something. */
  readonly other: boolean;
}

/** One step: the control it names (its line is `guide.<id>`), and when it comes up. */
interface GuideStep {
  readonly id: string;
  readonly action: ControlAction;
  readonly when: (v: GuideView) => boolean;
  /** Seen to be done, whichever way it was (the others are told: `Guide.did`). */
  readonly done?: (v: GuideView) => boolean;
  /** The way on: said until it is taken. */
  readonly way?: true;
  /** Not one of the first steps: a player who knows those is told too. */
  readonly later?: true;
}

/** Metres to a monster under which there is a fight, and no time to read about the bag. */
const CALM = 9;

export const GUIDE = [
  { id: 'move', action: 'move', when: () => true },
  { id: 'vex', action: 'interact', when: (v) => v.town, way: true },
  { id: 'flask', action: 'flask', when: (v) => v.hurt },
  { id: 'attack', action: 'attack', when: (v) => v.foe < 10 },
  { id: 'skill', action: 'skill1', when: (v) => v.foe < 8 },
  { id: 'dodge', action: 'dodge', when: (v) => v.foe < 8 },
  { id: 'pickup', action: 'interact', when: (v) => v.loot && v.foe > CALM },
  { id: 'wear', action: 'inventory', when: (v) => v.wearable && v.foe > CALM, done: (v) => v.worn },
  { id: 'point', action: 'tree', when: (v) => v.points > 0 && v.foe > CALM, done: (v) => v.spent },
  { id: 'portal', action: 'interact', when: (v) => v.open, way: true },
  { id: 'ways', action: 'interact', when: (v) => v.ways, later: true },
  { id: 'swap', action: 'swap', when: (v) => v.other && v.foe > CALM, later: true },
] as const satisfies readonly GuideStep[];

export type GuideId = (typeof GUIDE)[number]['id'];
const STEPS: readonly (GuideStep & { readonly id: GuideId })[] = GUIDE;

/** All the first steps: a player from before the guide (a level cleared), who needs none of them. */
export const TAUGHT: readonly GuideId[] = STEPS.filter((s) => !s.later).map((s) => s.id);

/** Metres walked that count as having learnt to. */
const WALKED = 2;
/** Seconds a line stays, lit, once its step is done. */
const DONE = 0.8;
/** Seconds on screen after which a line has been said. */
export const ENOUGH = 30;

/** `Guide.save`. */
export interface GuideState {
  readonly walked: number;
  /** Where the hero stood last (null: not placed yet). */
  readonly last: readonly [number, number] | null;
  readonly shown: { readonly id: GuideId; readonly done: number } | null;
  readonly said: Readonly<Partial<Record<GuideId, number>>>;
}

export class Guide {
  private walked = 0;
  private last: readonly [number, number] | null = null;
  /** The line on screen: its step, and the seconds since it was done (-1: to do). */
  private at: { id: GuideId; done: number } | null = null;
  /** Seconds each line has been on screen. */
  private said: Partial<Record<GuideId, number>> = {};

  /** `taught`: the steps done (the save's list, added to here); `learnt`: one was just added. */
  constructor(
    private readonly taught: () => string[],
    private readonly learnt: () => void,
  ) {}

  /** A run began, or another save is played: nothing on screen, nothing walked. */
  reset(): void {
    this.walked = 0;
    this.last = null;
    this.at = null;
    this.said = {};
  }

  /** The player did it (or had it said often enough). */
  did(id: GuideId): void {
    const taught = this.taught();
    if (taught.includes(id)) return;
    taught.push(id);
    if (this.at?.id === id) this.at.done = 0;
    this.learnt();
  }

  /** A fixed step of play: where the hero is, and what the player had them do. */
  step(p: Vector3, did: { readonly attack: boolean; readonly skill: number; readonly dodge: boolean; readonly flask?: boolean }): void {
    const moved = this.last ? Math.hypot(p.x - this.last[0], p.z - this.last[1]) : 0;
    this.last = [p.x, p.z];
    if (moved < 1) this.walked += moved; // (further in a step: put there, not walked)
    if (this.walked > WALKED) this.did('move');
    if (did.attack) this.did('attack');
    if (did.skill >= 0) this.did('skill');
    if (did.dodge) this.did('dodge');
    if (did.flask) this.did('flask');
  }

  /** A frame of play: the first step that has come up and is not done shows; one just done lingers a moment. */
  update(dt: number, see: () => GuideView): void {
    const at = this.at;
    if (at && at.done >= 0) {
      at.done += dt;
      if (at.done < DONE) return;
      this.at = null;
    }
    const left = STEPS.filter((s) => !this.taught().includes(s.id));
    if (!left.length) return void (this.at = null);
    const v = see();
    for (const s of left) if (s.done?.(v)) this.did(s.id);
    if (this.at && this.at.done >= 0) return; // the one on screen, just now
    const next = left.find((s) => !s.done?.(v) && s.when(v));
    if (this.at?.id !== next?.id) this.at = next ? { id: next.id, done: -1 } : null;
    if (!next || next.way) return;
    const said = (this.said[next.id] = (this.said[next.id] ?? 0) + dt);
    if (said > ENOUGH) this.did(next.id);
  }

  /** What to draw: the step, and whether it was just done. */
  get shown(): { readonly id: GuideId; readonly action: ControlAction; readonly done: boolean } | null {
    const at = this.at;
    return at && { id: at.id, action: STEPS.find((s) => s.id === at.id)!.action, done: at.done >= 0 };
  }

  save(): GuideState {
    return { walked: this.walked, last: this.last, shown: this.at && { ...this.at }, said: { ...this.said } };
  }

  load(s: GuideState | undefined): void {
    this.reset();
    if (!s) return;
    this.walked = s.walked;
    this.last = s.last;
    this.at = s.shown && { ...s.shown };
    this.said = { ...s.said };
  }
}
