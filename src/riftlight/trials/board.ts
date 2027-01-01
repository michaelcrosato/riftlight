/**
 * The Trials board (docs/game/trials.md): Vex's list of trials by length, how one went, and the
 * pause menu inside one. Menus of the shell's kit, so a mouse, a pad and a thumb all work them.
 */
import type { SaveData } from '../core/types';
import { formatTime } from '../game/progress';
import { lang, t } from '../lang';
import { Menu, type Widget } from '../ui/menu';
import { type MenuHost, settingsMenu } from '../ui/menus';
import { type Medal, type TrialOutcome, type TrialRecord } from './record';
import { TRIALS } from './table';
import { TRIAL_KINDS, type TrialKind, type TrialResult, type TrialSpec } from './types';
import { wayOf } from './ways';
import { wayName, wayOpen, wayPage, waysRow } from './waysBoard';
import { trialGoal, trialLabel, trialName } from './words';

/** What the board needs of the shell. */
export interface TrialsHost extends MenuHost {
  readonly save: SaveData;
  /** Begin a trial (a recorded command: `Riftlight.chooseTrial`). */
  chooseTrial(id: string): void;
  /** The ways the player has learnt, in this run or another (`trials/ways.ts`). */
  waysEarned(): ReadonlySet<string>;
  /** Take one into this run (`Riftlight.takeWay`): true, or why not, in the player's language. */
  takeWay(id: string): true | string;
  /** The hero's second set is the one that is on. */
  secondOn(): boolean;
  /** It is put away, and nothing is in it. */
  secondEmpty(): boolean;
  /** Put the second set on and go on playing: the menus close. */
  useSecond(): void;
}

const MEDAL_LINE = ['', 'trial.medal.bronze', 'trial.medal.silver', 'trial.medal.gold'] as const;
const medalName = (m: Medal): string => t(MEDAL_LINE[m] || 'trial.medal.none');
const num = (n: number): string => lang().formatNumber(n);

const of = (kind: TrialKind): TrialSpec[] => TRIALS.all().filter((x) => x.kind === kind);

/** A record in a few words: the time a goal took, else how far it got. */
function recordShown(trial: TrialSpec, r: TrialRecord): string {
  const timed = r.medal > 0 && trial.aim.is !== 'survive' && trial.aim.is !== 'gold';
  return t('trial.record', { medal: medalName(r.medal), result: timed ? formatTime(r.seconds) : `${num(r.score)} ${trialLabel(trial)}` });
}

/** The board: the kinds, each with how many of its trials have a medal, and the ways they teach. */
export function trialsMenu(h: TrialsHost): Menu {
  return new Menu(
    () => [
      ...TRIAL_KINDS.map((kind): Widget => {
        const list = of(kind);
        const done = list.filter((x) => (h.save.trials?.[x.id]?.medal ?? 0) > 0).length;
        return { kind: 'button', id: `kind.${kind}`, label: t('trial.kind.row', { kind: t(`trial.kind.${kind}`), done, total: list.length }), onClick: () => h.openMenu(kindMenu(h, kind)), hint: t(`trial.kind.${kind}.hint`), accent: done === list.length ? 'teal' : undefined };
      }),
      { kind: 'gap', id: 'g' },
      waysRow(h),
    ],
    { id: 'trials', title: t('trial.board'), width: 230, onSound: (s) => h.sound(s) },
  );
}

/** What a trial asks, and the way a medal in it teaches, until the player has it. */
function hintOf(h: TrialsHost, trial: TrialSpec): string {
  const way = wayOf(trial);
  return way && !h.waysEarned().has(way.id) ? t('way.trial.teaches', { goal: trialGoal(trial), way: wayName(way.id) }) : trialGoal(trial);
}

/** One kind's trials: its name and best on each row, its goal below while it has the focus. */
function kindMenu(h: TrialsHost, kind: TrialKind, focus?: string): Menu {
  const menu = new Menu(
    () =>
      of(kind).map((trial): Widget => {
        const best = h.save.trials?.[trial.id];
        return { kind: 'button', id: `trial.${trial.id}`, label: best ? t('trial.row', { name: trialName(trial), best: recordShown(trial, best) }) : trialName(trial), onClick: () => h.chooseTrial(trial.id), hint: hintOf(h, trial), accent: (best?.medal ?? 0) > 0 ? 'teal' : undefined };
      }),
    { id: 'trials.kind', title: t(`trial.kind.${kind}`), width: 260, onSound: (s) => h.sound(s) },
  );
  if (focus) menu.focusOn(`trial.${focus}`);
  return menu;
}

/** After a trial: how it went, and what next. With nothing played out (given up), its kind's list. */
export function trialBoard(h: TrialsHost, id: string, just: { readonly result: TrialResult; readonly outcome: TrialOutcome } | null): Menu {
  const trial = TRIALS.get(id);
  if (!just) return kindMenu(h, trial.kind, id);
  const { result, outcome } = just;
  const list = of(trial.kind);
  const next = list[(list.indexOf(trial) + 1) % list.length]!;
  const won = outcome.record.medal > 0;
  const way = wayOf(trial)?.id;
  // the way it teaches: learnt just now it is the first thing to do; known, it is there to be taken
  const offer = !!way && h.waysEarned().has(way) && wayOpen(h);
  const rows: Widget[] = [
    // (a phone held sideways has room for so much: with a way learnt, what its title and its medal say goes, and the list)
    ...(outcome.learnt ? [] : [{ kind: 'label' as const, id: 'goal', label: trialGoal(trial), color: 'white' as const }]),
    { kind: 'label', id: 'how', label: t('trial.score', { score: num(result.score), target: num(result.target), label: trialLabel(trial) }), color: won ? 'sand' : 'white' },
    { kind: 'label', id: 'medal', label: recordShown(trial, outcome.record), color: won ? 'sand' : 'slate' },
    ...(outcome.learnt ? [] : [{ kind: 'label' as const, id: 'best', label: outcome.improved ? t('trial.new_best') : t('trial.best', { best: recordShown(trial, outcome.best) }), color: outcome.improved ? ('cyan' as const) : ('slate' as const) }]),
    ...(outcome.gold ? [{ kind: 'label' as const, id: 'gold', label: t('trial.paid', { gold: num(outcome.gold) }), color: 'sand' as const }] : []),
    ...(outcome.learnt ? [{ kind: 'label' as const, id: 'learnt', label: t('way.learnt', { way: wayName(outcome.learnt) }), color: 'cyan' as const }] : []),
    { kind: 'gap', id: 'g' },
    ...(offer || outcome.learnt ? [{ kind: 'button' as const, id: 'way', label: t('way.see', { way: wayName(way!) }), onClick: () => h.openMenu(wayPage(h, way!)), hint: t('way.board.take'), accent: outcome.learnt ? ('teal' as const) : undefined }] : []),
    { kind: 'button', id: 'again', label: t('trial.again'), onClick: () => h.chooseTrial(trial.id), ...(way && !h.waysEarned().has(way) ? { hint: t('way.here', { way: wayName(way) }) } : {}), accent: won ? undefined : 'teal' },
    { kind: 'button', id: 'next', label: t('trial.next', { name: trialName(next) }), onClick: () => h.chooseTrial(next.id), hint: trialGoal(next), accent: won && !outcome.learnt ? 'teal' : undefined },
    ...(outcome.learnt ? [] : [{ kind: 'button' as const, id: 'all', label: t('trial.all'), onClick: () => h.openMenu(kindMenu(h, trial.kind, trial.id)) }]),
    { kind: 'button', id: 'done', label: t('trial.done'), onClick: () => h.closeMenu() },
  ];
  const menu = new Menu(rows, { id: 'trials.result', title: trialName(trial), width: 230, onSound: (s) => h.sound(s) });
  menu.focusOn(outcome.learnt ? 'way' : won ? 'next' : 'again');
  return menu;
}

/** Paused inside a trial from the board. */
export function trialPause(h: TrialsHost, trial: TrialSpec, giveUp: () => void): Menu {
  return new Menu(
    [
      { kind: 'label', id: 'goal', label: trialGoal(trial), color: 'white' },
      { kind: 'button', id: 'resume', label: t('menu.pause.resume'), onClick: () => h.closeMenu(), accent: 'teal' },
      { kind: 'button', id: 'settings', label: t('menu.pause.settings'), onClick: () => h.openMenu(settingsMenu(h)) },
      { kind: 'gap', id: 'g' },
      { kind: 'button', id: 'quit', label: t('trial.give_up'), onClick: giveUp, accent: 'plum' },
    ],
    { id: 'trial.pause', title: trialName(trial), width: 200, footer: () => h.notice?.() ?? '', footerColor: 'orange', onSound: (s) => h.sound(s) },
  );
}
