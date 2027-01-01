/**
 * The ways on the Trials board (docs/game/sets.md): the list of them, and a page for each that says how it
 * fights and what it holds, and takes it into the run, or names the trials that teach it. Menus of the
 * shell's kit, as the rest of the board (`board.ts`).
 */
import { t } from '../lang';
import { itemName } from '../loot/names';
import { type GemIcon, gemIcon } from '../skills/icons';
import type { Icon } from '../ui/kit';
import { Menu, type Widget } from '../ui/menu';
import type { TrialsHost } from './board';
import { TRIAL_HEROES } from './heroes';
import { teaches, wayGift, WAYS } from './ways';
import { trialGoal, trialName } from './words';

export const wayName = (id: string): string => t(`way.${id}.name`);

/** How many of the trials that teach a way its page names: the shortest (`TRIALS` has them by length). */
const SHOWN = 2;

/** A way may be taken now: one is learnt, and none taken in this run. */
export const wayOpen = (h: TrialsHost): boolean => !h.save.way && h.waysEarned().size > 0;

/** The board's row that leads to the ways. */
export function waysRow(h: TrialsHost): Widget {
  const open = wayOpen(h);
  return { kind: 'button', id: 'ways', label: t('way.board.row', { done: h.waysEarned().size, total: WAYS.all().length }), onClick: () => h.openMenu(waysMenu(h)), hint: t(open ? 'way.board.take' : 'way.board.hint'), accent: open ? 'teal' : undefined };
}

/** The four skills of way `id`, as the skill bar draws them. */
const iconsOf = (id: string): GemIcon[] => TRIAL_HEROES.get(id).gems.flatMap(([skill]) => gemIcon(skill!, false) ?? []);

/** A way's first skill at the left of its row: in its colours once it is learnt, else only its shape. */
function iconOf(id: string, learnt: boolean): Icon {
  const { rows, colors } = iconsOf(id)[0]!;
  return { rows, colors: learnt ? colors : { h: 'mist', c: 'mist', d: 'mist' } };
}

/** Every way: whether it is learnt, and how it fights below while it has the focus. */
export function waysMenu(h: TrialsHost): Menu {
  return new Menu(
    () => {
      const earned = h.waysEarned();
      return WAYS.all().map(({ id }): Widget => {
        const learnt = earned.has(id);
        return { kind: 'button', id: `way.${id}`, label: wayName(id), icon: iconOf(id, learnt), ...(learnt ? { value: t(h.save.way === id ? 'way.state.taken' : 'way.state.learnt') } : {}), onClick: () => h.openMenu(wayPage(h, id)), hint: t(`way.${id}.how`), accent: learnt ? 'teal' : undefined };
      });
    },
    { id: 'trials.ways', title: t('way.board'), width: 230, onSound: (s) => h.sound(s) },
  );
}

/** One way: how it fights, its skills and its weapon for the hero as they are now, and what the player can do about it. */
export function wayPage(h: TrialsHost, id: string): Menu {
  const second = t('sets.2');
  // (what it holds is the same whenever it is taken at this level: shown before it is)
  const gift = wayGift(id, h.save.hero.level, h.save.seed);
  const about: Widget[] = [
    { kind: 'label', id: 'how', label: t(`way.${id}.how`), color: 'white' },
    { kind: 'icons', id: 'icons', icons: iconsOf(id) },
    { kind: 'label', id: 'skills', label: gift.skills.flatMap((s) => (s.gem ? [itemName(s.gem)] : [])).join(', '), color: 'sky' },
  ];
  const gap: Widget = { kind: 'gap', id: 'g' };
  const hands = [gift.weapon, gift.offhand].flatMap((it, i): Widget[] => (it ? [{ kind: 'label', id: `hand${i}`, label: itemName(it), color: 'mist' }] : []));
  /** Why it could not be taken just now. */
  let why = '';
  const take = () => {
    const r = h.takeWay(id);
    if (r !== true) return void (why = r);
    h.closeMenu();
    h.openMenu(wayPage(h, id)); // (it says where it is now)
  };
  const done: Widget = { kind: 'button', id: 'done', label: t('trial.done'), onClick: () => h.closeMenu() };
  const rows = (): Widget[] => {
    const taken = h.save.way;
    if (taken === id)
      return [
        ...about.slice(0, 2),
        // (everything in it may have been moved out again)
        h.secondEmpty() ? { kind: 'label', id: 'had', label: t('way.had'), color: 'cyan' } : { kind: 'label', id: 'taken', label: t('way.taken', { set: second }), color: 'cyan' },
        ...(h.save.freeRefunds ? [{ kind: 'label' as const, id: 'refunds', label: t('way.refunds'), color: 'mist' as const }] : []),
        gap,
        ...(h.secondOn() || h.secondEmpty() ? [] : [{ kind: 'button' as const, id: 'use', label: t('way.use', { set: second }), onClick: () => h.useSecond(), accent: 'teal' as const }]),
        done,
      ];
    if (!h.waysEarned().has(id))
      return [...about, gap, { kind: 'label', id: 'learn', label: t('way.learn'), color: 'sand' }, ...teaches(id).slice(0, SHOWN).map((trial): Widget => ({ kind: 'button', id: `trial.${trial.id}`, label: trialName(trial), onClick: () => h.chooseTrial(trial.id), hint: trialGoal(trial) }))];
    if (taken) return [...about, gap, { kind: 'label', id: 'one', label: t('way.one', { way: wayName(taken) }), color: 'sand' }, done];
    return [...about, ...hands, gap, ...(why ? [{ kind: 'label' as const, id: 'why', label: why, color: 'orange' as const }] : []), { kind: 'button', id: 'take', label: t('way.take'), onClick: take, hint: t('way.take.hint', { set: second }), accent: 'teal' }];
  };
  return new Menu(rows, { id: 'trials.way', title: wayName(id), width: 250, onSound: (s) => h.sound(s) });
}
