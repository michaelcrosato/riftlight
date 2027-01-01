/**
 * Riftlight in a 52in1 session (docs/game/session.md): a round is one designed level, played
 * from the hub's seed with a fresh hero levelled for its depth, straight from the page's load: no
 * title, menus or town. The boss's death clears it.
 *
 * - **parallel**: every player clears their own copy; the hub ranks clear times, then scores.
 * - **ghost**: as parallel, and each copy shows the others' heroes where they are (`ghosts.ts`).
 * - **shared-world**: one level for everyone, run by the host's copy (`shared.ts`); the host
 *   reports a team result in co-op, standings by score in versus.
 * - **moments**: one trial of the game a load (`trials/table.ts`: a moment, or a short, medium or long
 *   challenge), set up the same on every copy and reported once, a failure too; nothing sent.
 *
 * A trial is played from the board in Emberfall too, with no hub behind it (`LocalTrial`): the same
 * round on `HubSession.offline`, its countdown and its time in game time.
 *
 * The round's start comes from the page as a recorded command (`{ rl: 'round' }`), and the hub's
 * events as input commands (engine `hubEvents`), so a session replays like any other run. Play
 * begins when the hub's clock says so (`AIHub.time()` reaches 0, the same moment on every device):
 * that moment, read from real time, enters the game as a recorded command too (`{ rl: 'round-go' }`).
 */
import type { Camera, Vector3 } from 'three/webgpu';
import { FIXED_DT, type GameContext, HUB_COLORS, type HubEvent, type HubInfo, type HubMode, hubEvents, type HubResult, type HubSession } from '../../engine';
import type { HeroIntent } from '../game/ports';
import type { GuestStrip } from '../ui/hud';
import type { UiCanvas } from '../ui/kit';
import { BANNER_OPENS, type HudLayout } from '../ui/layout';
import { t } from '../lang';
import { TrialRun, type TrialHost } from '../trials/run';
import { TRIALS } from '../trials/table';
import { TRIAL_LIMIT, type TrialResult } from '../trials/types';
import { trialGoal, trialLabel } from '../trials/words';

/** Depths a round can be (designed levels short enough for a session round), by round number. */
export const ROUND_DEPTHS: readonly number[] = [1, 2, 3];

/** The hero's level for a round at `depth` (the playtest's: levelled for the depth). */
export const roundHeroLevel = (depth: number): number => Math.max(1, depth * 2 - 1);

/** Seconds a fallen hero waits before rising again at the level's start. */
export const RESPAWN_SECONDS = 3;

/** The round's depth: the hub's round number walks through `ROUND_DEPTHS`. */
export function roundDepth(round: number): number {
  return ROUND_DEPTHS[(Math.max(1, Math.floor(round)) - 1) % ROUND_DEPTHS.length]!;
}

/** Seconds the boss is seen to fall before the round can end with it: the hub's end stills the picture where it stands. */
export const FALL_SECONDS = 1.2;

/** Seconds a trial played from the board shows how it went before the board has it. */
const SHOWN = 2.6;

/** Seconds two devices' clocks, and the frames that read them, may differ by: time called this close to a trial's end is its end. */
const APART = 0.25;

/**
 * When a trial's time is up: once it has been played for `until` seconds. `at`: the hub's clock as it
 * called time (ms), once it has; `cut`: before the trial's own time was up (a player ended the round).
 */
interface TrialTime {
  readonly until: number;
  readonly at?: number;
  readonly cut?: boolean;
}

/** What a round needs of the game shell (the `Riftlight` implements it). */
export interface RoundHost extends TrialHost {
  readonly ctx: GameContext;
  /** The couch guests who play along here, by seat (2 to 4). */
  readonly coop: { readonly seats: readonly number[] };
  /** Start a run on `seed` with the hero at `level`, then enter `depth` with the hero at `seat`'s place (0: the start itself; resolves when the level is built). */
  startRound(seed: number, depth: number, level: number, seat: number): Promise<void>;
  /** Kills, deaths and gold picked up in this level. */
  readonly session: { readonly kills: number; readonly deaths: number; readonly gold: number };
  /** Bring a fallen hero back at the level's start. */
  respawn(): void;
  /** A centre banner (countdown, clear), `age` seconds into its showing (0: it opens). */
  banner(title: string, subtitle?: string, seconds?: number, age?: number): void;
  /** What the round's mode adds (ghosts, a shared world), once the level is built. */
  roundModes(info: HubInfo): RoundMode[];
  /** A trial: a run of its own with the trial's hero, its first stage built and the hero placed in it (resolves when built). */
  startTrial(run: TrialRun, seed: number): Promise<void>;
  /** The trial's next stage: its level built, the hero whole again and placed in it. */
  nextStage(run: TrialRun): Promise<void>;
  /** A trial played from the board is decided: what the player made of it is kept now. */
  trialDone(run: TrialRun, result: TrialResult): void;
  /** Back from a trial played from the board (`null`: given up before it was decided): the board takes it from here. */
  trialOver(run: TrialRun, result: TrialResult | null): void;
}

/** The round's commands from the page: what the hub said in its welcome, and the moment play began. */
export type RoundCommand = { readonly rl: 'round'; readonly info: HubInfo } | { readonly rl: 'round-go' } | LocalTrial;

/** A trial begun from the board: its id, and the seed of its run. */
export interface LocalTrial {
  readonly rl: 'trial';
  readonly id: string;
  readonly seed: number;
}

/** The round a trial from the board plays: one player, no hub (`HubSession.offline`). */
export function localInfo(o: LocalTrial): HubInfo {
  const trial = TRIALS.get(o.id);
  return { me: 0, players: [{ id: 0, name: '', color: HUB_COLORS[0]! }], host: 0, isHost: true, server: false, mode: 'moments', play: null, moment: trial.id, round: 1, limitMs: TRIAL_LIMIT[trial.kind] * 1000, seed: o.seed };
}

export type RoundPhase = 'loading' | 'waiting' | 'countdown' | 'playing' | 'over' | 'ended';

/** What a mode adds to a round (ghosts, a shared world): told about each step and each message. */
export interface RoundMode {
  /** Each rendered frame while the round runs (after the hub's events). */
  update?(dt: number): void;
  /** Each fixed step while play is on, with this copy's hero's intent for the step. */
  fixedUpdate?(dt: number, intent?: HeroIntent): void;
  /**
   * Each frame before play begins (the card, the countdown: the world is still): a mode tells the
   * others where its hero stands, so traffic flows and their clocks are matched from the start.
   */
  waiting?(dt: number): void;
  /** Its overlays (names over ghosts), each frame of a level, placed through the HUD's layout. */
  draw?(ui: UiCanvas, camera: Camera, layout: HudLayout): void;
  /** Another copy's data. */
  message?(data: unknown, from: number): void;
  /** A player left the round. */
  leave?(id: number): void;
  /** The round ended (the engine is quiet). */
  end?(): void;
  /** The boss fell (a shared world's host reports the round). */
  cleared?(): void;
  /** The hub called time (a shared world's host reports the round). */
  timeUp?(): void;
  /** Where the camera looks when this copy has no hero of its own (a server), or null. */
  watch?(): Vector3 | null;
  /** The other players' life, for the HUD's strips (one world: they are teammates or rivals in it). */
  strips?(): GuestStrip[];
  dispose?(): void;
}

/**
 * The game's side of one session round: it starts the level, readies up, counts down, freezes the
 * world until play begins, scores and reports. Mode-specific traffic is a `RoundMode`.
 */
export class SessionRound {
  readonly mode: HubMode;
  phase: RoundPhase = 'loading';
  /** The welcome as the round's command delivered it (null until it arrives). */
  info: HubInfo | null = null;
  depth = 1;
  /** Seconds of countdown left (the hub's clock), from its `start`. */
  countdown = 0;
  private goSent = false;
  /** Fixed steps of play so far. */
  private steps = 0;
  /** The hub's clock when the boss fell (the result), or null. */
  clearedAt: number | null = null;
  /** Seconds until a fallen hero rises, or null. */
  respawnIn: number | null = null;
  /** Players still in the round. */
  players: number[] = [];
  /** Moments: the trial this load plays, how it went (null while it is on), and its result as reported. */
  trial: TrialRun | null = null;
  outcome: 'cleared' | 'failed' | null = null;
  result: TrialResult | null = null;
  private time: TrialTime = { until: Infinity };
  /** The trial's next stage is being built. */
  private building = false;
  private shownFor = 0;
  readonly modes: RoundMode[] = [];
  private lastShown = -1;
  private reported = false;
  /** Racing alone or with ghosts: seconds until the hub hears of the boss's fall (the last result in ends the round). */
  private fallen: number | null = null;

  constructor(
    readonly session: HubSession,
    private readonly host: RoundHost,
    /** A trial from the board, no hub behind it: its countdown, its time and its end are this round's own. */
    readonly local = false,
  ) {
    this.mode = session.mode;
  }

  /** The page's part at setup: the round's command (recorded, so a replay starts the same round). */
  announce(): void {
    this.host.ctx.input.send({ rl: 'round', info: this.session.info } satisfies RoundCommand);
  }

  /** The round's command arrived (live or replayed): build the level, then ready up. */
  begin(info: HubInfo): void {
    if (this.info) return;
    this.info = info;
    this.players = info.players.map((p) => p.id);
    let built: Promise<void>;
    if (this.mode === 'moments') {
      // the trial the hub named (every copy the same), its set-up drawn from the hub's seed for it
      const spec = info.moment && TRIALS.has(info.moment) ? TRIALS.get(info.moment) : TRIALS.all()[0]!;
      const trial = (this.trial = new TrialRun(spec, this.host));
      this.time = { until: spec.seconds };
      this.depth = trial.on.depth;
      built = this.host.startTrial(trial, this.session.rng(spec.id).int(1, 2 ** 31 - 2));
    } else {
      this.depth = roundDepth(info.round);
      // one world has a place for each hero; copies that race each run alone start the same, to the step
      const seat = this.mode === 'shared-world' ? Math.max(0, info.players.findIndex((p) => p.id === info.me)) : 0;
      built = this.host.startRound(info.seed, this.depth, roundHeroLevel(this.depth), seat);
    }
    this.session.lastWord = (at) => this.lastWord(at);
    void built
      .then(() => {
        this.modes.push(...this.host.roundModes({ ...info, players: info.players.filter((p) => this.players.includes(p.id)) })); // who left while it loaded is not in it
        if (this.phase === 'loading') this.phase = 'waiting';
        if (this.local) this.event({ type: 'start', in: 3000 });
        this.session.ready();
      })
      .catch((e: unknown) => this.session.fail(`Riftlight could not build the round: ${e instanceof Error ? e.message : String(e)}`));
  }

  /** The world waits for the start (and stays as it is once the round is over for the hub). */
  get frozen(): boolean {
    return this.phase === 'loading' || this.phase === 'waiting' || this.phase === 'countdown' || this.phase === 'ended';
  }

  /** Play is on (moving, fighting, scoring). */
  get playing(): boolean {
    return this.phase === 'playing' || this.phase === 'over';
  }

  /**
   * Seconds of play in the game's own time: the fixed steps this copy has played, and so what its
   * monsters had. A stalled page's stands still while the hub's clock (`session.time()`) runs on.
   */
  get playTime(): number {
    return this.steps * FIXED_DT;
  }

  /** This frame's hub events and round commands (from `ctx.input.commands`), then the countdown and the score. */
  update(commands: readonly unknown[], dt: number): void {
    for (const e of hubEvents(commands)) this.event(e);
    for (const c of commands) if ((c as { rl?: string } | null)?.rl === 'round-go' && this.phase === 'countdown') this.go();
    if (this.phase === 'countdown') {
      // the hub's clock, the same on every device (real time; the moment it reaches 0 is recorded);
      // a replay has no hub clock: its countdown runs in game time from the start's `in`
      const now = this.session.time();
      if (Number.isFinite(now)) this.countdown = Math.max(0, -now / 1000);
      else this.countdown = Math.max(0, this.countdown - dt);
      if (this.local) {
        if (this.countdown <= 0) this.go();
      } else if (now >= 0 && !this.goSent) {
        this.goSent = true;
        this.host.ctx.input.send({ rl: 'round-go' } satisfies RoundCommand);
      }
      const shown = Math.ceil(this.countdown);
      if (shown !== this.lastShown) {
        this.lastShown = shown;
        const goal = this.trial ? [trialGoal(this.trial.spec), ...(this.together ? [t('trial.together')] : [])].join('\n') : t('round.clear_the_rift');
        this.host.banner(shown > 0 ? String(shown) : t('round.go'), shown > 0 && !this.trial ? t('round.get_ready') : goal, shown > 0 ? 1.05 : 1.2); // each number until the next replaces it
        if (shown > 0) this.host.ctx.audio.play('rl.bark', { volume: 0.5 });
      }
    }
    if (this.playing) {
      this.progress();
      if (this.fallen !== null && (this.fallen -= dt) <= 0) this.report(true);
      if (this.respawnIn !== null) {
        this.respawnIn -= dt;
        if (this.respawnIn <= 0) {
          this.respawnIn = null;
          this.host.respawn();
        }
      }
    }
    if (this.local && this.phase === 'over' && (this.shownFor += dt) >= SHOWN) {
      this.phase = 'ended';
      this.host.trialOver(this.trial!, this.result);
      return;
    }
    for (const m of this.modes) m.update?.(dt);
    if (this.phase === 'waiting' || this.phase === 'countdown') for (const m of this.modes) m.waiting?.(dt);
  }

  fixedUpdate(dt: number, intent?: HeroIntent): void {
    if (!this.playing) return;
    this.steps++;
    if (this.trial && this.outcome === null && !this.building) this.playTrial(this.trial);
    for (const m of this.modes) m.fixedUpdate?.(dt, intent);
  }

  /** The modes' overlays over the level. */
  draw(ui: UiCanvas, camera: Camera, layout: HudLayout): void {
    for (const m of this.modes) m.draw?.(ui, camera, layout);
  }

  /**
   * A trial's whole seconds left to meet its goal, from its countdown (all of them) until it is
   * over; else null. The HUD shows them (`HudModel.timeLeft`), so the banner over the countdown
   * and GO! stays where it is when play begins.
   */
  timeLeft(): number | null {
    if (!this.trial || !this.info || (this.phase !== 'countdown' && this.phase !== 'playing')) return null;
    return Math.max(0, Math.ceil(Math.min(this.time.until, this.info.limitMs / 1000) - this.playTime));
  }

  /** A step of the trial: how far the player is, the next stage once this one's boss fell, and its time. */
  private playTrial(run: TrialRun): void {
    if (run.update(this.playTime)) {
      if (run.last) return this.finishTrial(run, true);
      this.building = true;
      run.next();
      this.depth = run.on.depth;
      void this.host
        .nextStage(run)
        .then(() => (this.building = false))
        .catch((e: unknown) => this.session.fail(`Riftlight could not build the trial's next stage: ${e instanceof Error ? e.message : String(e)}`));
    } else if (this.playTime >= this.time.until) this.finishTrial(run, this.lasted(run, this.time));
  }

  /** Time running out, as `time` has it, wins the trial: still standing after so much play where that is the goal (give or take `slack` seconds), or enough made of it. */
  private lasted(run: TrialRun, time: TrialTime, slack = 0): boolean {
    const { aim } = run.spec;
    return this.phase === 'playing' && (aim.is === 'survive' ? this.playTime >= time.until - slack : aim.is === 'gold' && run.score >= run.target);
  }

  /**
   * The trial's time once the hub has called it, at `at` on its clock (ms). Called before the trial's
   * own was up, the round is cut short there: what is held out for is held until then, and nothing else
   * can be won any more (the hub takes no goal reached after the cut).
   */
  private timeCalledAt(run: TrialRun, at: number): TrialTime {
    if (!(at < this.info!.limitMs - APART * 1000)) return { until: run.spec.seconds, at };
    return { until: run.spec.aim.is === 'survive' ? at / 1000 : this.playTime, at, cut: true };
  }

  /**
   * The hub calls time by its own clock, which a hitch leaves ahead of this copy's: the trial plays on
   * for as long as this copy is behind, at most half the grace, and ends with its own time
   * (docs/game/trials.md *Whose clock*). Further behind, or with no stage to play on in, it is over as
   * it stands.
   */
  private timeCalled(run: TrialRun, graceMs: number, at = Infinity): void {
    if (this.outcome !== null) return;
    this.time = this.timeCalledAt(run, at);
    const behind = this.time.until - this.playTime;
    if (behind <= 0 || behind > graceMs / 2000 || this.phase !== 'playing' || this.building) this.finishTrial(run, this.lasted(run, this.time));
  }

  /** A trial from the board, given up from its pause menu. */
  giveUp(): void {
    if (!this.local || this.phase === 'ended') return;
    this.phase = 'ended';
    this.host.trialOver(this.trial!, this.result);
  }

  /** Play begins (the round's `round-go`, live or replayed). */
  private go(): void {
    this.phase = 'playing';
    this.countdown = 0;
  }

  /** The hero fell: up again after a while (a round never ends on a death); a trial is over. */
  heroDied(): void {
    if (this.trial) {
      if (this.playing && this.outcome === null) this.finishTrial(this.trial, false);
      return;
    }
    if (this.playing && this.respawnIn === null) this.respawnIn = RESPAWN_SECONDS;
  }

  /** The page is hidden or goes, and may draw no frame again: what the boss's fall was still to be seen for is told at once. */
  away(): void {
    if (this.fallen === null) return;
    this.fallen = null;
    this.report(true);
  }

  /** To hold out is for everyone who plays here: idle heroes would else stand about as decoys while the one who counts is left alone. */
  get together(): boolean {
    return this.trial?.spec.aim.is === 'survive' && this.host.coop.seats.length > 0;
  }

  /** The couch guest in `seat` fell: they rise again, but what everyone was to hold out is missed. */
  guestFell(seat: number): void {
    if (this.together && this.playing && this.outcome === null) this.finishTrial(this.trial!, false, `${t('trial.fell', { seat })}\n${t('trial.together')}`);
  }

  /** The boss fell: this player's round is over (parallel and ghost report their time). A trial's own goal says when it is over. */
  cleared(): void {
    if (this.clearedAt !== null || !this.playing || this.trial) return;
    this.clearedAt = this.session.time();
    this.phase = 'over';
    if (this.mode !== 'shared-world') this.fallen = FALL_SECONDS;
    else for (const m of this.modes) m.cleared?.();
  }

  /** The other players' life for the HUD, by seat (a shared world). */
  strips(): GuestStrip[] {
    return this.modes.flatMap((m) => m.strips?.() ?? []);
  }

  /** Where the camera looks when this copy has no hero of its own (a shared world's server). */
  watch(): Vector3 | null {
    for (const m of this.modes) {
      const at = m.watch?.();
      if (at) return at;
    }
    return null;
  }

  /**
   * The trial is over for this player: reached (`won`), or not. Reported once, a miss too, at the
   * hub's time then (with none, its game time): how far they got, out of the score that reaches the
   * goal, and what it counts (the session protocol's *The goal*). `why`: what the banner says of it
   * (default: the goal).
   */
  private finishTrial(run: TrialRun, won: boolean, why = trialGoal(run.spec)): void {
    if (this.outcome !== null) return;
    this.outcome = won ? 'cleared' : 'failed';
    this.phase = 'over';
    this.reported = true;
    const { spec } = run;
    const most = spec.aim.is === 'gold';
    this.result = this.trialResult(run, won, this.time);
    if (this.local) this.host.trialDone(run, this.result);
    this.reportTrial(run, this.result);
    // already open: the last result in ends the round at once, and the end stills the game (its
    // banner too), so one still opening would stay shut, its words never shown
    this.host.banner(most ? t('trial.time_up') : won ? t('round.moment_cleared') : t('round.moment_failed'), why, 3, BANNER_OPENS);
    if (won) this.host.ctx.audio.play('rl.clear');
  }

  /**
   * The trial over now, `won` or not: how far it got, out of the score that reaches the goal, and when,
   * on the hub's clock (with none, its own), at the latest as it called time.
   */
  private trialResult(run: TrialRun, won: boolean, time: TrialTime): TrialResult {
    const { aim } = run.spec;
    const clock = [time.at, this.session.time(), this.playTime * 1000].find((ms) => Number.isFinite(ms))!;
    const ms = Math.round(Math.min(this.info!.limitMs, Math.max(0, clock)));
    let score = run.score;
    if (aim.is !== 'gold') {
      if (!won) score = Math.min(score, run.target - (aim.is === 'survive' ? 0.1 : 1)); // a miss is short of the target
      // cut short, the hub takes the least of the score and the cut: a tenth over, whoever still stood is level, whatever their clocks differ by
      else score = time.cut ? Math.ceil(ms / 100 + 1) / 10 : run.target;
    }
    return { ...(aim.is === 'gold' ? {} : { won }), score: Math.max(0, score), target: run.target, seconds: ms / 1000 };
  }

  private reportTrial(run: TrialRun, { won, score, target, seconds }: TrialResult): void {
    this.session.result({ ...(won === undefined ? {} : { won }), time: Math.round(seconds * 1000), score, target, label: trialLabel(run.spec), stats: { [t('round.stat.kills')]: this.host.session.kills } });
  }

  /** The hub called time at `at` (ms on its clock) and no frame has ended the round (`HubSession.lastWord`): the report as things stand. */
  private lastWord(at: number): void {
    if (this.trial) {
      if (this.outcome !== null) return;
      const time = this.timeCalledAt(this.trial, at);
      this.reportTrial(this.trial, this.trialResult(this.trial, this.lasted(this.trial, time, APART), time)); // no frame to play its last moment in
    } else if (this.mode !== 'shared-world') this.report(this.clearedAt !== null);
    else if (this.clearedAt === null) for (const m of this.modes) m.timeUp?.();
  }

  /** Parallel and ghost: the kills so far, which are the score if time runs out (as the hub's card says: scripts/hub/riftlight.mjs `CARD`). */
  private progress(): void {
    if (this.mode === 'shared-world' || this.mode === 'moments' || this.reported) return;
    const { kills } = this.host.session;
    this.session.progress(kills, t('round.kills', { count: kills })); // the hub shows it as written: in the player's language
  }

  /** Parallel and ghost: the result, once (a clear time, or the kills when time ran out). */
  report(clear: boolean): void {
    if (this.reported || this.mode === 'shared-world' || this.mode === 'moments') return;
    this.reported = true;
    this.session.result(this.roundResult(clear));
  }

  private roundResult(clear: boolean): HubResult {
    // the results show the stats' names as written: in the player's language
    const { kills, deaths } = this.host.session;
    const stats = { [t('round.stat.kills')]: kills, [t('round.stat.deaths')]: deaths, [t('round.stat.depth')]: this.depth };
    if (clear && this.clearedAt !== null && Number.isFinite(this.clearedAt)) return { time: Math.max(1, Math.round(this.clearedAt)), stats };
    return { score: kills, stats };
  }

  private event(e: HubEvent): void {
    if (e.type === 'start') {
      if (this.phase === 'loading' || this.phase === 'waiting') {
        this.phase = 'countdown';
        this.countdown = Math.max(0, e.in / 1000);
        this.lastShown = -1;
      }
    } else if (e.type === 'message') {
      for (const m of this.modes) m.message?.(e.data, e.from);
    } else if (e.type === 'leave') {
      this.players = this.players.filter((id) => id !== e.id);
      for (const m of this.modes) m.leave?.(e.id);
    } else if (e.type === 'time-up') {
      if (this.trial) this.timeCalled(this.trial, e.graceMs, e.at);
      else if (this.mode !== 'shared-world') {
        if (this.clearedAt === null) this.host.banner(t('trial.time_up'), '', 3, BANNER_OPENS);
        this.report(this.clearedAt !== null);
      } else if (this.clearedAt === null) for (const m of this.modes) m.timeUp?.();
    } else if (e.type === 'end') {
      this.phase = 'ended';
      for (const m of this.modes) m.end?.();
    }
  }
}
