/**
 * The lines of the hero's two sets and of the ways (docs/game/sets.md): which set is on and why it can't be
 * changed now, and what each way a trial teaches is, gives and asks. docs/game/lang.md has the rules for a line.
 */
import type { LineArea } from './area';

/** Said in every note that needs it: what a set is, and what a way is. */
const SET = 'The hero carries two sets of skills and weapons and changes from one to the other with one press';
const WAY = 'A "way" is a way of fighting (fire mage, archer...) with its own four skills and weapon. A medal in a trial played as that hero teaches it; once in each run the player may take one, and it fills their second set of skills and weapons';

/** Each way, by its trial hero's id (trials/heroes.ts): its name, how it plays, and what a translator should picture. */
const WAYS: Readonly<Record<string, readonly [name: string, how: string, note: string]>> = {
  blade: ['Blade dancer', 'A great sword in both hands: spin through the pack, leap at the next.', 'a fighter with a big two-handed sword, close to the enemy'],
  ember: ['Fire mage', 'Three fireballs at a time, a wall of flames, a meteor for the rest.', 'a mage with a wand, from a distance'],
  frost: ['Frost mage', 'Ice through a whole row, a burst of cold up close, mines in their path.', 'a mage with a staff, from a distance'],
  storm: ['Storm mage', 'Lightning that jumps from one to the next, and a storm called down.', 'a mage with a wand, from a distance'],
  archer: ['Archer', 'Arrows by the handful, a rain of them on a crowd, one that explodes.', 'a fighter with a bow, from a distance'],
  warden: ['Warden', 'A club and a big shield: shake the ground, charge, stand firm.', 'a slow, tough fighter who takes the blows'],
  summoner: ['Summoner', 'Skeletons fight for you. Weaken what they hit, throw dark magic.', 'one who raises the dead and stays behind them'],
};
const ids = Object.keys(WAYS);

export const WAY_LINES: LineArea = {
  lines: {
    'sets.1': 'I',
    'sets.2': 'II',
    'sets.on': 'Set {set}',
    'sets.fight': 'Not in the middle of a fight',
    'sets.empty': 'Nothing in set {set} yet',
    'sets.kept': 'Nothing in this set yet. Your skills are in set {set}.',
    'sets.tip.on': 'Set {set}: in use',
    'sets.tip.away': 'Set {set}: put away',
    'sets.tip.empty': 'Nothing in it',
    'sets.tip.change': '{key:swap}: change to it',
    'legend.sets': 'Other set',
    'controls.swap': 'Other skill set',

    ...Object.fromEntries(ids.map((id) => [`way.${id}.name`, WAYS[id]![0]])),
    ...Object.fromEntries(ids.map((id) => [`way.${id}.how`, WAYS[id]![1]])),
    'way.board': 'Ways to fight',
    'way.board.row': 'Ways to fight: {done} of {total}',
    'way.board.hint': 'Win a medal, and you may fight like that trial’s hero in your own run',
    'way.board.take': 'You may take one in this run: its skills and its weapon',
    'way.fell.set': 'Try your other set: {set}',
    'way.fell.take': 'Try another way: {way}',
    'way.fell.learn': 'Learn another way: {way}',
    'way.rift': 'Another way to fight',
    'way.rift.hint': 'Win a medal as another hero, and learn to fight like them',
    'way.state.learnt': 'Learnt',
    'way.state.taken': 'Taken',
    'way.trial.teaches': '{goal}. Teaches: {way}',
    'way.here': 'A medal here teaches you: {way}',
    'way.learnt': 'New way to fight: {way}',
    'way.see': 'Fight this way: {way}',
    'way.take': 'Take this way',
    'way.take.hint': 'One in each run. What is in your set {set} now goes into your bag.',
    'way.taken': 'It is in your set {set}. Your own skills are where they were.',
    'way.had': 'You took this way in this run.',
    'way.refunds': 'Until you enter the next rift, Oru gives passive points back for free.',
    'way.use': 'Change to set {set} now',
    'way.one': 'You took {way} in this run. A new run can begin with another.',
    'way.learn': 'A medal in one of these teaches it:',
  },
  notes: {
    'sets.1': `${SET}. The first set’s number, on a small tab and by the skill bar. Roman numerals, or what reads as a number in your language; one or two characters.`,
    'sets.2': `${SET}. The second set’s number, on a small tab and by the skill bar; one or two characters.`,
    'sets.on': `${SET}. Shown for a moment over the skill bar after the press: which set is in use now; {set} is its number (sets.1, sets.2).`,
    'sets.fight': `${SET}, but never in a fight: why nothing happened. In the message feed, and under the item windows.`,
    'sets.empty': `${SET}. Why nothing happened: the player has put nothing into the other set yet; {set} is its number (I or II). In the message feed.`,
    'sets.kept': `${SET}. In the skills window while the set in use is empty: nothing is lost, {set} is the number of the set that holds the skills (I or II).`,
    'sets.tip.on': `${SET}. Under the pointer on a set’s tab: this is the one in use. What is in it is listed below.`,
    'sets.tip.away': `${SET}. Under the pointer on a set’s tab: the one not in use now, kept safe. What is in it is listed below.`,
    'sets.tip.empty': 'In place of that list, for a set that holds nothing.',
    'sets.tip.change': 'Under that list: the control that changes to this set.',
    'legend.sets': `${SET}. Under the inventory and the skills window, after the button that does it. One or two short words.`,
    'controls.swap': `${SET}. On the controls page, after the button that does it.`,

    ...Object.fromEntries(ids.map((id) => [`way.${id}.name`, `${WAY}. This one’s name: ${WAYS[id]![2]}. Short; no gender if your language allows.`])),
    ...Object.fromEntries(ids.map((id) => [`way.${id}.how`, `How the way "${WAYS[id]![0]}" plays (${WAYS[id]![2]}), to make a player curious: its first skills, in plain words. Short: on a phone it has three rows of 26 letters.`])),
    'way.board': `${WAY}. Title of the list of all ways.`,
    'way.board.row': `${WAY}. A row on the Trials board: how many ways the player has learnt, of all there are. It opens the list.`,
    'way.board.hint': 'Under that row: how ways are learnt.',
    'way.board.take': 'Under that row, once the player has learnt at least one and has taken none in this run.',
    'way.fell.set': `${SET}. A button on the death screen after a few falls in the same level: it takes the hero home with their other set of skills in use; {set} is its number (I or II). A suggestion, never a reproach. Short.`,
    'way.fell.take': `${WAY}. A button on the death screen after a few falls in the same level: it leads home, to the page where the player may take a way they have learnt; {way} is its name (way.*.name). A suggestion, never a reproach. Short.`,
    'way.fell.learn': `${WAY}. A button on the death screen after a few falls in the same level: it leads home, to the page that names the short trials that teach a way; {way} is its name (way.*.name). A suggestion, never a reproach. Short.`,
    'way.rift': 'In Vex’s menu, at the right of the entry "Trials", when the player should have a look there: a few words.',
    'way.rift.hint': 'Under the entry "Trials" in Vex’s menu at that time.',
    'way.state.learnt': 'In the list of ways, at the right of a way the player has learnt. One short word.',
    'way.state.taken': 'In the list of ways, at the right of the one the player has taken in this run. Short.',
    'way.trial.teaches': 'Under a trial in the list: {goal} is what to do in it ("Cross the ice to the marked spot"), {way} the way a medal there teaches ("Frost mage").',
    'way.here': 'After a trial without a medal, under the button that plays it again; {way} is the way a medal there teaches ("Frost mage").',
    'way.learnt': 'After a trial, when its medal taught the player a new way; {way} is its name ("Frost mage").',
    'way.see': 'A button after a won trial: opens the page of the way it teaches. {way} is its name ("Frost mage").',
    'way.take': `${WAY}. The button on a way’s page that takes it for this run.`,
    'way.take.hint': 'Under that button: what it does, before the player presses it. {set} is the second set’s number (II).',
    'way.taken': 'On a way’s page once it is taken: where its skills and weapon are now ({set} is II), and that nothing of the player’s own changed.',
    'way.had': 'On the same page, in place of way.taken, once the player has moved all of it out of that set again.',
    'way.refunds': 'Under that: Oru (a name), the mystic in town, takes back passive points, usually for gold.',
    'way.use': 'A button there: put that set on and go on playing. {set} is II.',
    'way.one': 'On the page of a way the player can’t take: they took {way} in this run already.',
    'way.learn': 'On the page of a way the player has not learnt: under it, the trials that teach it.',
  },
  max: { 'sets.1': 2, 'sets.2': 2, 'sets.fight': 28, 'sets.empty': 28, ...Object.fromEntries(ids.flatMap((id) => [[`way.${id}.name`, 20], [`way.${id}.how`, 78]])) },
};
