/**
 * The hero's two sets (docs/game/sets.md): the gems in the four skill slots and what both hands hold, twice.
 * One is on, the other put away (`LootState.away`), and one press changes them about. What is worn besides,
 * the passives and the bags are both sets'. Pure, as the moves are (loot/move.ts).
 *
 *   owned = swapSets(owned);                          // what was on is put away
 *   const r = fillSecond(owned, { skills, weapon });  // the second set holds these now, what it held is in the bag
 */
import { HANDS, type LootState, pickUp, type Result, setThings, type SkillSet, stow } from './inventory';
import type { Equipment } from './itemMods';
import type { Owned } from './move';
import { emptySockets, type SkillSocket } from './sockets';

const NONE: SkillSet = { skills: emptySockets() };

const handsOf = (of: Equipment | SkillSet): Pick<SkillSet, 'weapon' | 'offhand'> => Object.fromEntries(HANDS.flatMap((h) => (of[h] ? [[h, of[h]]] : [])));

/** The set that is on. */
const onNow = ({ state, skills }: Owned): SkillSet => ({ skills, ...handsOf(state.equipment) });

/** `state` with `on` in the slots and the hands, `away` put away, and which of them is the second. */
function withSets(state: LootState, on: SkillSet, away: SkillSet, second: boolean): Owned {
  const equipment = { ...state.equipment };
  for (const h of HANDS) delete equipment[h];
  const next: { -readonly [K in keyof LootState]: LootState[K] } = { ...state, equipment: { ...equipment, ...handsOf(on) } };
  // (a hero with nothing in the other set is as one who never had one)
  if (setThings(away).length) next.away = { skills: away.skills, ...handsOf(away) };
  else delete next.away;
  if (second) next.second = true;
  else delete next.second;
  return { state: next, skills: on.skills.map((s): SkillSocket => ({ ...s, supports: [...s.supports] })) };
}

/** Change the two sets about: what is on is put away, and what was away is on. */
export const swapSets = (owned: Owned): Owned => withSets(owned.state, owned.state.away ?? NONE, onNow(owned), !owned.state.second);

/** What set `n` (the first or the second) holds, on or put away. */
export const setOf = (owned: Owned, n: 1 | 2): SkillSet => ((n === 2) === !!owned.state.second ? onNow(owned) : (owned.state.away ?? NONE));

/**
 * The second set holds `given` from now on, on or put away as it is; what was in it goes into the bag, else
 * the stash. Where they have no room for all of it nothing changes.
 */
export function fillSecond(owned: Owned, given: SkillSet): Result<Owned> {
  const second = !!owned.state.second;
  const filled = withSets(owned.state, second ? given : onNow(owned), second ? setOf(owned, 1) : given, second);
  let { state } = filled;
  // (its hands first: the big things are the ones that find no room between small ones)
  for (const item of setThings(setOf(owned, 2))) {
    const r = [pickUp, stow].map((into) => into(state, item)).find((x) => x.ok);
    if (!r?.ok) return { ok: false, reason: { id: 'no_room_for_set' } };
    state = r.value;
  }
  return { ok: true, value: { ...filled, state } };
}
